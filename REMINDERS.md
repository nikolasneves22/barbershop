# Lembretes no WhatsApp — Barbearia Novo Estilo

## O que funciona hoje (manual, sem credencial)

- Para cada agendamento "Agendado" e futuro, o painel calcula lembretes
  de **1 dia antes** e **2 horas antes** (`src/data/reminders.ts`).
- O botão **Enviar no WhatsApp** abre a conversa com a mensagem pronta
  (link `wa.me`, com `noopener`). O "enviado" fica no aparelho e é
  apagado ao sair do painel.

## Envio automático: NÃO roda no navegador (segurança)

A versão anterior tinha um webhook configurável por variável pública
(`VITE_WHATSAPP_WEBHOOK_URL`). Isso foi **removido**: uma URL pública no
site, sem assinatura, permitiria a qualquer pessoa disparar mensagens
pelo número oficial da barbearia.

Para automatizar de verdade, o disparo precisa sair do site:

1. Número ligado à **API oficial do WhatsApp Business** (Meta), com
   template de lembrete aprovado.
2. **Servidor/cron autenticado** (ex.: função agendada no Supabase ou
   servidor próprio) que lê os agendamentos do banco com credencial de
   servidor, monta a mensagem e chama a API oficial com o token guardado
   no servidor — nunca em variável `VITE_` nem no navegador.
3. O servidor deve validar o agendamento no banco (não aceitar
   telefone/mensagem livres vindos de fora), respeitar opt-out e
   registrar o envio.

Não use APIs não oficiais: o número pode ser banido.
