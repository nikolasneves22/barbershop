-- =====================================================================
-- Barbearia — correção de segurança (auditoria 13/12/2026)
-- =====================================================================
-- COMO APLICAR: Supabase > SQL Editor > New query > cole este arquivo
-- inteiro > Run. É idempotente (pode rodar de novo sem duplicar),
-- inclusive depois de uma execução anterior interrompida no meio
-- (v2: tolera nome/telefone antigos fora do padrão novo; a validação
-- forte continua valendo para agendamentos novos, via RPC).
-- NÃO apaga agendamentos. Aplique ANTES de publicar o site corrigido.
--
-- O que muda:
--  1. Visitante NÃO lê a tabela appointments (nome/telefone). Só a view
--     busy_slots (data/hora/barbeiro/duração) e bloqueios_publicos
--     (sem o motivo do bloqueio).
--  2. Criar/remarcar/cancelar só por RPC validada no servidor:
--     catálogo (preço/duração/barbeiro), telefone, janela de datas,
--     expediente/bloqueios, sobreposição por duração, anti-spam.
--  3. Remarcar/cancelar exige telefone completo + código do
--     agendamento (12 caracteres CSPRNG; no banco só HMAC com salt
--     por agendamento + segredo do servidor), com prazo e limite de
--     tentativas PERSISTENTE: RPC do cliente retorna erro estruturado
--     (erro_codigo/erro_mensagem) sem raise, p/ o contador não sofrer
--     rollback. Idem anti-spam de criação. "Qualquer Barbeiro" grava
--     um barbeiro real livre (lock único por data + constraint).
--     Tudo numa transação, revokes no início e default privileges
--     fechados: objeto novo em public nasce sem acesso pela API.
--  4. Sinal PIX nasce "pendente_conferencia" (autodeclaração nunca
--     vira pago). Só o dono confirma após conferir o comprovante.
--  5. Painel completo só para usuário Supabase Auth cadastrado em
--     donos_loja (RLS). Login de demonstração não acessa o banco.
--  6. Cancelar é soft-cancel + auditoria. Ninguém apaga linha.
--  7. Índice/constraint anti dupla marcação por duração.
--
-- DEPOIS DE APLICAR (obrigatório, ver guia):
--  a. Authentication > Providers > Email: desligar "Allow new users
--     to sign up" (cadastro público).
--  b. Criar o usuário do dono (Authentication > Users > Add user) e
--     cadastrar o UUID dele em donos_loja (exemplo no fim do arquivo).
--  c. Conferir catálogo/config abaixo se preços/barbeiros mudarem:
--     o servidor usa ESTAS tabelas, não o que o navegador envia.
--     Mantenha em sincronia com src/config/shopConfig.ts.
-- =====================================================================

begin;
set local lock_timeout = '15s';

create extension if not exists pgcrypto;
create extension if not exists btree_gist;

-- Revokes CEDO (antes de qualquer DDL) + default privileges: objeto novo
-- em public nasce fechado; só os grants explícitos do fim liberam algo.
do $$
declare t text;
begin
  foreach t in array array['appointments','agendamentos','bloqueios_expediente',
    'servicos_catalogo','barbeiros_catalogo','config_loja','donos_loja',
    'agendamento_auditoria','limite_tentativas','segredos_loja'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on public.%I from public, anon, authenticated', t);
      execute format('alter table public.%I enable row level security', t);
    end if;
  end loop;
end $$;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public
  revoke all on tables from public, anon, authenticated;
alter default privileges in schema public
  revoke all on sequences from public, anon, authenticated;
alter default privileges in schema public
  revoke execute on functions from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Colunas novas em appointments (compatível com as 13 atuais +
--    deposit_amount/deposit_paid opcionais da migração anterior)
-- ---------------------------------------------------------------------
-- Defaults de id/created_at: tabela antiga pode ter NOT NULL sem default,
-- e o insert da RPC não envia esses campos.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema='public' and table_name='appointments'
               and column_name='id') then
    execute 'alter table public.appointments alter column id set default gen_random_uuid()';
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema='public' and table_name='appointments'
               and column_name='created_at') then
    execute 'alter table public.appointments alter column created_at set default now()';
  end if;
end $$;

alter table public.appointments
  add column if not exists deposit_amount numeric not null default 0;
alter table public.appointments
  add column if not exists deposit_paid boolean not null default false;
alter table public.appointments
  add column if not exists deposit_status text not null default 'sem_sinal';
alter table public.appointments
  add column if not exists deposit_choice text;
alter table public.appointments
  add column if not exists manage_code_hash text;
alter table public.appointments
  add column if not exists cancelled_at timestamptz;
alter table public.appointments
  add column if not exists cancelled_by text;
alter table public.appointments
  add column if not exists cancel_reason text;
alter table public.appointments
  add column if not exists reschedule_count integer not null default 0;
alter table public.appointments
  add column if not exists updated_at timestamptz;
alter table public.appointments
  add column if not exists starts_at timestamptz;
alter table public.appointments
  add column if not exists ends_at timestamptz;

comment on column public.appointments.deposit_status is
  'sem_sinal | pendente_conferencia | a_pagar_no_local | confirmado | reembolsado';
comment on column public.appointments.manage_code_hash is
  'HMAC-SHA256 (salt por agendamento + segredo do servidor) do código de gestão. Legado sem salt: SHA-256, migrado no 1o uso. O código puro só aparece na criação.';

-- ---------------------------------------------------------------------
-- 1b. Normalização tolerante de linhas antigas (v2)
-- ---------------------------------------------------------------------
-- ATENÇÃO ao detalhe que quebrou a v1: constraint CHECK ... NOT VALID
-- não valida as linhas que já existem, MAS passa a ser cobrada em
-- qualquer UPDATE nessas linhas — mesmo num update que só preenche
-- starts_at/ends_at. Um telefone antigo formatado ("+55 (38) ...",
-- mais de 15 caracteres) ou um nome de 1 letra derrubava a migração.
-- Por isso: derruba a constraint antiga (se uma execução parcial a
-- criou), normaliza o que é seguro normalizar e recria a constraint
-- relaxada. A validação forte (nome 2–80, telefone válido com DDD)
-- continua na RPC criar_agendamento para tudo que entrar de agora.
alter table public.appointments
  drop constraint if exists appointments_campos_tamanho;
alter table public.appointments
  drop constraint if exists appointments_status_valido;
alter table public.appointments
  drop constraint if exists appointments_deposit_status_valido;

update public.appointments a
set client_name = case
      when btrim(coalesce(a.client_name, '')) = '' then 'Cliente'
      else left(btrim(a.client_name), 80)
    end,
    -- Telefone: só dígitos, sem o 55 do país (mesma regra de
    -- normalizar_telefone). Não inventa nem apaga dígito de número
    -- curto/antigo: ele fica como está e a constraint relaxada aceita.
    client_phone = case
      when length(regexp_replace(coalesce(a.client_phone, ''), '\D', '', 'g')) >= 12
       and regexp_replace(coalesce(a.client_phone, ''), '\D', '', 'g') like '55%'
      then substr(regexp_replace(a.client_phone, '\D', '', 'g'), 3)
      else regexp_replace(coalesce(a.client_phone, ''), '\D', '', 'g')
    end,
    service_price  = greatest(coalesce(a.service_price, 0), 0),
    deposit_amount = greatest(coalesce(a.deposit_amount, 0), 0)
where a.client_name is distinct from case
        when btrim(coalesce(a.client_name, '')) = '' then 'Cliente'
        else left(btrim(a.client_name), 80) end
   or a.client_phone is distinct from case
        when length(regexp_replace(coalesce(a.client_phone, ''), '\D', '', 'g')) >= 12
         and regexp_replace(coalesce(a.client_phone, ''), '\D', '', 'g') like '55%'
        then substr(regexp_replace(a.client_phone, '\D', '', 'g'), 3)
        else regexp_replace(coalesce(a.client_phone, ''), '\D', '', 'g') end
   or coalesce(a.service_price, 0) < 0
   or coalesce(a.deposit_amount, 0) < 0;

-- Status e tamanhos válidos. A de tamanhos é propositalmente relaxada
-- (aceita legado curto/formatado já normalizado) e NOT VALID; quem
-- barra dado ruim novo é a RPC. As de status seguem NOT VALID.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'appointments_status_valido') then
    alter table public.appointments add constraint appointments_status_valido
      check (status in ('Agendado', 'Concluído', 'Falta', 'Cancelado')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'appointments_deposit_status_valido') then
    alter table public.appointments add constraint appointments_deposit_status_valido
      check (deposit_status in ('sem_sinal','pendente_conferencia','a_pagar_no_local','confirmado','reembolsado')) not valid;
  end if;
  alter table public.appointments add constraint appointments_campos_tamanho
    check (char_length(btrim(client_name)) between 1 and 80
       and char_length(client_phone) <= 20
       and service_price >= 0 and deposit_amount >= 0) not valid;
end $$;

-- Bloqueios de expediente (cria se ainda não existir; não altera a existente)
create table if not exists public.bloqueios_expediente (
  id uuid primary key default gen_random_uuid(),
  tipo text not null,
  data_especifica date,
  dia_semana integer,
  hora_limite time,
  rotulo text not null default 'Bloqueio de expediente',
  criado_em timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. Catálogo e configuração no servidor (fonte da verdade do preço)
-- ---------------------------------------------------------------------
create table if not exists public.servicos_catalogo (
  id text primary key,
  nome text not null,
  duracao_minutos integer not null check (duracao_minutos between 5 and 480),
  preco numeric not null check (preco >= 0),
  ativo boolean not null default true
);

create table if not exists public.barbeiros_catalogo (
  nome text primary key,
  ativo boolean not null default true
);

create table if not exists public.config_loja (
  id integer primary key default 1 check (id = 1),
  fuso text not null default 'America/Sao_Paulo',
  sinal_percentual numeric not null default 20 check (sinal_percentual between 0 and 100),
  janela_max_dias integer not null default 60 check (janela_max_dias between 1 and 365),
  prazo_cancelamento_horas integer not null default 4 check (prazo_cancelamento_horas >= 0),
  abertura_minutos integer not null default 420,   -- 07:00
  ultimo_inicio_minutos integer not null default 1180, -- 19:40
  grade_minutos integer not null default 40,
  fechamento_minutos integer not null default 1220, -- 20:20
  max_futuros_por_telefone integer not null default 3,
  max_criados_por_hora_telefone integer not null default 10,
  retencao_dias integer not null default 365
);
insert into public.config_loja (id) values (1) on conflict (id) do nothing;

-- Seed igual ao shopConfig atual. ON CONFLICT DO NOTHING: rodar de novo
-- não sobrescreve ajuste feito pelo dono. Para mudar preço depois,
-- edite a tabela (Table Editor) E o shopConfig.ts.
insert into public.servicos_catalogo (id, nome, duracao_minutos, preco) values
  ('corte',       'Corte de Cabelo',       40, 45),
  ('barba',       'Barba Terapia',         30, 35),
  ('combo',       'Combo Cabelo + Barba',  60, 70),
  ('pigmentacao', 'Pigmentação',           25, 30)
on conflict (id) do nothing;

insert into public.barbeiros_catalogo (nome) values
  ('NIk do Corte'),
  ('Lucas Navalha'),
  ('JM')
on conflict (nome) do nothing;

-- Donos autorizados ao painel completo (um projeto por barbearia).
create table if not exists public.donos_loja (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

-- Auditoria (sem telefone no detalhe) e limite de tentativas/anti-spam.
create table if not exists public.agendamento_auditoria (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid,
  acao text not null,
  ator text not null, -- cliente | dono | sistema
  detalhe jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now()
);

create table if not exists public.limite_tentativas (
  chave text primary key,
  janela_inicio timestamptz not null default now(),
  tentativas integer not null default 0
);

-- Salt por agendamento + segredo do servidor p/ HMAC do código de gestão.
-- O segredo nasce uma vez (gen_random_bytes) e NUNCA é rotacionado por
-- este script (on conflict do nothing): rotacionar invalidaria códigos.
alter table public.appointments
  add column if not exists manage_code_salt text;
create table if not exists public.segredos_loja (
  id integer primary key default 1 check (id = 1),
  segredo text not null,
  criado_em timestamptz not null default now()
);
alter table public.segredos_loja enable row level security;
revoke all on public.segredos_loja from public, anon, authenticated;
do $$
begin
  perform set_config('search_path', 'public, extensions', true);
  execute 'insert into public.segredos_loja (id, segredo) '
       || 'values (1, encode(gen_random_bytes(32), ''hex'')) '
       || 'on conflict (id) do nothing';
end $$;
create index if not exists limite_tentativas_janela_idx
  on public.limite_tentativas (janela_inicio);

-- ---------------------------------------------------------------------
-- 3. Funções auxiliares (não são RPC pública)
-- ---------------------------------------------------------------------
-- Drops por mudança de assinatura/retorno (idempotente; dentro da transação).
drop function if exists public.validar_slot(date, time, integer, text, uuid);
drop function if exists public.validar_prazo_gestao(public.appointments);
drop function if exists public.autenticar_cliente(text, text);
drop function if exists public.ha_conflito(date, time, integer, text, uuid);

create or replace function public.barbearia_config()
returns public.config_loja
language sql stable security definer set search_path = public, extensions
as $$ select * from public.config_loja where id = 1 $$;

create or replace function public.eh_dono()
returns boolean
language sql stable security definer set search_path = public, extensions
as $$
  select exists (
    select 1 from public.donos_loja d
    where d.user_id = auth.uid() and d.ativo
  )
$$;

create or replace function public.normalizar_telefone(p text)
returns text language sql immutable
as $$
  select case
    when length(regexp_replace(coalesce(p,''), '\D', '', 'g')) >= 12
     and regexp_replace(coalesce(p,''), '\D', '', 'g') like '55%'
    then substr(regexp_replace(p, '\D', '', 'g'), 3)
    else regexp_replace(coalesce(p,''), '\D', '', 'g')
  end
$$;

create or replace function public.telefone_valido(p text)
returns boolean language sql immutable
as $$
  select public.normalizar_telefone(p) ~ '^[1-9][0-9](9[0-9]{8}|[0-9]{8})$'
$$;

-- Legado: SHA-256 sem salt, só p/ conferir códigos antigos (salt nulo).
-- No primeiro uso com sucesso o código é migrado p/ HMAC com salt.
create or replace function public.hash_codigo(p_codigo text)
returns text language sql immutable set search_path = public, extensions
as $$
  select encode(
    digest(upper(regexp_replace(coalesce(p_codigo,''), '[^A-Za-z0-9]', '', 'g')), 'sha256'),
    'hex')
$$;

create or replace function public.segredo_codigo()
returns text language plpgsql volatile security definer
set search_path = public, extensions
as $$
declare v_segredo text;
begin
  insert into public.segredos_loja (id, segredo)
  values (1, encode(gen_random_bytes(32), 'hex'))
  on conflict (id) do nothing;
  select s.segredo into v_segredo from public.segredos_loja s where s.id = 1;
  return v_segredo;
end $$;

-- HMAC-SHA256(chave=segredo do servidor, msg=salt || ':' || código).
-- Dump só da tabela appointments não permite força bruta offline.
create or replace function public.hash_codigo_v2(p_codigo text, p_salt text)
returns text language sql volatile security definer
set search_path = public, extensions
as $$
  select encode(
    hmac(convert_to(coalesce(p_salt,'') || ':' ||
           upper(regexp_replace(coalesce(p_codigo,''), '[^A-Za-z0-9]', '', 'g')), 'UTF8'),
         decode(public.segredo_codigo(), 'hex'), 'sha256'),
    'hex')
$$;

create or replace function public.gerar_salt_codigo()
returns text language sql volatile set search_path = public, extensions
as $$ select encode(gen_random_bytes(16), 'hex') $$;

-- Código de gestão: 12 caracteres CSPRNG (gen_random_bytes) com rejection
-- sampling (sem viés de módulo), alfabeto de 31 símbolos ~= 59 bits.
-- Formato XXXX-XXXX-XXXX (códigos antigos de 8 continuam válidos).
create or replace function public.gerar_codigo_gestao()
returns text language plpgsql volatile set search_path = public, extensions
as $$
declare
  v_alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- 31 símbolos
  v_codigo text := '';
  v_bytes bytea;
  i integer;
  v_byte integer;
begin
  while length(v_codigo) < 12 loop
    v_bytes := gen_random_bytes(16);
    for i in 0..15 loop
      v_byte := get_byte(v_bytes, i);
      if v_byte < 248 then -- 248 = 31*8: rejeita o resto, sem viés
        v_codigo := v_codigo || substr(v_alfabeto, 1 + (v_byte % 31), 1);
        exit when length(v_codigo) = 12;
      end if;
    end loop;
  end loop;
  return substr(v_codigo, 1, 4) || '-' || substr(v_codigo, 5, 4)
      || '-' || substr(v_codigo, 9, 4);
end $$;

create or replace function public.duracao_texto_minutos(p text)
returns integer language sql immutable
as $$
  select coalesce(nullif(regexp_replace(coalesce(p,''), '[^0-9]', '', 'g'), '')::int, 40)
$$;

create or replace function public.registrar_auditoria(
  p_appointment_id uuid, p_acao text, p_ator text, p_detalhe jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public, extensions
as $$
  insert into public.agendamento_auditoria (appointment_id, acao, ator, detalhe)
  values (p_appointment_id, p_acao, p_ator, coalesce(p_detalhe, '{}'::jsonb))
$$;

-- Conta uma tentativa na janela; retorna quantas já houve (incl. esta).
-- PERSISTÊNCIA: quem chama NÃO pode levantar exceção depois disto, senão
-- o rollback apaga o contador. Por isso as RPCs do cliente retornam erro
-- estruturado (erro_codigo/erro_mensagem) em vez de raise.
create or replace function public.registrar_tentativa(
  p_chave text, p_janela_minutos integer)
returns integer language plpgsql security definer set search_path = public, extensions
as $$
declare v_total integer;
begin
  delete from public.limite_tentativas
  where janela_inicio < now() - interval '2 hours' and chave <> p_chave;
  insert into public.limite_tentativas (chave, janela_inicio, tentativas)
  values (p_chave, now(), 1)
  on conflict (chave) do update set
    tentativas = case
      when public.limite_tentativas.janela_inicio < now() - make_interval(mins => p_janela_minutos)
      then 1 else public.limite_tentativas.tentativas + 1 end,
    janela_inicio = case
      when public.limite_tentativas.janela_inicio < now() - make_interval(mins => p_janela_minutos)
      then now() else public.limite_tentativas.janela_inicio end
  returning tentativas into v_total;
  return v_total;
end $$;

-- IP do cliente: ÚLTIMO item do x-forwarded-for (o que o proxy confiável
-- acrescenta; o primeiro é forjável pelo cliente). Best-effort: a chave
-- principal dos limites é o telefone.
create or replace function public.ip_requisicao()
returns text language plpgsql stable set search_path = public, extensions
as $$
declare
  v_xff text;
  v_partes text[];
  v_ip text;
begin
  begin
    v_xff := current_setting('request.headers', true)::json ->> 'x-forwarded-for';
  exception when others then
    return '';
  end;
  if v_xff is null or btrim(v_xff) = '' then return ''; end if;
  v_partes := string_to_array(v_xff, ',');
  v_ip := lower(btrim(v_partes[array_upper(v_partes, 1)]));
  if v_ip ~ '^[0-9a-f:.]{3,45}$' then return v_ip; end if;
  return '';
end $$;

-- Expediente/bloqueios para uma data+hora de início.
create or replace function public.expediente_liberado(p_data date, p_hora time)
returns boolean language sql stable security definer set search_path = public, extensions
as $$
  select not exists (
    select 1 from public.bloqueios_expediente b
    where (b.tipo in ('dia_semana') and b.dia_semana = extract(dow from p_data)::int)
       or (b.tipo in ('dia_inteiro','folga_dia') and b.data_especifica::date = p_data)
       or (b.tipo in ('ate_horario','saida_antecipada')
           and b.data_especifica::date = p_data
           and b.hora_limite is not null
           and p_hora > b.hora_limite::time)
  )
$$;

-- Sobreposição por duração. Linha legada "Qualquer Barbeiro" bloqueia de
-- forma conservadora, exceto no backfill de atribuição (p_ignorar_qualquer),
-- que atribui um a um sob a constraint de exclusão.
create or replace function public.ha_conflito(
  p_data date, p_hora time, p_duracao integer, p_barbeiro text,
  p_excluir_id uuid default null, p_ignorar_qualquer boolean default false)
returns boolean language sql stable security definer set search_path = public, extensions
as $$
  select exists (
    select 1 from public.appointments a
    where a.appointment_date::date = p_data
      and a.status in ('Agendado', 'Concluído')
      and (p_excluir_id is null or a.id <> p_excluir_id)
      and (a.barber_name = p_barbeiro
           or (not p_ignorar_qualquer
               and (a.barber_name = 'Qualquer Barbeiro Disponível'
                    or p_barbeiro = 'Qualquer Barbeiro Disponível')))
      and (extract(epoch from a.appointment_time::time) / 60)::int
            < (extract(epoch from p_hora) / 60)::int + p_duracao
      and (extract(epoch from p_hora) / 60)::int
            < (extract(epoch from a.appointment_time::time) / 60)::int
              + public.duracao_texto_minutos(a.service_duration)
  )
$$;

-- Barbeiro real livre no slot (menos carregado no dia; desempate por nome).
create or replace function public.escolher_barbeiro_livre(
  p_data date, p_hora time, p_duracao integer, p_excluir_id uuid default null)
returns text language sql stable security definer set search_path = public, extensions
as $$
  select b.nome
  from public.barbeiros_catalogo b
  where b.ativo
    and not public.ha_conflito(p_data, p_hora, p_duracao, b.nome, p_excluir_id)
  order by (
    select count(*) from public.appointments a
    where a.appointment_date::date = p_data
      and a.status in ('Agendado', 'Concluído')
      and a.barber_name = b.nome
  ), b.nome
  limit 1
$$;

-- Validações de slot SEM raise: retorna a mensagem de erro ou null.
create or replace function public.validar_expediente_slot(
  p_data date, p_hora time, p_duracao integer)
returns text language plpgsql stable security definer set search_path = public, extensions
as $$
declare
  v_cfg public.config_loja := public.barbearia_config();
  v_hoje date := (now() at time zone v_cfg.fuso)::date;
  v_minutos integer := (extract(epoch from p_hora) / 60)::int;
  v_inicio timestamptz := ((p_data + p_hora) at time zone v_cfg.fuso);
begin
  if p_data < v_hoje or p_data > v_hoje + v_cfg.janela_max_dias then
    return format('Data fora da janela de agendamento (hoje até %s dias).', v_cfg.janela_max_dias);
  end if;
  if v_inicio <= now() then
    return 'Esse horário já passou. Escolha um horário futuro.';
  end if;
  if v_minutos < v_cfg.abertura_minutos
     or v_minutos > v_cfg.ultimo_inicio_minutos
     or (v_minutos - v_cfg.abertura_minutos) % v_cfg.grade_minutos <> 0
     or v_minutos + p_duracao > v_cfg.fechamento_minutos then
    return 'Horário fora do expediente da barbearia.';
  end if;
  if not public.expediente_liberado(p_data, p_hora) then
    return 'Este dia ou horário está bloqueado no expediente.';
  end if;
  return null;
end $$;

create or replace function public.validar_slot(
  p_data date, p_hora time, p_duracao integer, p_barbeiro text,
  p_excluir_id uuid default null)
returns text language plpgsql stable security definer set search_path = public, extensions
as $$
declare v_erro text := public.validar_expediente_slot(p_data, p_hora, p_duracao);
begin
  if v_erro is not null then return v_erro; end if;
  if public.ha_conflito(p_data, p_hora, p_duracao, p_barbeiro, p_excluir_id) then
    return 'Este horário já foi reservado. Escolha outro horário.';
  end if;
  return null;
end $$;

-- Resposta única das RPCs: linha do agendamento OU erro estruturado
-- (id nulo + erro_codigo/erro_mensagem). Nunca raise após contar tentativa.
create or replace function public.resposta_agendamento(
  p_appt public.appointments default null,
  p_codigo text default null,
  p_erro_codigo text default null,
  p_erro_mensagem text default null)
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text, erro_codigo text, erro_mensagem text
)
language plpgsql stable security definer set search_path = public, extensions
as $$
begin
  return query select
    (p_appt).id, (p_appt).client_name, (p_appt).client_phone,
    (p_appt).service_id, (p_appt).service_name, (p_appt).service_duration,
    (p_appt).service_price, (p_appt).barber_name,
    (p_appt).appointment_date::date, (p_appt).appointment_time::time,
    (p_appt).payment_method, (p_appt).status, (p_appt).deposit_amount,
    (p_appt).deposit_paid, (p_appt).deposit_status, (p_appt).deposit_choice,
    p_codigo, p_erro_codigo, p_erro_mensagem;
end $$;

-- Autentica por telefone completo + código. Conta a tentativa ANTES de
-- validar e nunca levanta exceção: falha retorna erro e o contador
-- persiste no commit. Limites: 10/hora por telefone, 30/hora por IP.
create or replace function public.autenticar_cliente(p_telefone text, p_codigo text)
returns table (appt public.appointments, erro_codigo text, erro_mensagem text)
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_tel text := public.normalizar_telefone(p_telefone);
  v_chave text := 'gestao:' || encode(digest(v_tel, 'sha256'), 'hex');
  v_ip text := public.ip_requisicao();
  v_candidato public.appointments;
  v_confere boolean;
begin
  if public.registrar_tentativa(v_chave, 60) > 10
     or (v_ip <> '' and public.registrar_tentativa(
           'gestao:ip:' || encode(digest(v_ip, 'sha256'), 'hex'), 60) > 30) then
    return query select null::public.appointments, 'tentativas'::text,
      'Limite de tentativas atingido. Aguarde 1 hora ou fale com a barbearia.'::text;
    return;
  end if;
  if not public.telefone_valido(v_tel)
     or length(regexp_replace(coalesce(p_codigo,''), '[^A-Za-z0-9]', '', 'g')) < 8 then
    return query select null::public.appointments, 'validacao'::text,
      'Informe o telefone completo e o código do agendamento.'::text;
    return;
  end if;

  -- Busca indexada pelo telefone normalizado; confere o hash por candidato.
  for v_candidato in
    select a.* from public.appointments a
    where public.normalizar_telefone(a.client_phone) = v_tel
      and a.status = 'Agendado'
      and a.manage_code_hash is not null
    order by a.appointment_date::date, a.appointment_time::time
  loop
    v_confere := case
      when v_candidato.manage_code_salt is not null
      then v_candidato.manage_code_hash =
             public.hash_codigo_v2(p_codigo, v_candidato.manage_code_salt)
      else v_candidato.manage_code_hash = public.hash_codigo(p_codigo)
    end;
    if v_confere then
      delete from public.limite_tentativas where chave = v_chave;
      if v_candidato.manage_code_salt is null then
        -- Migra código antigo (SHA-256 sem salt) p/ HMAC com salt.
        update public.appointments a
        set manage_code_salt = public.gerar_salt_codigo()
        where a.id = v_candidato.id
        returning a.* into v_candidato;
        update public.appointments a
        set manage_code_hash =
              public.hash_codigo_v2(p_codigo, v_candidato.manage_code_salt)
        where a.id = v_candidato.id
        returning a.* into v_candidato;
      end if;
      return query select v_candidato, null::text, null::text;
      return;
    end if;
  end loop;

  return query select null::public.appointments, 'nao_encontrado'::text,
    'Agendamento não encontrado para esse telefone e código. Confira os dados.'::text;
end $$;

create or replace function public.validar_prazo_gestao(a public.appointments)
returns text language plpgsql stable security definer set search_path = public, extensions
as $$
declare v_cfg public.config_loja := public.barbearia_config();
begin
  if ((a.appointment_date::date + a.appointment_time::time) at time zone v_cfg.fuso)
       - now() < make_interval(hours => v_cfg.prazo_cancelamento_horas) then
    return format(
      'Prazo encerrado: remarcar/cancelar pelo site até %sh antes do horário. Fale com a barbearia.',
      v_cfg.prazo_cancelamento_horas);
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------
-- 4. Trigger starts_at/ends_at + anti dupla marcação
-- ---------------------------------------------------------------------
create or replace function public.appointments_intervalo()
returns trigger language plpgsql set search_path = public, extensions
as $$
declare v_fuso text := coalesce((public.barbearia_config()).fuso, 'America/Sao_Paulo');
begin
  new.starts_at := ((new.appointment_date::date + new.appointment_time::time) at time zone v_fuso);
  new.ends_at := new.starts_at
    + make_interval(mins => public.duracao_texto_minutos(new.service_duration));
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists appointments_intervalo_trg on public.appointments;
create trigger appointments_intervalo_trg
  before insert or update on public.appointments
  for each row execute function public.appointments_intervalo();

-- Transições do dono (e de qualquer escrita): Agendado -> Concluído/
-- Falta/Cancelado; Concluído/Falta -> Agendado (desfazer). Cancelado é
-- terminal e atendimento encerrado não cancela. Sinal só vira
-- "confirmado" vindo de pendente/a_pagar_no_local, com valor e status
-- Agendado/Concluído. Hash nulo limpa o salt junto.
create or replace function public.appointments_transicoes()
returns trigger language plpgsql set search_path = public, extensions
as $$
begin
  if new.status is null
     or new.status not in ('Agendado', 'Concluído', 'Falta', 'Cancelado') then
    raise exception 'Status inválido.';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'Agendado'
        and new.status in ('Concluído', 'Falta', 'Cancelado'))
       or (old.status in ('Concluído', 'Falta') and new.status = 'Agendado')) then
    raise exception 'Transição de status não permitida: % para %.',
      old.status, new.status;
  end if;
  if new.deposit_status is distinct from old.deposit_status then
    if new.deposit_status = 'confirmado' and not (
         old.deposit_status in ('pendente_conferencia', 'a_pagar_no_local')
         and coalesce(new.deposit_amount, 0) > 0
         and new.status in ('Agendado', 'Concluído')) then
      raise exception 'Agendamento sem sinal para confirmar.';
    end if;
    if old.deposit_status = 'confirmado'
       and new.deposit_status <> 'reembolsado' then
      raise exception 'Sinal já confirmado não volta para %.', new.deposit_status;
    end if;
  end if;
  if new.manage_code_hash is null then
    new.manage_code_salt := null;
  end if;
  return new;
end $$;

drop trigger if exists appointments_transicoes_trg on public.appointments;
create trigger appointments_transicoes_trg
  before update on public.appointments
  for each row execute function public.appointments_transicoes();

-- Backfill tolerante: linha antiga com data/hora fora do formato ISO
-- fica com starts_at/ends_at nulos (e fora da trava de sobreposição)
-- em vez de derrubar a migração inteira. O trigger acima preenche
-- nas próximas escritas dessa linha, se a data for corrigida.
do $$
declare v_ignoradas integer;
begin
  update public.appointments a
  set starts_at = ((a.appointment_date::text::date + a.appointment_time::text::time)
                     at time zone coalesce((public.barbearia_config()).fuso, 'America/Sao_Paulo')),
      ends_at = ((a.appointment_date::text::date + a.appointment_time::text::time)
                     at time zone coalesce((public.barbearia_config()).fuso, 'America/Sao_Paulo'))
                + make_interval(mins => public.duracao_texto_minutos(a.service_duration))
  where (a.starts_at is null or a.ends_at is null)
    and a.appointment_date::text ~ '^\d{4}-\d{2}-\d{2}'
    and a.appointment_time::text ~ '^\d{2}:\d{2}';
  select count(*) into v_ignoradas
  from public.appointments a
  where a.starts_at is null or a.ends_at is null;
  if v_ignoradas > 0 then
    raise notice 'AVISO: % agendamento(s) antigo(s) sem starts_at/ends_at (data/hora fora do formato). Eles não entram na trava anti-sobreposição.', v_ignoradas;
  end if;
end $$;

-- Constraint de exclusão: mesmo barbeiro, intervalos sobrepostos, ativos.
-- Se já existirem duplicados antigos, ela não é criada e um aviso é
-- emitido (o restante do script continua). Resolva os duplicados e
-- rode o script de novo. Consulta de duplicados no guia.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'appointments_sem_sobreposicao') then
    begin
      alter table public.appointments add constraint appointments_sem_sobreposicao
        exclude using gist (
          barber_name with =,
          tstzrange(starts_at, ends_at) with &&
        )
        where (status in ('Agendado', 'Concluído')
               and barber_name <> 'Qualquer Barbeiro Disponível'
               and starts_at is not null and ends_at is not null);
    exception when others then
      raise notice 'AVISO: constraint anti-sobreposição NÃO criada (provável duplicado antigo). Detalhe: %', sqlerrm;
    end;
  end if;
end $$;

-- Atribui barbeiro REAL às linhas futuras "Qualquer Barbeiro Disponível"
-- (uma a uma; quem não couber em nenhum barbeiro fica como está e segue
-- bloqueando de forma conservadora). Daqui em diante a RPC já grava o
-- barbeiro real, então a constraint de exclusão cobre todos os casos.
do $$
declare
  r record;
  v_barbeiro text;
begin
  for r in
    select a.id, a.appointment_date::date as data, a.appointment_time::time as hora,
           public.duracao_texto_minutos(a.service_duration) as duracao
    from public.appointments a
    where a.barber_name = 'Qualquer Barbeiro Disponível'
      and a.status = 'Agendado'
      and a.appointment_date::date >= current_date
    order by a.appointment_date::date, a.appointment_time::time, a.created_at
  loop
    select b.nome into v_barbeiro
    from public.barbeiros_catalogo b
    where b.ativo
      and not public.ha_conflito(r.data, r.hora, r.duracao, b.nome, r.id, true)
    order by (
      select count(*) from public.appointments a2
      where a2.appointment_date::date = r.data
        and a2.status in ('Agendado', 'Concluído')
        and a2.barber_name = b.nome
    ), b.nome
    limit 1;
    if v_barbeiro is not null then
      begin
        update public.appointments a set barber_name = v_barbeiro where a.id = r.id;
      exception when exclusion_violation or unique_violation then
        null; -- mantém "Qualquer" nesta linha
      end;
    end if;
  end loop;
end $$;

create index if not exists appointments_data_barbeiro_idx
  on public.appointments (appointment_date, barber_name);
-- Busca por telefone normalizado (autenticar/anti-spam) sem full scan.
drop index if exists public.appointments_telefone_idx;
create index if not exists appointments_telefone_normalizado_idx
  on public.appointments (public.normalizar_telefone(client_phone))
  where status = 'Agendado';
create index if not exists appointments_status_data_idx
  on public.appointments (status, appointment_date);

-- ---------------------------------------------------------------------
-- 5. Views públicas mínimas (visitante)
-- ---------------------------------------------------------------------
drop view if exists public.busy_slots;
create view public.busy_slots
with (security_invoker = false) as
select
  a.appointment_date::date as appointment_date,
  a.appointment_time::time as appointment_time,
  a.barber_name,
  public.duracao_texto_minutos(a.service_duration) as duration_minutes
from public.appointments a
where a.status in ('Agendado', 'Concluído')
  and a.appointment_date::date between current_date - 1 and current_date + 90;

comment on view public.busy_slots is
  'Ocupação pública mínima: sem nome, telefone, serviço ou preço.';

drop view if exists public.bloqueios_publicos;
create view public.bloqueios_publicos
with (security_invoker = false) as
select b.id, b.tipo, b.data_especifica::date as data_especifica,
       b.dia_semana, b.hora_limite::time as hora_limite
from public.bloqueios_expediente b;

comment on view public.bloqueios_publicos is
  'Expediente público sem o motivo/rótulo livre do bloqueio.';

-- ---------------------------------------------------------------------
-- 6. RPCs do cliente (visitante) — único caminho público de escrita
-- ---------------------------------------------------------------------
-- Drops por mudança do retorno (+erro_codigo/erro_mensagem), idempotente.
drop function if exists public.criar_agendamento(text, text, text, text, date, time, text, text);
drop function if exists public.buscar_agendamento_cliente(text, text);
drop function if exists public.remarcar_agendamento_cliente(text, text, date, time);
drop function if exists public.cancelar_agendamento_cliente(text, text);

-- Criar: conta a tentativa (telefone+IP) ANTES de validar e nunca levanta
-- exceção por erro esperado — retorna erro estruturado, então o contador
-- anti-spam persiste. "Qualquer Barbeiro" grava um barbeiro real livre.
create or replace function public.criar_agendamento(
  p_client_name text,
  p_client_phone text,
  p_service_id text,
  p_barber_name text,
  p_date date,
  p_time time,
  p_payment_method text,
  p_deposit_choice text default 'pay_at_shop'
)
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text, erro_codigo text, erro_mensagem text
)
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_cfg public.config_loja := public.barbearia_config();
  v_nome text := btrim(coalesce(p_client_name, ''));
  v_tel text := public.normalizar_telefone(p_client_phone);
  v_ip text := public.ip_requisicao();
  v_serv public.servicos_catalogo;
  v_barbeiro text := p_barber_name;
  v_codigo text;
  v_salt text;
  v_sinal numeric := 0;
  v_sinal_status text := 'sem_sinal';
  v_escolha text := coalesce(p_deposit_choice, 'pay_at_shop');
  v_erro text;
  v_novo public.appointments;
begin
  -- Anti-spam persistente primeiro (mesmo p/ entrada inválida).
  if public.registrar_tentativa(
       'criar:tel:' || encode(digest(v_tel, 'sha256'), 'hex'), 60)
       > coalesce(v_cfg.max_criados_por_hora_telefone, 10)
     or (v_ip <> '' and public.registrar_tentativa(
           'criar:ip:' || encode(digest(v_ip, 'sha256'), 'hex'), 60) > 20) then
    return query select * from public.resposta_agendamento(
      null, null, 'limite',
      'Limite de tentativas de agendamento atingido. Aguarde um pouco.');
    return;
  end if;

  if p_date is null or p_time is null or p_service_id is null or p_barber_name is null then
    return query select * from public.resposta_agendamento(
      null, null, 'validacao', 'Data, horário, serviço e barbeiro são obrigatórios.');
    return;
  end if;
  if char_length(v_nome) not between 2 and 80 then
    return query select * from public.resposta_agendamento(
      null, null, 'validacao', 'Informe seu nome (2 a 80 caracteres).');
    return;
  end if;
  if not public.telefone_valido(v_tel) then
    return query select * from public.resposta_agendamento(
      null, null, 'validacao', 'Informe um telefone/WhatsApp válido com DDD.');
    return;
  end if;
  if p_payment_method is null or p_payment_method not in (
       'PIX (Copia e Cola)', 'Dinheiro na Barbearia', 'Cartão na Maquininha',
       'pix', 'cash_at_shop', 'card_at_shop') then
    return query select * from public.resposta_agendamento(
      null, null, 'validacao', 'Forma de pagamento inválida.');
    return;
  end if;
  if v_escolha not in ('paid', 'pay_at_shop', 'none') then
    return query select * from public.resposta_agendamento(
      null, null, 'validacao', 'Opção de sinal inválida.');
    return;
  end if;

  -- Catálogo do servidor: preço/duração/nome NÃO vêm do navegador.
  select * into v_serv from public.servicos_catalogo
  where servicos_catalogo.id = p_service_id and servicos_catalogo.ativo;
  if not found then
    return query select * from public.resposta_agendamento(
      null, null, 'validacao', 'Serviço inválido ou indisponível.');
    return;
  end if;
  if p_barber_name <> 'Qualquer Barbeiro Disponível' and not exists (
       select 1 from public.barbeiros_catalogo b
       where b.nome = p_barber_name and b.ativo) then
    return query select * from public.resposta_agendamento(
      null, null, 'validacao', 'Barbeiro inválido ou indisponível.');
    return;
  end if;
  if (select count(*) from public.appointments a
      where public.normalizar_telefone(a.client_phone) = v_tel
        and a.status = 'Agendado'
        and a.appointment_date::date >= (now() at time zone v_cfg.fuso)::date)
     >= coalesce(v_cfg.max_futuros_por_telefone, 3) then
    return query select * from public.resposta_agendamento(
      null, null, 'limite',
      'Limite de agendamentos futuros para este telefone atingido. Fale com a barbearia.');
    return;
  end if;

  -- Lock ÚNICO por data: serializa qualquer barbeiro x "Qualquer" no dia
  -- (loja pequena; a constraint de exclusão é a trava final por barbeiro).
  perform pg_advisory_xact_lock(hashtext('barbearia:agenda:' || p_date::text));

  v_erro := public.validar_expediente_slot(p_date, p_time, v_serv.duracao_minutos);
  if v_erro is not null then
    return query select * from public.resposta_agendamento(
      null, null, 'horario', v_erro);
    return;
  end if;
  if p_barber_name = 'Qualquer Barbeiro Disponível' then
    v_barbeiro := public.escolher_barbeiro_livre(
      p_date, p_time, v_serv.duracao_minutos);
    if v_barbeiro is null then
      return query select * from public.resposta_agendamento(
        null, null, 'horario',
        'Este horário já foi reservado. Escolha outro horário.');
      return;
    end if;
  else
    v_erro := public.validar_slot(p_date, p_time, v_serv.duracao_minutos, v_barbeiro);
    if v_erro is not null then
      return query select * from public.resposta_agendamento(
        null, null, 'horario', v_erro);
      return;
    end if;
  end if;

  if v_cfg.sinal_percentual > 0 then
    v_sinal := round(v_serv.preco * v_cfg.sinal_percentual / 100, 2);
    -- Autodeclaração nunca é "pago": nasce aguardando conferência.
    v_sinal_status := case when v_escolha = 'paid'
                           then 'pendente_conferencia' else 'a_pagar_no_local' end;
    if v_escolha = 'none' then v_escolha := 'pay_at_shop'; end if;
  end if;

  v_codigo := public.gerar_codigo_gestao();
  v_salt := public.gerar_salt_codigo();

  begin
    insert into public.appointments (
      client_name, client_phone, service_id, service_name, service_duration,
      service_price, barber_name, appointment_date, appointment_time,
      payment_method, status, deposit_amount, deposit_paid, deposit_status,
      deposit_choice, manage_code_hash, manage_code_salt)
    values (
      v_nome, v_tel, v_serv.id, v_serv.nome,
      v_serv.duracao_minutos::text || ' min', v_serv.preco, v_barbeiro,
      p_date, p_time, p_payment_method, 'Agendado', v_sinal, false,
      v_sinal_status, v_escolha,
      public.hash_codigo_v2(v_codigo, v_salt), v_salt)
    returning * into v_novo;
  exception when exclusion_violation or unique_violation then
    -- Subtransação: só o insert reverte; o contador anti-spam persiste.
    return query select * from public.resposta_agendamento(
      null, null, 'horario',
      'Este horário já foi reservado. Escolha outro horário.');
    return;
  end;

  perform public.registrar_auditoria(v_novo.id, 'criado', 'cliente',
    jsonb_build_object('deposit_status', v_sinal_status,
                       'barbeiro_atribuido', v_barbeiro));

  return query select * from public.resposta_agendamento(v_novo, v_codigo);
end $$;

create or replace function public.buscar_agendamento_cliente(
  p_client_phone text, p_codigo text)
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text, erro_codigo text, erro_mensagem text
)
language plpgsql security definer set search_path = public, extensions
as $$
declare v_auth record;
begin
  select * into v_auth from public.autenticar_cliente(p_client_phone, p_codigo);
  if v_auth.erro_codigo is not null then
    return query select * from public.resposta_agendamento(
      null, null, v_auth.erro_codigo, v_auth.erro_mensagem);
    return;
  end if;
  return query select * from public.resposta_agendamento(v_auth.appt);
end $$;

create or replace function public.remarcar_agendamento_cliente(
  p_client_phone text, p_codigo text, p_new_date date, p_new_time time)
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text, erro_codigo text, erro_mensagem text
)
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_auth record;
  v_appt public.appointments;
  v_barbeiro text;
  v_erro text;
  v_novo public.appointments;
begin
  select * into v_auth from public.autenticar_cliente(p_client_phone, p_codigo);
  if v_auth.erro_codigo is not null then
    return query select * from public.resposta_agendamento(
      null, null, v_auth.erro_codigo, v_auth.erro_mensagem);
    return;
  end if;
  v_appt := v_auth.appt;
  if p_new_date is null or p_new_time is null then
    return query select * from public.resposta_agendamento(
      null, null, 'validacao', 'Informe a nova data e o novo horário.');
    return;
  end if;
  v_erro := public.validar_prazo_gestao(v_appt);
  if v_erro is not null then
    return query select * from public.resposta_agendamento(
      null, null, 'prazo', v_erro);
    return;
  end if;
  if coalesce(v_appt.reschedule_count, 0) >= 10 then
    return query select * from public.resposta_agendamento(
      null, null, 'limite',
      'Limite de remarcações atingido. Fale com a barbearia.');
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('barbearia:agenda:' || p_new_date::text));
  v_barbeiro := v_appt.barber_name;
  v_erro := public.validar_expediente_slot(
    p_new_date, p_new_time, public.duracao_texto_minutos(v_appt.service_duration));
  if v_erro is null and v_barbeiro = 'Qualquer Barbeiro Disponível' then
    v_barbeiro := public.escolher_barbeiro_livre(
      p_new_date, p_new_time,
      public.duracao_texto_minutos(v_appt.service_duration), v_appt.id);
    if v_barbeiro is null then
      v_erro := 'Este horário já foi reservado. Escolha outro horário.';
    end if;
  elsif v_erro is null then
    v_erro := public.validar_slot(
      p_new_date, p_new_time,
      public.duracao_texto_minutos(v_appt.service_duration),
      v_barbeiro, v_appt.id);
  end if;
  if v_erro is not null then
    return query select * from public.resposta_agendamento(
      null, null, 'horario', v_erro);
    return;
  end if;

  begin
    -- Otimista: se cancelou/remarcou em paralelo, não encontra a linha.
    update public.appointments a
    set appointment_date = p_new_date,
        appointment_time = p_new_time,
        barber_name = v_barbeiro,
        reschedule_count = a.reschedule_count + 1
    where a.id = v_appt.id and a.status = 'Agendado'
      and a.appointment_date::date = v_appt.appointment_date::date
      and a.appointment_time::time = v_appt.appointment_time::time
    returning a.* into v_novo;
  exception when exclusion_violation or unique_violation then
    return query select * from public.resposta_agendamento(
      null, null, 'horario',
      'Este horário já foi reservado. Escolha outro horário.');
    return;
  end;
  if not found then
    return query select * from public.resposta_agendamento(
      null, null, 'nao_encontrado',
      'Agendamento não encontrado ou já alterado. Busque de novo.');
    return;
  end if;

  perform public.registrar_auditoria(v_novo.id, 'remarcado', 'cliente',
    jsonb_build_object('de_data', v_appt.appointment_date::text,
                       'de_hora', v_appt.appointment_time::text,
                       'para_data', p_new_date::text,
                       'para_hora', p_new_time::text));

  return query select * from public.resposta_agendamento(v_novo);
end $$;

create or replace function public.cancelar_agendamento_cliente(
  p_client_phone text, p_codigo text)
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text, erro_codigo text, erro_mensagem text
)
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_auth record;
  v_appt public.appointments;
  v_erro text;
  v_novo public.appointments;
begin
  select * into v_auth from public.autenticar_cliente(p_client_phone, p_codigo);
  if v_auth.erro_codigo is not null then
    return query select * from public.resposta_agendamento(
      null, null, v_auth.erro_codigo, v_auth.erro_mensagem);
    return;
  end if;
  v_appt := v_auth.appt;
  v_erro := public.validar_prazo_gestao(v_appt);
  if v_erro is not null then
    return query select * from public.resposta_agendamento(
      null, null, 'prazo', v_erro);
    return;
  end if;

  update public.appointments a
  set status = 'Cancelado',
      cancelled_at = now(),
      cancelled_by = 'cliente',
      cancel_reason = 'Cancelado pelo cliente no site'
  where a.id = v_appt.id and a.status = 'Agendado'
  returning a.* into v_novo;
  if not found then
    return query select * from public.resposta_agendamento(
      null, null, 'nao_encontrado',
      'Agendamento não encontrado ou já alterado. Busque de novo.');
    return;
  end if;

  perform public.registrar_auditoria(v_novo.id, 'cancelado', 'cliente',
    jsonb_build_object('deposit_status', v_novo.deposit_status));

  return query select * from public.resposta_agendamento(v_novo);
end $$;

-- ---------------------------------------------------------------------
-- 7. RPCs do dono (sessão real + donos_loja)
-- ---------------------------------------------------------------------
create or replace function public.dono_atualizar_status(p_id uuid, p_status text)
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text
)
language plpgsql security definer set search_path = public, extensions
as $$
declare v_novo public.appointments;
begin
  if not public.eh_dono() then
    raise exception 'Não autorizado: entre com o login real do dono.';
  end if;
  if p_status not in ('Agendado', 'Concluído', 'Falta') then
    raise exception 'Status inválido (cancelar usa o botão de cancelar).';
  end if;
  update public.appointments a set status = p_status
  where a.id = p_id and a.status <> 'Cancelado'
  returning a.* into v_novo;
  if not found then raise exception 'Agendamento não encontrado.'; end if;
  perform public.registrar_auditoria(p_id, 'status:' || p_status, 'dono');
  return query select
    v_novo.id, v_novo.client_name, v_novo.client_phone, v_novo.service_id,
    v_novo.service_name, v_novo.service_duration, v_novo.service_price,
    v_novo.barber_name, v_novo.appointment_date::date,
    v_novo.appointment_time::time, v_novo.payment_method, v_novo.status,
    v_novo.deposit_amount, v_novo.deposit_paid, v_novo.deposit_status,
    v_novo.deposit_choice, null::text;
end $$;

create or replace function public.dono_cancelar_agendamento(
  p_id uuid, p_motivo text default 'Cancelado pelo painel do dono')
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text
)
language plpgsql security definer set search_path = public, extensions
as $$
declare v_novo public.appointments;
begin
  if not public.eh_dono() then
    raise exception 'Não autorizado: entre com o login real do dono.';
  end if;
  update public.appointments a
  set status = 'Cancelado', cancelled_at = now(), cancelled_by = 'dono',
      cancel_reason = left(coalesce(nullif(btrim(p_motivo), ''), 'Cancelado pelo dono'), 200)
  where a.id = p_id and a.status <> 'Cancelado'
  returning a.* into v_novo;
  if not found then raise exception 'Agendamento não encontrado ou já cancelado.'; end if;
  perform public.registrar_auditoria(p_id, 'cancelado', 'dono');
  return query select
    v_novo.id, v_novo.client_name, v_novo.client_phone, v_novo.service_id,
    v_novo.service_name, v_novo.service_duration, v_novo.service_price,
    v_novo.barber_name, v_novo.appointment_date::date,
    v_novo.appointment_time::time, v_novo.payment_method, v_novo.status,
    v_novo.deposit_amount, v_novo.deposit_paid, v_novo.deposit_status,
    v_novo.deposit_choice, null::text;
end $$;

create or replace function public.dono_confirmar_sinal(p_id uuid)
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text
)
language plpgsql security definer set search_path = public, extensions
as $$
declare v_novo public.appointments;
begin
  if not public.eh_dono() then
    raise exception 'Não autorizado: entre com o login real do dono.';
  end if;
  update public.appointments a
  set deposit_paid = true, deposit_status = 'confirmado'
  where a.id = p_id and a.deposit_amount > 0 and a.status <> 'Cancelado'
  returning a.* into v_novo;
  if not found then raise exception 'Agendamento sem sinal para confirmar.'; end if;
  perform public.registrar_auditoria(p_id, 'sinal_confirmado', 'dono');
  return query select
    v_novo.id, v_novo.client_name, v_novo.client_phone, v_novo.service_id,
    v_novo.service_name, v_novo.service_duration, v_novo.service_price,
    v_novo.barber_name, v_novo.appointment_date::date,
    v_novo.appointment_time::time, v_novo.payment_method, v_novo.status,
    v_novo.deposit_amount, v_novo.deposit_paid, v_novo.deposit_status,
    v_novo.deposit_choice, null::text;
end $$;

-- Novo código para agendamentos antigos (sem código) ou código perdido.
create or replace function public.dono_gerar_codigo(p_id uuid)
returns table (
  id uuid, client_name text, client_phone text, service_id text,
  service_name text, service_duration text, service_price numeric,
  barber_name text, appointment_date date, appointment_time time,
  payment_method text, status text, deposit_amount numeric,
  deposit_paid boolean, deposit_status text, deposit_choice text,
  codigo_gestao text
)
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_codigo text := public.gerar_codigo_gestao();
  v_salt text := public.gerar_salt_codigo();
  v_novo public.appointments;
begin
  if not public.eh_dono() then
    raise exception 'Não autorizado: entre com o login real do dono.';
  end if;
  update public.appointments a
  set manage_code_salt = v_salt,
      manage_code_hash = public.hash_codigo_v2(v_codigo, v_salt)
  where a.id = p_id and a.status = 'Agendado'
  returning a.* into v_novo;
  if not found then raise exception 'Agendamento não encontrado.'; end if;
  perform public.registrar_auditoria(p_id, 'codigo_gerado', 'dono');
  return query select
    v_novo.id, v_novo.client_name, v_novo.client_phone, v_novo.service_id,
    v_novo.service_name, v_novo.service_duration, v_novo.service_price,
    v_novo.barber_name, v_novo.appointment_date::date,
    v_novo.appointment_time::time, v_novo.payment_method, v_novo.status,
    v_novo.deposit_amount, v_novo.deposit_paid, v_novo.deposit_status,
    v_novo.deposit_choice, v_codigo;
end $$;

-- Retenção LGPD: anonimiza atendimentos antigos encerrados.
-- Rode manualmente ou agende (pg_cron) conforme a política publicada.
create or replace function public.anonimizar_agendamentos_antigos(
  p_dias integer default null)
returns integer language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_dias integer := coalesce(p_dias, (public.barbearia_config()).retencao_dias);
  v_total integer;
begin
  if not (public.eh_dono() or auth.role() = 'service_role') then
    raise exception 'Não autorizado.';
  end if;
  update public.appointments a
  set client_name = 'Cliente removido (retenção)',
      client_phone = '00000000000',
      manage_code_hash = null,
      manage_code_salt = null
  where a.appointment_date::date < current_date - v_dias
    and a.status in ('Concluído', 'Cancelado', 'Falta')
    and a.client_phone <> '00000000000';
  get diagnostics v_total = row_count;
  perform public.registrar_auditoria(null, 'anonimizacao_retencao', 'sistema',
    jsonb_build_object('dias', v_dias, 'linhas', v_total));
  return v_total;
end $$;

-- ---------------------------------------------------------------------
-- 8. RLS + grants: fecha o acesso público amplo
-- ---------------------------------------------------------------------
alter table public.appointments enable row level security;
alter table public.bloqueios_expediente enable row level security;
alter table public.servicos_catalogo enable row level security;
alter table public.barbeiros_catalogo enable row level security;
alter table public.config_loja enable row level security;
alter table public.donos_loja enable row level security;
alter table public.agendamento_auditoria enable row level security;
alter table public.limite_tentativas enable row level security;
alter table public.segredos_loja enable row level security;

-- Remove TODAS as policies antigas (inclusive nomes desconhecidos em
-- português, ex.: "Permitir...") das tabelas expostas, preservando só
-- as policies do dono deste script (recriadas logo abaixo).
-- Usa o catálogo pg_policy direto, não a view pg_policies.
do $$
declare r record;
begin
  for r in
    select p.polname as policyname, c.relname as tablename
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('appointments', 'agendamentos', 'bloqueios_expediente',
                        'servicos_catalogo', 'barbeiros_catalogo',
                        'config_loja', 'donos_loja',
                        'agendamento_auditoria', 'limite_tentativas', 'segredos_loja')
      and p.polname not in ('appointments_dono_select',
                            'bloqueios_dono_tudo',
                            'auditoria_dono_select')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
    raise notice 'Policy antiga removida: % em %', r.policyname, r.tablename;
  end loop;
  -- Recria as do dono do zero, para garantir a definição correta
  -- mesmo se uma execução anterior as tiver criado diferentes.
  execute 'drop policy if exists appointments_dono_select on public.appointments';
  execute 'drop policy if exists bloqueios_dono_tudo on public.bloqueios_expediente';
  execute 'drop policy if exists auditoria_dono_select on public.agendamento_auditoria';
end $$;

-- Dono autenticado e cadastrado: lê a agenda e o expediente.
-- Escrita em appointments só pelas RPCs do dono (sem insert/delete direto).
create policy appointments_dono_select on public.appointments
  for select to authenticated using (public.eh_dono());
create policy bloqueios_dono_tudo on public.bloqueios_expediente
  for all to authenticated
  using (public.eh_dono()) with check (public.eh_dono());
create policy auditoria_dono_select on public.agendamento_auditoria
  for select to authenticated using (public.eh_dono());
-- Catálogo/config/donos/limites: nenhuma policy = ninguém via API direta
-- (RPCs security definer e o painel do Supabase continuam acessando).

revoke all on public.appointments from public, anon, authenticated;
revoke all on public.bloqueios_expediente from public, anon, authenticated;
revoke all on public.servicos_catalogo from public, anon, authenticated;
revoke all on public.barbeiros_catalogo from public, anon, authenticated;
revoke all on public.config_loja from public, anon, authenticated;
revoke all on public.donos_loja from public, anon, authenticated;
revoke all on public.agendamento_auditoria from public, anon, authenticated;
revoke all on public.limite_tentativas from public, anon, authenticated;
revoke all on public.segredos_loja from public, anon, authenticated;

-- Tabela legada `agendamentos` (versões antigas): sem policies públicas
-- (derrubadas acima) e sem grants — ninguém acessa via API. Não apaga dados.
do $$
begin
  if to_regclass('public.agendamentos') is not null then
    execute 'alter table public.agendamentos enable row level security';
    execute 'revoke all on public.agendamentos from public, anon, authenticated';
  end if;
end $$;

grant select on public.appointments to authenticated;
grant select, insert, update, delete on public.bloqueios_expediente to authenticated;
grant select on public.agendamento_auditoria to authenticated;
grant select on public.busy_slots to anon, authenticated;
grant select on public.bloqueios_publicos to anon, authenticated;

-- Funções: nada executável por padrão; libera só o necessário.
revoke execute on function public.barbearia_config() from public, anon, authenticated;
revoke execute on function public.eh_dono() from public, anon;
grant execute on function public.eh_dono() to authenticated;
revoke execute on function public.normalizar_telefone(text) from public, anon, authenticated;
revoke execute on function public.telefone_valido(text) from public, anon, authenticated;
revoke execute on function public.hash_codigo(text) from public, anon, authenticated;
revoke execute on function public.segredo_codigo() from public, anon, authenticated;
revoke execute on function public.hash_codigo_v2(text, text) from public, anon, authenticated;
revoke execute on function public.gerar_codigo_gestao() from public, anon, authenticated;
revoke execute on function public.gerar_salt_codigo() from public, anon, authenticated;
-- duracao_texto_minutos é pura (sem acesso a dados) e é usada dentro da
-- view busy_slots, por isso anon/authenticated podem executá-la.
revoke execute on function public.duracao_texto_minutos(text) from public;
grant execute on function public.duracao_texto_minutos(text) to anon, authenticated;
revoke execute on function public.registrar_auditoria(uuid, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.registrar_tentativa(text, integer) from public, anon, authenticated;
revoke execute on function public.ip_requisicao() from public, anon, authenticated;
revoke execute on function public.expediente_liberado(date, time) from public, anon, authenticated;
revoke execute on function public.ha_conflito(date, time, integer, text, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.escolher_barbeiro_livre(date, time, integer, uuid) from public, anon, authenticated;
revoke execute on function public.validar_expediente_slot(date, time, integer) from public, anon, authenticated;
revoke execute on function public.validar_slot(date, time, integer, text, uuid) from public, anon, authenticated;
revoke execute on function public.resposta_agendamento(public.appointments, text, text, text) from public, anon, authenticated;
revoke execute on function public.autenticar_cliente(text, text) from public, anon, authenticated;
revoke execute on function public.validar_prazo_gestao(public.appointments) from public, anon, authenticated;
revoke execute on function public.appointments_intervalo() from public, anon, authenticated;
revoke execute on function public.appointments_transicoes() from public, anon, authenticated;

revoke execute on function public.criar_agendamento(text, text, text, text, date, time, text, text) from public;
grant execute on function public.criar_agendamento(text, text, text, text, date, time, text, text) to anon, authenticated;
revoke execute on function public.buscar_agendamento_cliente(text, text) from public;
grant execute on function public.buscar_agendamento_cliente(text, text) to anon, authenticated;
revoke execute on function public.remarcar_agendamento_cliente(text, text, date, time) from public;
grant execute on function public.remarcar_agendamento_cliente(text, text, date, time) to anon, authenticated;
revoke execute on function public.cancelar_agendamento_cliente(text, text) from public;
grant execute on function public.cancelar_agendamento_cliente(text, text) to anon, authenticated;

revoke execute on function public.dono_atualizar_status(uuid, text) from public, anon;
grant execute on function public.dono_atualizar_status(uuid, text) to authenticated;
revoke execute on function public.dono_cancelar_agendamento(uuid, text) from public, anon;
grant execute on function public.dono_cancelar_agendamento(uuid, text) to authenticated;
revoke execute on function public.dono_confirmar_sinal(uuid) from public, anon;
grant execute on function public.dono_confirmar_sinal(uuid) to authenticated;
revoke execute on function public.dono_gerar_codigo(uuid) from public, anon;
grant execute on function public.dono_gerar_codigo(uuid) to authenticated;
revoke execute on function public.anonimizar_agendamentos_antigos(integer) from public, anon;
grant execute on function public.anonimizar_agendamentos_antigos(integer) to authenticated;

-- Realtime público da agenda: remove da publicação se estiver lá
-- (assinante anônimo receberia nome/telefone de cada agendamento).
do $$
begin
  begin
    alter publication supabase_realtime drop table public.appointments;
  exception when others then null;
  end;
  begin
    alter publication supabase_realtime drop table public.bloqueios_expediente;
  exception when others then null;
  end;
end $$;

-- Conferência final (falha alto = rollback de tudo, nada meio-aplicado):
-- só as 3 policies do dono, anon sem grant em tabela sensível e sem
-- execute nas funções internas.
do $$
declare v_restantes text;
begin
  select string_agg(c.relname || '.' || p.polname, ', ')
    into v_restantes
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname in ('appointments', 'agendamentos', 'bloqueios_expediente',
                      'servicos_catalogo', 'barbeiros_catalogo',
                      'config_loja', 'donos_loja', 'segredos_loja',
                      'agendamento_auditoria', 'limite_tentativas')
    and p.polname not in ('appointments_dono_select',
                          'bloqueios_dono_tudo',
                          'auditoria_dono_select');
  if v_restantes is not null then
    raise exception 'Policies antigas ainda presentes: %', v_restantes;
  end if;

  select string_agg(distinct g.table_name || ':' || g.privilege_type, ', ')
    into v_restantes
  from information_schema.role_table_grants g
  where g.table_schema = 'public'
    and g.grantee in ('anon', 'PUBLIC')
    and g.table_name in ('appointments', 'agendamentos', 'bloqueios_expediente',
                         'servicos_catalogo', 'barbeiros_catalogo',
                         'config_loja', 'donos_loja', 'segredos_loja',
                         'agendamento_auditoria', 'limite_tentativas');
  if v_restantes is not null then
    raise exception 'Grants públicos ainda presentes: %', v_restantes;
  end if;

  if has_function_privilege('anon', 'public.autenticar_cliente(text,text)', 'execute')
     or has_function_privilege('anon', 'public.registrar_tentativa(text,integer)', 'execute')
     or has_function_privilege('anon', 'public.hash_codigo_v2(text,text)', 'execute')
     or has_function_privilege('anon', 'public.segredo_codigo()', 'execute')
     or has_function_privilege('authenticated', 'public.segredo_codigo()', 'execute') then
    raise exception 'Função interna executável pela API.';
  end if;
  raise notice 'OK: policies, grants e funções internas conferidos.';
end $$;

commit;

-- ---------------------------------------------------------------------
-- 9. CADASTRAR O DONO (fazer uma vez, depois de criar o usuário em
--    Authentication > Users). Troque o UUID e o e-mail e rode só
--    estas linhas (descomente):
--
-- insert into public.donos_loja (user_id, email)
-- values ('COLE-O-UUID-DO-USUARIO', 'dono@exemplo.com')
-- on conflict (user_id) do update set email = excluded.email, ativo = true;
--
-- TESTES RÁPIDOS depois de aplicar (SQL Editor):
--   select * from public.busy_slots limit 5;         -- sem nome/telefone
--   select * from public.bloqueios_publicos limit 5; -- sem motivo
-- E no site: agendar (recebe código), remarcar com telefone+código,
-- entrar no painel com e-mail do dono e conferir a agenda completa;
-- com o login de demonstração, o painel NÃO mostra a agenda do banco.
-- =====================================================================
