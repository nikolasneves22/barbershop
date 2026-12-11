/**
 * Lembretes automáticos no WhatsApp — Barbearia Novo Estilo.
 *
 * O que já funciona (sem nenhuma credencial):
 *  - cálculo dos lembretes de cada agendamento confirmado: 1 dia antes
 *    e 2 horas antes, com a mensagem pronta (nome, serviço, barbeiro,
 *    data/hora, endereço) e link wa.me para enviar manualmente;
 *  - lista de lembretes vencidos e registro local de "já enviado".
 *
 * O que NÃO funciona sozinho (e não é fingido aqui):
 *  - o envio automático exige a API oficial do WhatsApp Business
 *    (número ligado à API, token e template aprovado pela Meta).
 *    `sendReminderViaWebhook()` já deixa o disparo pronto: basta
 *    configurar VITE_WHATSAPP_WEBHOOK_URL (e, no servidor,
 *    WHATSAPP_API_TOKEN) apontando para o endpoint que chama a API.
 *    Sem essa variável, a função retorna { ok: false, reason:
 *    "not_configured" } e nada quebra. Ver REMINDERS.md.
 */

import { SHOP_CONFIG, buildClientWhatsappUrl } from "../config/shopConfig";
import type { Appointment } from "../services/appointmentsService";

export type ReminderKind = "day_before" | "two_hours";

export interface Reminder {
  id: string; // `${appointmentId}:${kind}`
  appointmentId: string;
  kind: ReminderKind;
  dueAt: string; // ISO
  message: string;
  waUrl: string; // wa.me do CLIENTE com a mensagem pronta (fallback manual)
  sent: boolean;
  appointment: Appointment;
}

const SENT_KEY = "novo-estilo.reminders.sent.v1";

function readSent(): Record<string, true> {
  try {
    const raw = window.localStorage.getItem(SENT_KEY);
    return raw ? (JSON.parse(raw) as Record<string, true>) : {};
  } catch {
    return {};
  }
}

export function isReminderSent(id: string): boolean {
  return Boolean(readSent()[id]);
}

export function markReminderSent(id: string): void {
  try {
    const sent = readSent();
    sent[id] = true;
    window.localStorage.setItem(SENT_KEY, JSON.stringify(sent));
  } catch {
    // Sem localStorage, o "enviado" só vale nesta sessão.
  }
}

export function reminderLabel(kind: ReminderKind): string {
  return kind === "day_before" ? "1 dia antes" : "2 horas antes";
}

export function formatDateBR(dateISO: string): string {
  return dateISO.split("-").reverse().join("/");
}

export function buildReminderMessage(a: Appointment, kind: ReminderKind): string {
  const addr = SHOP_CONFIG.address;
  const when =
    kind === "day_before"
      ? `amanhã, ${formatDateBR(a.date)} às ${a.time}`
      : `hoje, ${formatDateBR(a.date)} às ${a.time}`;
  return (
    `Olá, ${a.clientName}! Lembrete da ${SHOP_CONFIG.shopName}: ` +
    `seu agendamento é ${when} — ${a.service.name} com ${a.barberName}. ` +
    `Endereço: ${addr.street}, ${addr.neighborhood} — ${addr.city}/${addr.state}. ` +
    `Para confirmar, responda "confirmo". Para remarcar, responda "remarcar".`
  );
}

function appointmentDateTime(a: Appointment): Date {
  const [y, m, d] = a.date.split("-").map(Number);
  const [h, min] = a.time.split(":").map(Number);
  return new Date(y, m - 1, d, h, min);
}

/** Lembretes de um agendamento (só "Agendado" e futuros). */
export function remindersForAppointment(a: Appointment, now = new Date()): Reminder[] {
  if (a.status !== "Agendado") return [];
  const at = appointmentDateTime(a);
  if (at <= now) return [];
  const sent = readSent();
  const make = (kind: ReminderKind, due: Date): Reminder => {
    const id = `${a.id}:${kind}`;
    const message = buildReminderMessage(a, kind);
    return {
      id,
      appointmentId: a.id,
      kind,
      dueAt: due.toISOString(),
      message,
      waUrl: buildClientWhatsappUrl(a.clientPhone, message),
      sent: Boolean(sent[id]),
      appointment: a,
    };
  };
  const dayBefore = new Date(at);
  dayBefore.setDate(dayBefore.getDate() - 1);
  const twoHours = new Date(at.getTime() - 2 * 60 * 60 * 1000);
  return [make("day_before", dayBefore), make("two_hours", twoHours)];
}

/** Todos os lembretes dos agendamentos carregados, ordenados por vencimento. */
export function computeReminders(appointments: Appointment[], now = new Date()): Reminder[] {
  return appointments
    .flatMap((a) => remindersForAppointment(a, now))
    .sort((x, y) => x.dueAt.localeCompare(y.dueAt));
}

/** Lembretes já vencidos e ainda não marcados como enviados. */
export function dueReminders(appointments: Appointment[], now = new Date()): Reminder[] {
  return computeReminders(appointments, now).filter(
    (r) => !r.sent && new Date(r.dueAt) <= now,
  );
}

export interface WebhookResult {
  ok: boolean;
  reason?: string;
}

/**
 * Disparo pronto para a API do WhatsApp Business, via webhook configurável.
 * O servidor do webhook deve: validar o token, chamar a API oficial
 * (template aprovado) e responder 2xx. Sem VITE_WHATSAPP_WEBHOOK_URL,
 * retorna not_configured — nunca dispara nada sozinho.
 */
export async function sendReminderViaWebhook(
  reminder: Reminder,
  appointment: Appointment,
): Promise<WebhookResult> {
  const url = import.meta.env.VITE_WHATSAPP_WEBHOOK_URL as string | undefined;
  if (!url) return { ok: false, reason: "not_configured" };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: appointment.clientPhone,
        message: reminder.message,
        appointmentId: appointment.id,
        kind: reminder.kind,
      }),
    });
    if (!res.ok) return { ok: false, reason: `http_${res.status}` };
    markReminderSent(reminder.id);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "fetch_failed" };
  }
}
