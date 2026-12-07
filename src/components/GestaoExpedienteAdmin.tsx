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
  status: "Agendado" | "Concluído";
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
  status: "Agendado" | "Concluído";
}

const LOCAL_FALLBACK_KEY = "sistema_barbearia_appointments_v1";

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
  };
}

export async function fetchAppointments(): Promise<Appointment[]> {
  if (!hasSupabaseConfig()) {
    try {
      const raw = window.localStorage.getItem(LOCAL_FALLBACK_KEY);
      return raw ? JSON.parse(raw) : [];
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

  return (data as AppointmentRow[]).map(mapRowToAppointment);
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

  return mapRowToAppointment(data as AppointmentRow);
}

export async function updateAppointmentStatusInDb(
  id: string,
  status: "Agendado" | "Concluído"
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