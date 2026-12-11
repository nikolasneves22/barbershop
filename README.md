# Barbearia Novo Estilo — App de agendamento

React + TypeScript + Vite + Supabase (tabela `appointments`).

## Novidades (dez/2026)

1. **Lembrete no WhatsApp** — o app calcula lembretes de 1 dia antes e 2 horas
   antes de cada agendamento "Agendado". No painel do dono (Admin) há a seção
   **Lembretes**, com a mensagem pronta e o botão "Enviar no WhatsApp" (wa.me,
   manual). O envio automático precisa da API oficial do WhatsApp Business —
   ver `REMINDERS.md` e a função `sendReminderViaWebhook()` em
   `src/data/reminders.ts` (sem `VITE_WHATSAPP_WEBHOOK_URL`, nada é enviado).
2. **Sinal (PIX) de 20%** — passo 4 do agendamento (`SHOP_CONFIG.deposit` em
   `src/config/shopConfig.ts`): mostra o valor do sinal, o restante no local e
   a chave PIX, com "Já paguei o sinal" / "Vou pagar no local". O pagamento
   do sinal NÃO é confirmado automaticamente. O sinal fica no registro local
   do navegador até aplicar `supabase/migrations/add-deposit-columns.sql`
   (opcional, `deposit_amount` / `deposit_paid`); o insert no Supabase
   continua usando só as 13 colunas atuais.
3. **Relatórios no painel do dono** — taxa de faltas, desempenho por barbeiro,
   serviço mais vendido e dias mais vazios nos próximos 7 dias
   (`src/data/reports.ts`). O botão **Falta** na tabela marca o agendamento
   como "Falta" sem apagá-lo; cancelamentos apagados não entram no histórico.
4. **Remarcar em 1 toque** — aba "Remarcar": o cliente informa nome +
   WhatsApp, escolhe o agendamento e a nova data/hora livre, e o app faz
   UPDATE de `appointment_date`/`appointment_time` no mesmo registro
   (`src/components/RescheduleFlow.tsx`).

## React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
