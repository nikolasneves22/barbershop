import { supabase } from "../lib/supabaseClient";
import { normalizeTimeSlot } from "../config/shopConfig";
import type { ServiceItem } from "../config/shopConfig";
import {
  listarBloqueiosExpediente,
  filtrarHorariosDaData,
} from "../lib/expediente";

export interface Appointment {
  id: string;
  clientName: string;
  clientPhone: string;
  service: ServiceItem;
  barberName: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  paymentMethod: string;
  status: "Agendado" | "Concluído" | "Falta";
  /** Sinal (PIX) — ver supabase/migrations/add-deposit-columns.sql. */
  depositAmount?: number;
  depositPaid?: boolean;
  depositChoice?: "paid" | "pay_at_shop" | "none";
}

interface AppointmentRow {
  id: string;
  client_name: string;
  client_phone: string;
  service_id: string;
  service_name: string;
  service_duration: string;
  service_price: number;
  barber_name: string;
  appointment_date: string;
  appointment_time: string;
  payment_method: string;
  status: "Agendado" | "Concluído" | "Falta";
  deposit_amount?: number;
  deposit_paid?: boolean;
}

const LOCAL_FALLBACK_KEY = "sistema_barbearia_appointments_v1";

/**
 * Sinal (PIX) guardado no navegador (sidecar) até a migração
 * supabase/migrations/add-deposit-columns.sql ser aplicada: o insert
 * no Supabase continua usando só as 13 colunas atuais e não quebra.
 * Depois da migração, o adaptador lê deposit_amount/deposit_paid do banco.
 */
const DEPOSIT_KEY = "novo-estilo.deposits.v1";

export interface DepositRecord {
  amount: number;
  paid: boolean;
  choice: "paid" | "pay_at_shop" | "none";
}

function readDeposits(): Record<string, DepositRecord> {
  try {
    const raw = window.localStorage.getItem(DEPOSIT_KEY);
    return raw ? (JSON.parse(raw) as Record<string, DepositRecord>) : {};
  } catch {
    return {};
  }
}

export function saveDepositLocal(appointmentId: string, deposit: DepositRecord): void {
  try {
    const all = readDeposits();
    all[appointmentId] = deposit;
    window.localStorage.setItem(DEPOSIT_KEY, JSON.stringify(all));
  } catch {
    // Sem localStorage, o sinal só vale nesta sessão.
  }
}

function attachDeposit(a: Appointment): Appointment {
  if (a.depositAmount !== undefined) return a;
  const d = readDeposits()[a.id];
  return d
    ? { ...a, depositAmount: d.amount, depositPaid: d.paid, depositChoice: d.choice }
    : a;
}

function hasSupabaseConfig(): boolean {
  return Boolean(
    import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
  );
}

function mapRowToAppointment(row: AppointmentRow): Appointment {
  return {
    id: row.id,
    clientName: row.client_name,
    clientPhone: row.client_phone,
    service: {
      id: row.service_id,
      name: row.service_name,
      duration: row.service_duration,
      price: Number(row.service_price),
    },
    barberName: row.barber_name,
    date: row.appointment_date,
    time: normalizeTimeSlot(row.appointment_time),
    paymentMethod: row.payment_method,
    status: row.status,
    depositAmount: row.deposit_amount !== undefined ? Number(row.deposit_amount) : undefined,
    depositPaid: row.deposit_paid,
  };
}

export async function fetchAppointments(): Promise<Appointment[]> {
  if (!hasSupabaseConfig()) {
    try {
      const raw = window.localStorage.getItem(LOCAL_FALLBACK_KEY);
      const list = raw ? (JSON.parse(raw) as Appointment[]) : [];
      return list.map(attachDeposit);
    } catch {
      return [];
    }
  }

  const { data, error } = await supabase
    .from("appointments")
    .select("*")
    .order("appointment_date", { ascending: true })
    .order("appointment_time", { ascending: true });

  if (error) {
    throw new Error(`Erro ao carregar agendamentos: ${error.message}`);
  }

  return (data as AppointmentRow[]).map((row) => attachDeposit(mapRowToAppointment(row)));
}

export async function createAppointmentInDb(
  appt: Omit<Appointment, "id">
): Promise<Appointment> {
  const normalizedTime = normalizeTimeSlot(appt.time);

  // Valida bloqueios de folga, saída antecipada e dias fixos no expediente
  if (hasSupabaseConfig()) {
    const bloqueios = await listarBloqueiosExpediente();
    const disponibilidade = filtrarHorariosDaData(
      appt.date,
      [normalizedTime],
      bloqueios
    );

    const slotLiberado =
      !disponibilidade.diaFechado &&
      disponibilidade.horariosPermitidos.some(
        (slot) => normalizeTimeSlot(slot) === normalizedTime
      );

    if (!slotLiberado) {
      throw new Error(
        disponibilidade.motivoFechamento ||
          "Este dia ou horário está bloqueado no expediente."
      );
    }
  }

  if (!hasSupabaseConfig()) {
    const created: Appointment = {
      ...appt,
      id: String(Date.now()),
      time: normalizedTime,
    };
    const current = await fetchAppointments();
    const updated = [...current, created];
    window.localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(updated));
    return created;
  }

  // Checagem final no banco antes de inserir para evitar condição de corrida
  const { data: existingRows, error: checkError } = await supabase
    .from("appointments")
    .select("id, barber_name, appointment_time")
    .eq("appointment_date", appt.date);

  if (checkError) {
    throw new Error(`Erro ao validar disponibilidade: ${checkError.message}`);
  }

  const hasConflict = (existingRows || []).some((row) => {
    if (normalizeTimeSlot(row.appointment_time) !== normalizedTime) return false;
    const sameBarber = row.barber_name === appt.barberName;
    const generalSlot =
      row.barber_name === "Qualquer Barbeiro Disponível" ||
      appt.barberName === "Qualquer Barbeiro Disponível";
    return sameBarber || generalSlot;
  });

  if (hasConflict) {
    throw new Error(
      "Este horário acabou de ser reservado por outro cliente. Escolha outro horário."
    );
  }

  const { data, error } = await supabase
    .from("appointments")
    .insert({
      client_name: appt.clientName,
      client_phone: appt.clientPhone,
      service_id: appt.service.id,
      service_name: appt.service.name,
      service_duration: appt.service.duration,
      service_price: appt.service.price,
      barber_name: appt.barberName,
      appointment_date: appt.date,
      appointment_time: normalizedTime,
      payment_method: appt.paymentMethod,
      status: appt.status,
    })
    .select("*")
    .single();

  if (error) {
    throw new Error(`Erro ao salvar agendamento: ${error.message}`);
  }

  const created = mapRowToAppointment(data as AppointmentRow);
  if (appt.depositAmount !== undefined && appt.depositAmount > 0) {
    saveDepositLocal(created.id, {
      amount: appt.depositAmount,
      paid: Boolean(appt.depositPaid),
      choice: appt.depositChoice ?? "none",
    });
  }
  return attachDeposit(created);
}

export async function updateAppointmentStatusInDb(
  id: string,
  status: "Agendado" | "Concluído" | "Falta"
): Promise<void> {
  if (!hasSupabaseConfig()) {
    const current = await fetchAppointments();
    const updated = current.map((item) =>
      item.id === id ? { ...item, status } : item
    );
    window.localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(updated));
    return;
  }

  const { error } = await supabase
    .from("appointments")
    .update({ status })
    .eq("id", id);

  if (error) {
    throw new Error(`Erro ao atualizar status: ${error.message}`);
  }
}

export async function deleteAppointmentInDb(id: string): Promise<void> {
  if (!hasSupabaseConfig()) {
    const current = await fetchAppointments();
    const updated = current.filter((item) => item.id !== id);
    window.localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(updated));
    return;
  }

  const { error } = await supabase.from("appointments").delete().eq("id", id);

  if (error) {
    throw new Error(`Erro ao remover agendamento: ${error.message}`);
  }
}

/**
 * Conflito de horário (mesma regra da tela de agendamento): o mesmo
 * barbeiro no mesmo dia/hora, ou qualquer agendamento "Qualquer
 * Barbeiro Disponível" no mesmo horário. `excludeId` ignora o próprio
 * agendamento (usado na remarcação).
 */
export function isSlotOccupied(
  existingAppointments: Appointment[],
  targetDate: string,
  targetTime: string,
  targetBarber: string,
  excludeId?: string
): boolean {
  const normalizedTargetTime = normalizeTimeSlot(targetTime);
  return existingAppointments.some((appt) => {
    if (excludeId && appt.id === excludeId) return false;
    if (appt.status === "Falta") return false;
    if (appt.date !== targetDate) return false;
    if (normalizeTimeSlot(appt.time) !== normalizedTargetTime) return false;
    const sameBarber = appt.barberName === targetBarber;
    const generalSlot =
      appt.barberName === "Qualquer Barbeiro Disponível" ||
      targetBarber === "Qualquer Barbeiro Disponível";
    return sameBarber || generalSlot;
  });
}

/**
 * Remarcar em 1 toque: UPDATE por id de appointment_date e
 * appointment_time no mesmo registro — não cancela nem cria um novo
 * agendamento. Valida bloqueios de expediente e conflitos, e funciona
 * no fallback local quando o Supabase não está configurado.
 */
export async function updateAppointmentDateTimeInDb(
  id: string,
  newDate: string,
  newTime: string
): Promise<Appointment> {
  const normalizedTime = normalizeTimeSlot(newTime);
  const all = await fetchAppointments();
  const target = all.find((item) => item.id === id);
  if (!target) {
    throw new Error("Agendamento não encontrado.");
  }

  if (isSlotOccupied(all, newDate, normalizedTime, target.barberName, id)) {
    throw new Error(
      "Este horário já foi reservado para este dia e barbeiro. Escolha outro horário."
    );
  }

  if (!hasSupabaseConfig()) {
    const updated = all.map((item) =>
      item.id === id ? { ...item, date: newDate, time: normalizedTime } : item
    );
    window.localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(updated));
    const result = updated.find((item) => item.id === id);
    if (!result) throw new Error("Agendamento não encontrado.");
    return result;
  }

  // Valida bloqueios de folga, saída antecipada e dias fixos no expediente
  const bloqueios = await listarBloqueiosExpediente();
  const disponibilidade = filtrarHorariosDaData(newDate, [normalizedTime], bloqueios);
  const slotLiberado =
    !disponibilidade.diaFechado &&
    disponibilidade.horariosPermitidos.some(
      (slot) => normalizeTimeSlot(slot) === normalizedTime
    );
  if (!slotLiberado) {
    throw new Error(
      disponibilidade.motivoFechamento ||
        "Este dia ou horário está bloqueado no expediente."
    );
  }

  const { data, error } = await supabase
    .from("appointments")
    .update({ appointment_date: newDate, appointment_time: normalizedTime })
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    throw new Error(`Erro ao remarcar agendamento: ${error.message}`);
  }

  return attachDeposit(mapRowToAppointment(data as AppointmentRow));
}

/** Agendamentos futuros e ainda agendados de um cliente (nome + telefone). */
export async function findClientAppointments(
  name: string,
  phone: string
): Promise<Appointment[]> {
  const nameQuery = name.trim().toLowerCase();
  const phoneDigits = phone.replace(/\D/g, "");
  const all = await fetchAppointments();
  const now = new Date();
  const todayISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;

  return all
    .filter((a) => {
      if (a.status !== "Agendado") return false;
      if (a.date < todayISO) return false;
      if (!a.clientName.toLowerCase().includes(nameQuery)) return false;
      const storedDigits = a.clientPhone.replace(/\D/g, "");
      if (!phoneDigits || !storedDigits) return false;
      const tail = 9;
      return (
        storedDigits.endsWith(phoneDigits.slice(-tail)) ||
        phoneDigits.endsWith(storedDigits.slice(-tail))
      );
    })
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return normalizeTimeSlot(a.time).localeCompare(normalizeTimeSlot(b.time));
    });
}
