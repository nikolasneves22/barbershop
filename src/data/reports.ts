/**
 * Relatórios do painel do dono — calculados SEMPRE a partir dos
 * agendamentos carregados (Supabase ou fallback local). Nenhum número
 * aqui é inventado: com zero agendamentos, tudo é zero / vazio.
 *
 * Cancelamento é soft-cancel (status "Cancelado", linha preservada para
 * auditoria) e NÃO entra em faturamento/performance nem na taxa de falta.
 * As faltas são contadas quando o dono marca "Falta" no painel.
 */

import { SHOP_CONFIG, generateSlotsForDate } from "../config/shopConfig";
import { filtrarHorariosDaData } from "../lib/expediente";
import type { BloqueioExpediente } from "../lib/expediente";
import type { Appointment } from "../services/appointmentsService";

function isActive(a: Appointment): boolean {
  return a.status !== "Falta" && a.status !== "Cancelado";
}

/** Receita prevista: cancelados e faltas NUNCA entram (painel e WhatsApp). */
export function isRevenueAppointment(a: Appointment): boolean {
  return isActive(a);
}

export function revenueTotal(appointments: Appointment[]): number {
  return appointments
    .filter(isRevenueAppointment)
    .reduce((sum, a) => sum + a.service.price, 0);
}

export function countByStatus(appointments: Appointment[], status: Appointment["status"]): number {
  return appointments.filter((a) => a.status === status).length;
}

export interface NoShowReport {
  total: number;
  concluidos: number;
  faltas: number;
  /** Faltas / total de agendamentos. */
  missedRate: number; // 0..1
}

export function noShowReport(appointments: Appointment[]): NoShowReport {
  const total = appointments.filter((a) => a.status !== "Cancelado").length;
  const concluidos = appointments.filter((a) => a.status === "Concluído").length;
  const faltas = appointments.filter((a) => a.status === "Falta").length;
  return { total, concluidos, faltas, missedRate: total > 0 ? faltas / total : 0 };
}

export interface BarberPerformance {
  barberName: string;
  count: number;
  revenue: number;
}

export function barberPerformance(appointments: Appointment[]): BarberPerformance[] {
  const active = appointments.filter(isActive);
  const map = new Map<string, BarberPerformance>();
  for (const a of active) {
    const cur = map.get(a.barberName) ?? { barberName: a.barberName, count: 0, revenue: 0 };
    cur.count += 1;
    cur.revenue += a.service.price;
    map.set(a.barberName, cur);
  }
  return [...map.values()].sort((x, y) => y.count - x.count || y.revenue - x.revenue);
}

export interface ServiceSales {
  serviceName: string;
  count: number;
  revenue: number;
}

export function serviceSales(appointments: Appointment[]): ServiceSales[] {
  const active = appointments.filter(isActive);
  const map = new Map<string, ServiceSales>();
  for (const a of active) {
    const cur = map.get(a.service.name) ?? { serviceName: a.service.name, count: 0, revenue: 0 };
    cur.count += 1;
    cur.revenue += a.service.price;
    map.set(a.service.name, cur);
  }
  return [...map.values()].sort((x, y) => y.count - x.count || y.revenue - x.revenue);
}

export interface EmptyDay {
  date: string;
  totalSlots: number;
  bookedSlots: number;
  freeSlots: number;
  freeRate: number; // 0..1
}

function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Dias mais vazios nos próximos `days` dias: grade do funcionamento
 * por barbeiro menos os agendamentos ativos. Dias fechados/bloqueados
 * no expediente não entram (não são "vazios", são indisponíveis).
 * Um agendamento "Qualquer Barbeiro Disponível" ocupa 1 slot da grade.
 */
export function emptiestDays(
  appointments: Appointment[],
  bloqueios: BloqueioExpediente[],
  days = 7,
  now = new Date(),
): EmptyDay[] {
  const active = appointments.filter(isActive);
  const out: EmptyDay[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    const iso = toISODate(d);
    // Grade do dia conforme funcionamento (domingo fechado nem entra).
    const disp = filtrarHorariosDaData(iso, generateSlotsForDate(iso), bloqueios);
    if (disp.diaFechado || disp.horariosPermitidos.length === 0) continue;
    const totalSlots = disp.horariosPermitidos.length * SHOP_CONFIG.barbers.length;
    const booked = active.filter((a) => a.date === iso).length;
    const freeSlots = Math.max(0, totalSlots - booked);
    out.push({
      date: iso,
      totalSlots,
      bookedSlots: booked,
      freeSlots,
      freeRate: totalSlots > 0 ? freeSlots / totalSlots : 0,
    });
  }
  return out.sort((x, y) => y.freeRate - x.freeRate || x.date.localeCompare(y.date));
}
