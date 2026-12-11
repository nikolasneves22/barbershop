-- Migração (OPCIONAL, aplicar no Supabase quando quiser guardar o sinal
-- no banco): adiciona as colunas de sinal à tabela `appointments`.
--
-- Como aplicar: no painel do Supabase, SQL Editor > New query, cole
-- este arquivo e rode (Run). É seguro rodar mais de uma vez
-- (IF NOT EXISTS).
-- Depois de aplicar, o app passa a ler deposit_amount/deposit_paid
-- direto do banco; antes disso, o sinal fica no registro local do
-- navegador (src/services/appointmentsService.ts, sidecar
-- "novo-estilo.deposits.v1") e o insert continua usando só as
-- 13 colunas atuais — nada quebra.

alter table public.appointments
  add column if not exists deposit_amount numeric not null default 0;

alter table public.appointments
  add column if not exists deposit_paid boolean not null default false;

-- Sugestão (também opcional): o status de falta ("Falta") já é aceito
-- pelo app no painel do dono (botão "Falta" na tabela de atendimentos)
-- e usado pelo relatório de faltas. O banco aceita qualquer texto em
-- `status`, então nenhuma migração é obrigatória para isso — basta o
-- dono marcar um agendamento como "Falta" quando o cliente não
-- aparecer. Até lá, o relatório mostra 0 faltas e explica o motivo.
