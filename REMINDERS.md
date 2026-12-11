# Lembretes automáticos no WhatsApp — Barbearia Novo Estilo

## O que já funciona (sem credencial nenhuma)

- Para cada agendamento **"Agendado"** e futuro, o app calcula 2 lembretes:
  **1 dia antes** e **2 horas antes** (`src/data/reminders.ts`).
- Cada lembrete tem a mensagem pronta (nome, serviço, barbeiro, data/hora,
  endereço) e um link `wa.me` para o WhatsApp do cliente.
- No **painel do dono** (aba Admin) há a seção **Lembretes**, com os
  lembretes vencidos/próximos, o status (pendente / enviado) e o botão
  **Enviar no WhatsApp**, que abre a conversa com a mensagem pronta —
  é o fallback manual, que funciona hoje.
- O envio manual marca o lembrete como enviado (localStorage).

## O que falta para automatizar de verdade

O envio automático **não** funciona sozinho e o código não finge que
funciona. Falta ligar a **API oficial do WhatsApp Business**:

1. **Conta WhatsApp Business** na Meta (Business Manager) + número
   da barbearia ligado à API oficial (não o WhatsApp pessoal do barbeiro).
2. **Template de mensagem aprovado** pela Meta (ex.: lembrete de
   agendamento com nome, serviço, data e hora).
3. **Servidor/webhook**: um endpoint que recebe o lembrete e chama a
   API oficial com o token. O app já tem a função pronta
   `sendReminderViaWebhook()` em `src/data/reminders.ts`: basta
   configurar a variável `VITE_WHATSAPP_WEBHOOK_URL` no `.env`
   apontando para esse endpoint (ex.:
   `VITE_WHATSAPP_WEBHOOK_URL=https://seu-servidor.com/api/whatsapp/reminder`).
   Sem essa variável, a função retorna `not_configured` e nada é enviado.
4. **Agendador**: um cron (ex.: a cada 15 min) que chama
   `dueReminders()` e dispara `sendReminderViaWebhook()` para cada
   lembrete vencido — ou o próprio webhook consulta os agendamentos.

> Alternativa sem servidor próprio: usar um provedor da API oficial
> (ex.: Twilio, Z-API oficial, 360dialog) que já oferece webhook +
> templates; o `VITE_WHATSAPP_WEBHOOK_URL` aponta para o endpoint
> dele. Não use APIs não oficiais: o número pode ser banido.
