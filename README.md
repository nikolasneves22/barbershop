# Barbearia Novo Estilo — App de agendamento

React + TypeScript + Vite + Supabase. Correções da auditoria de
segurança/jurídico de 13/12/2026 aplicadas em código e SQL
(`supabase/seguranca-correcao.sql`). Guia de aplicação passo a passo:
arquivo `barbearia-aplicar-correcoes.md` entregue junto (Supabase +
Vercel + troca do login ao vender + barreira anti-IA).

## Como a segurança funciona agora

- **Visitante** só recebe `busy_slots` (data/hora/barbeiro/duração) e
  `bloqueios_publicos` (sem motivo). Nome/telefone nunca vão para o
  navegador de quem não é o dono. Sem Realtime público da agenda.
- **Agendar/remarcar/cancelar** passa por RPC no servidor que valida
  catálogo (preço/duração/barbeiro nas tabelas `servicos_catalogo` /
  `barbeiros_catalogo`), telefone, janela de datas, expediente,
  sobreposição por duração e limites anti-spam por telefone/IP.
- **Remarcar/cancelar** exige telefone completo + código do
  agendamento (mostrado uma vez na reserva; no banco, só o hash),
  com prazo de 4h e limite de tentativas.
- **Sinal PIX** nasce "aguardando conferência" — dizer "já paguei"
  não confirma. O dono confirma no painel ("Conferi o sinal") após
  ver o comprovante.
- **Cancelar** é soft-cancel com auditoria (`agendamento_auditoria`);
  ninguém apaga linha pela API.
- **Painel completo** só com login real do Supabase Auth de usuário
  cadastrado em `donos_loja` (RLS). Cadastro público deve ficar
  desligado no Supabase Auth.
- **Jurídico**: política de privacidade, termos e regras de
  sinal/cancelamento no site, aviso LGPD antes de confirmar e
  identificação do fornecedor configurável em
  `SHOP_CONFIG.legal` (`src/config/shopConfig.ts`) — preencher por
  cliente antes de vender.
- **Barreira anti-IA**: `public/robots.txt` bloqueia crawlers de IA
  conhecidos (GPTBot, ClaudeBot, CCBot, Google-Extended,
  PerplexityBot, Bytespider, Meta-ExternalAgent etc.) sem bloquear
  buscadores normais; meta `noai/noimageai` e header `X-Robots-Tag`
  no `vercel.json`. É redução de raspagem, não bloqueio absoluto —
  ver guia para Cloudflare/Turnstile ou Vercel Bot Protection.

## Login de demonstração (mantido por decisão do Nikolas)

`testLogin` em `src/config/shopConfig.ts` continua ativo para a demo.
Ele **não** acessa a agenda do banco: sem sessão real do Supabase, o
painel mostra só dados locais deste aparelho, com aviso na tela, e a
sessão demo expira em 8h. Ao sair, dados pessoais locais são apagados.

**Ao vender:** crie o usuário do dono no Supabase Auth, cadastre-o em
`donos_loja`, e troque usuário/senha do `testLogin` por valores
únicos do cliente ou desligue (`enabled: false`, recomendado).
Nunca repita a mesma credencial em dois clientes. Passo a passo no
guia de aplicação.

## Desenvolvimento

```bash
npm install
npm run dev     # sem .env do Supabase, roda em modo demo local
npm run build
npm run lint
```

Variáveis (`.env` local / Vercel, nunca no Git): `VITE_SUPABASE_URL`
e `VITE_SUPABASE_ANON_KEY` — somente a chave pública
(publishable/anon). Chave secreta/service_role é recusada pelo app e
nunca deve ir para variável `VITE_`, GitHub ou zip de entrega.

## Por cliente (white-label)

1. Um projeto Supabase por barbearia; aplicar
   `supabase/seguranca-correcao.sql`.
2. Editar `src/config/shopConfig.ts` (marca `brand`, grade `schedule`,
   endereço, PIX, serviços, barbeiros e TODOS os campos jurídicos
   obrigatórios de `legal`: razão social/nome, CNPJ/CPF, CEP, e-mail,
   SAC + horário, canal LGPD, versão/data dos textos) **e** as tabelas
   de catálogo no banco. Campo jurídico desconhecido fica vazio (nunca
   inventar nem placeholder ao cliente): o painel demo/admin mostra
   aviso interno listando o que falta, e não se vende/publica como loja
   real enquanto ele aparecer. Título, metadados e PWA leem a marca do
   mesmo config; `index.html`/`robots.txt` estáticos ainda são
   conferidos por cliente.
3. Trocar/desligar o login de demonstração; dono com e-mail/senha
   próprios em `donos_loja`.
4. Publicar na Vercel (headers de segurança e anti-IA já no
   `vercel.json`); conferir título/robots do cliente.
5. Entregar sem `.env`, `node_modules`, `dist` ou `.vercel`.
