/**
 * Relatórios do painel do dono — calculados SEMPRE a partir dos
 * agendamentos carregados (Supabase ou fallback local). Nenhum número
 * aqui é inventado: com zero agendamentos, tudo é zero / vazio.
 *
 * Divergência do código ao vivo: aqui não existe status "cancelado" —
 * cancelar um agendamento APAGA a linha do banco, então o histórico de
 * cancelamentos não existe. As faltas só passam a ser contadas quando
 * o dono marca um agendamento como "Falta" no painel (status novo
 * desta versão). Até lá, o relatório mostra 0 faltas e explica isso.
 */

import { SHOP_CONFIG, generateTimeSlots } from "../config/shopConfig";
import { filtrarHorariosDaData } from "../lib/expediente";
import type { BloqueioExpediente } from "../lib/expediente";
import type { Appointment } from "../services/appointmentsService";

function isActive(a: Appointment): boolean {
  return a.status !== "Falta";
}

export interface NoShowReport {
  total: number;
  concluidos: number;
  faltas: number;
  /** Faltas / total de agendamentos. */
  missedRate: number; // 0..1
}

export function noShowReport(appointments: Appointment[]): NoShowReport {
  const total = appointments.length;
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
 * Dias mais vazios nos próximos `days` dias: grade de horários (40 min)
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
  const allSlots = generateTimeSlots("07:00", "19:40", 40);
  const out: EmptyDay[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    const iso = toISODate(d);
    const disp = filtrarHorariosDaData(iso, allSlots, bloqueios);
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
