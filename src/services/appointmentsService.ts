/**
 * Serviço de agendamentos — modelo de segurança (auditoria 13/12/2026):
 *
 * - VISITANTE nunca baixa a agenda completa: só `busy_slots`
 *   (data/hora/barbeiro/duração, sem nome/telefone).
 * - Criar/remarcar/cancelar pelo cliente passa por RPC no servidor
 *   (supabase/seguranca-correcao.sql), que valida catálogo, preço,
 *   duração, expediente, sobreposição e limites anti-spam. Remarcar/
 *   cancelar exige telefone completo + código do agendamento.
 * - PAINEL completo só com sessão real do Supabase Auth (dono em
 *   `donos_loja`, via RLS). Login de demonstração e modo sem Supabase
 *   enxergam apenas os dados locais deste aparelho — nunca a base.
 * - Fallback local (localStorage) só em DESENVOLVIMENTO sem Supabase.
 *   Em produção sem Supabase válido o agendamento é BLOQUEADO (nunca
 *   reserva falsa só neste aparelho). Com Supabase configurado, não há
 *   caminho direto para a tabela `appointments` a partir do visitante.
 * - Sinal PIX: nasce "pendente_conferencia"; autodeclaração do cliente
 *   nunca vira "pago". Só o dono confirma após conferir o comprovante.
 * - Cancelar é soft-cancel (status "Cancelado" + auditoria), sem apagar.
 */
import {
  BOOKING_UNAVAILABLE_MESSAGE,
  hasRealSession,
  isBookingBlockedInProduction,
  isSupabaseConfigured,
  supabase,
} from "../lib/supabaseClient";
import {
  SHOP_CONFIG,
  calcDeposit,
  closedDayMessage,
  durationMinutes,
  isOpenWeekday,
  isSlotWithinOpeningHours,
  isValidBrPhone,
  normalizePhoneDigits,
  normalizeTimeSlot,
  weekdayOfISODate,
} from "../config/shopConfig";
import type { ServiceItem } from "../config/shopConfig";
import { filtrarHorariosDaData, listarBloqueiosPublicos } from "../lib/expediente";

export type AppointmentStatus = "Agendado" | "Concluído" | "Falta" | "Cancelado";
export type DepositStatus =
  | "sem_sinal"
  | "pendente_conferencia"
  | "a_pagar_no_local"
  | "confirmado"
  | "reembolsado";

export interface Appointment {
  id: string;
  clientName: string;
  clientPhone: string;
  service: ServiceItem;
  barberName: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  paymentMethod: string;
  status: AppointmentStatus;
  depositAmount?: number;
  /** true somente após o dono conferir o comprovante. */
  depositPaid?: boolean;
  depositStatus?: DepositStatus;
  depositChoice?: "paid" | "pay_at_shop" | "none";
  /** Código de gestão em texto puro — só existe na resposta da criação. */
  manageCode?: string;
}

/** Ocupação pública mínima: sem nome, sem telefone, sem preço. */
export interface BusySlot {
  date: string;
  time: string;
  barberName: string;
  durationMinutes: number;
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
  status: AppointmentStatus;
  deposit_amount?: number | null;
  deposit_paid?: boolean | null;
  deposit_status?: DepositStatus | null;
  deposit_choice?: string | null;
  codigo_gestao?: string | null;
  /** Erro estruturado das RPCs do cliente (sem raise, p/ o contador
   *  de tentativas/anti-spam persistir). Presente = id nulo. */
  erro_codigo?: string | null;
  erro_mensagem?: string | null;
}

/** Linha de RPC do cliente: erro estruturado vira exceção pt-BR. */
function rpcClientRow(data: unknown, fallback: string): AppointmentRow {
  const row = (Array.isArray(data) ? data[0] : data) as AppointmentRow | null;
  if (row?.erro_mensagem) {
    throw new Error(
      row.erro_mensagem.length <= 220 ? row.erro_mensagem : fallback,
    );
  }
  if (!row?.id) throw new Error(fallback);
  return row;
}

const LOCAL_KEY = "sistema_barbearia_appointments_v1";
const LEGACY_DEPOSIT_KEY = "novo-estilo.deposits.v1";
const OWNER_COLUMNS =
  "id, client_name, client_phone, service_id, service_name, service_duration, service_price, barber_name, appointment_date, appointment_time, payment_method, status, deposit_amount, deposit_paid, deposit_status, deposit_choice";

/** Mensagens seguras das RPCs (pt-BR, sem detalhe interno) que podem ir à tela. */
const SAFE_RPC_MESSAGES = [
  "horário",
  "telefone",
  "nome",
  "código",
  "codigo",
  "prazo",
  "limite",
  "serviço",
  "barbeiro",
  "data",
  "expediente",
  "bloquead",
  "tentativas",
  "agendamento não encontrado",
  "não autorizado",
  "pagamento",
];

function safeError(error: { message?: string; code?: string } | null, fallback: string): Error {
  const msg = (error?.message ?? "").trim();
  const lower = msg.toLowerCase();
  if (msg && msg.length <= 220 && SAFE_RPC_MESSAGES.some((k) => lower.includes(k))) {
    return new Error(msg);
  }
  // Erro interno não vai à tela, mas fica no console para diagnóstico.
  console.error("[barbearia] erro RPC:", error?.code ?? "", msg);
  return new Error(fallback);
}


const PAYMENT_LABELS: Record<string,string> = {
  pix: "PIX na barbearia",
  cash_at_shop: "Dinheiro na barbearia",
  card_at_shop: "Cartão na maquininha",
  "PIX (Copia e Cola)": "PIX na barbearia",
  "Dinheiro na Barbearia": "Dinheiro na barbearia",
  "Cartão na Maquininha": "Cartão na maquininha",
};
export function paymentMethodLabel(v: string): string { return PAYMENT_LABELS[v] ?? v; }

/** Produção sem backend: nenhuma ação do cliente finge funcionar local. */
function assertBookingBackendAvailable(): void {
  if (isBookingBlockedInProduction) throw new Error(BOOKING_UNAVAILABLE_MESSAGE);
}

function mapRow(row: AppointmentRow): Appointment {
  return {
    id: String(row.id),
    clientName: row.client_name,
    clientPhone: row.client_phone,
    service: {
      id: row.service_id,
      name: row.service_name,
      duration: row.service_duration,
      price: Number(row.service_price),
    },
    barberName: row.barber_name,
    date: String(row.appointment_date).slice(0, 10),
    time: normalizeTimeSlot(String(row.appointment_time).slice(0, 5)),
    paymentMethod: paymentMethodLabel(row.payment_method),
    status: row.status,
    // O servidor grava o valor calculado mesmo em "a_pagar_no_local";
    // na tela, sinal só existe se foi/será pago via PIX (pendente,
    // confirmado ou reembolsado). Sem sinal = total cheio no local.
    depositAmount:
      row.deposit_amount === null ||
      row.deposit_amount === undefined ||
      row.deposit_status === "a_pagar_no_local" ||
      row.deposit_status === "sem_sinal"
        ? undefined
        : Number(row.deposit_amount),
    depositPaid: row.deposit_paid ?? undefined,
    depositStatus: row.deposit_status ?? undefined,
    depositChoice:
      row.deposit_choice === "paid" || row.deposit_choice === "pay_at_shop"
        ? row.deposit_choice
        : row.deposit_choice === "none"
          ? "none"
          : undefined,
    manageCode: row.codigo_gestao ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Modo demo local (sem Supabase): dados só neste aparelho.
// ---------------------------------------------------------------------------

interface LocalAppointment extends Appointment {
  manageCodeHash?: string;
}

function readLocal(): LocalAppointment[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as LocalAppointment[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(list: LocalAppointment[]): void {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
  } catch {
    // Sem localStorage, o demo vale só nesta sessão.
  }
}

/** Agenda do painel em modo demonstração/sem Supabase: só este aparelho. */
export function fetchLocalDemoAppointments(): Appointment[] {
  return readLocal().map(({ manageCodeHash: _hash, ...rest }) => rest);
}

/** Limpa dados pessoais locais (logout do painel). */
export function clearSensitiveLocalData(): void {
  try {
    window.localStorage.removeItem(LOCAL_KEY);
    window.localStorage.removeItem(LEGACY_DEPOSIT_KEY);
    window.localStorage.removeItem("novo-estilo.reminders.sent.v1");
    window.localStorage.removeItem("barbearia.bloqueios-demo.v1");
  } catch {
    // nada a limpar
  }
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function generateManageCode(): string {
  // 12 caracteres CSPRNG com rejection sampling (igual ao servidor).
  const chars: string[] = [];
  while (chars.length < 12) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < 248) chars.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
      if (chars.length === 12) break;
    }
  }
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8).join("")}`;
}

async function hashCode(code: string): Promise<string> {
  const normalized = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(normalized),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ---------------------------------------------------------------------------
// Disponibilidade pública (visitante): só busy_slots.
// ---------------------------------------------------------------------------

function localBusySlots(): BusySlot[] {
  return readLocal()
    .filter((a) => a.status === "Agendado" || a.status === "Concluído")
    .map((a) => ({
      date: a.date,
      time: a.time,
      barberName: a.barberName,
      durationMinutes: durationMinutes(a.service.duration),
    }));
}

export async function fetchBusySlots(): Promise<BusySlot[]> {
  assertBookingBackendAvailable();
  if (!isSupabaseConfigured) return localBusySlots();
  const { data, error } = await supabase
    .from("busy_slots")
    .select("appointment_date, appointment_time, barber_name, duration_minutes");
  if (error) {
    throw safeError(
      error,
      "Não consegui carregar os horários agora. Tente de novo em instantes.",
    );
  }
  return (data ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    return {
      date: String(r.appointment_date).slice(0, 10),
      time: normalizeTimeSlot(String(r.appointment_time).slice(0, 5)),
      barberName: String(r.barber_name),
      durationMinutes: Number(r.duration_minutes) || 40,
    };
  });
}

function toMinutes(time: string): number {
  const [h, m] = normalizeTimeSlot(time).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Conflito por DURAÇÃO (não só horário exato). "Qualquer Barbeiro
 * Disponível" só bloqueia quando todos os barbeiros estão ocupados
 * (o servidor atribui um barbeiro real livre ao gravar).
 */
export function isSlotOccupied(
  busy: BusySlot[],
  targetDate: string,
  targetTime: string,
  targetBarber: string,
  targetDurationMinutes = 40,
  exclude?: { date: string; time: string; barberName: string },
): boolean {
  const start = toMinutes(targetTime);
  const end = start + targetDurationMinutes;
  const overlapping = busy.filter((slot) => {
    if (slot.date !== targetDate) return false;
    if (
      exclude &&
      slot.date === exclude.date &&
      normalizeTimeSlot(slot.time) === normalizeTimeSlot(exclude.time) &&
      slot.barberName === exclude.barberName
    ) {
      return false;
    }
    const slotStart = toMinutes(slot.time);
    const slotEnd = slotStart + (slot.durationMinutes || 40);
    return start < slotEnd && slotStart < end;
  });
  if (targetBarber !== "Qualquer Barbeiro Disponível") {
    // Específico: ocupado se ele está ocupado ou há linha legada
    // "Qualquer" (barbeiro desconhecido) no mesmo intervalo.
    return overlapping.some(
      (slot) =>
        slot.barberName === targetBarber ||
        slot.barberName === "Qualquer Barbeiro Disponível",
    );
  }
  // "Qualquer": o servidor atribui um barbeiro real livre; só lota
  // quando todos estão ocupados no intervalo (legada "Qualquer" = 1).
  const busyBarbers = new Set(
    overlapping
      .map((slot) => slot.barberName)
      .filter((name) => name !== "Qualquer Barbeiro Disponível"),
  );
  const legacyAny = overlapping.filter(
    (slot) => slot.barberName === "Qualquer Barbeiro Disponível",
  ).length;
  return busyBarbers.size + legacyAny >= SHOP_CONFIG.barbers.length;
}

// ---------------------------------------------------------------------------
// Painel completo: somente com sessão real do Supabase Auth.
// ---------------------------------------------------------------------------

export async function fetchOwnerAppointments(): Promise<Appointment[]> {
  if (!isSupabaseConfigured) return fetchLocalDemoAppointments();
  if (!(await hasRealSession())) {
    // Login de demonstração: nunca baixa a base; só o aparelho/demo.
    return fetchLocalDemoAppointments();
  }
  const from = new Date();
  from.setDate(from.getDate() - 180);
  const fromISO = from.toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from("appointments")
    .select(OWNER_COLUMNS)
    .gte("appointment_date", fromISO)
    .order("appointment_date", { ascending: true })
    .order("appointment_time", { ascending: true })
    .limit(1000);
  if (error) {
    throw safeError(error, "Não consegui carregar a agenda do painel agora.");
  }
  return (data as AppointmentRow[]).map(mapRow);
}

/** @deprecated Use fetchBusySlots (visitante) ou fetchOwnerAppointments (painel). */
export const fetchAppointments = fetchOwnerAppointments;

// ---------------------------------------------------------------------------
// Criar agendamento (visitante): RPC validada no servidor.
// ---------------------------------------------------------------------------

export interface CreateAppointmentInput {
  clientName: string;
  clientPhone: string;
  service: ServiceItem;
  barberName: string;
  date: string;
  time: string;
  paymentMethod: string;
  depositChoice: "paid" | "pay_at_shop" | "none";
}

function validateClientInput(input: CreateAppointmentInput): void {
  const name = input.clientName.trim();
  if (name.length < 2 || name.length > 80) {
    throw new Error("Informe seu nome (2 a 80 caracteres).");
  }
  if (!isValidBrPhone(input.clientPhone)) {
    throw new Error("Informe um WhatsApp válido com DDD.");
  }
  const today = new Date();
  const todayISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const max = new Date(today);
  max.setDate(max.getDate() + SHOP_CONFIG.bookingRules.maxAdvanceDays);
  const maxISO = `${max.getFullYear()}-${String(max.getMonth() + 1).padStart(2, "0")}-${String(max.getDate()).padStart(2, "0")}`;
  if (input.date < todayISO || input.date > maxISO) {
    throw new Error(
      `Escolha uma data entre hoje e os próximos ${SHOP_CONFIG.bookingRules.maxAdvanceDays} dias.`,
    );
  }
}

export async function createAppointmentInDb(
  input: CreateAppointmentInput,
): Promise<Appointment> {
  assertBookingBackendAvailable();
  validateClientInput(input);
  const time = normalizeTimeSlot(input.time);
  if (!isOpenWeekday(weekdayOfISODate(input.date))) {
    throw new Error(closedDayMessage(input.date));
  }
  if (
    !isSlotWithinOpeningHours(input.date, time, durationMinutes(input.service.duration))
  ) {
    throw new Error(
      "Esse horário não cabe no funcionamento (o atendimento terminaria depois do fechamento). Escolha um horário mais cedo.",
    );
  }
  const phone = normalizePhoneDigits(input.clientPhone);

  if (!isSupabaseConfigured) {
    // Demo local: valida expediente/conflito no aparelho e gera código.
    const bloqueios = await listarBloqueiosPublicos();
    const disp = filtrarHorariosDaData(input.date, [time], bloqueios);
    if (disp.diaFechado || disp.horariosPermitidos.length === 0) {
      throw new Error("Este dia ou horário está bloqueado no expediente.");
    }
    const busy = localBusySlots();
    if (
      isSlotOccupied(busy, input.date, time, input.barberName, durationMinutes(input.service.duration))
    ) {
      throw new Error("Este horário já foi reservado. Escolha outro horário.");
    }
    const barberName =
      input.barberName === "Qualquer Barbeiro Disponível"
        ? (SHOP_CONFIG.barbers.find(
            (b) =>
              !isSlotOccupied(busy, input.date, time, b.name, durationMinutes(input.service.duration)),
          )?.name ?? input.barberName)
        : input.barberName;
    const code = generateManageCode();
    // Sinal opcional: só existe se o cliente escolheu pagar via PIX
    // depois de reservar. "pay_at_shop"/"none" = total cheio no local.
    const depositAmount =
      input.depositChoice === "paid" ? calcDeposit(input.service.price) : 0;
    const created: LocalAppointment = {
      id: crypto.randomUUID(),
      clientName: input.clientName.trim(),
      clientPhone: phone,
      service: input.service,
      barberName,
      date: input.date,
      time,
      paymentMethod: paymentMethodLabel(input.paymentMethod),
      status: "Agendado",
      depositAmount,
      depositPaid: false,
      depositStatus:
        input.depositChoice === "paid" && depositAmount > 0
          ? "pendente_conferencia"
          : "a_pagar_no_local",
      depositChoice: input.depositChoice,
      manageCodeHash: await hashCode(code),
    };
    writeLocal([...readLocal(), created]);
    const { manageCodeHash: _h, ...pub } = created;
    return { ...pub, manageCode: code };
  }

  const { data, error } = await supabase.rpc("criar_agendamento", {
    p_client_name: input.clientName.trim(),
    p_client_phone: phone,
    p_service_id: input.service.id,
    p_barber_name: input.barberName,
    p_date: input.date,
    p_time: time,
    p_payment_method: input.paymentMethod,
    p_deposit_choice: input.depositChoice,
  });
  if (error) {
    throw safeError(error, "Não foi possível reservar agora. Tente de novo.");
  }
  return mapRow(rpcClientRow(data, "Não foi possível reservar agora. Tente de novo."));
}

// ---------------------------------------------------------------------------
// Gestão pelo cliente: telefone completo + código do agendamento.
// ---------------------------------------------------------------------------

async function findLocalByPhoneAndCode(
  phone: string,
  code: string,
): Promise<LocalAppointment> {
  const digits = normalizePhoneDigits(phone);
  const hash = await hashCode(code);
  const found = readLocal().find(
    (a) =>
      normalizePhoneDigits(a.clientPhone) === digits &&
      a.manageCodeHash === hash &&
      a.status === "Agendado",
  );
  if (!found) {
    throw new Error(
      "Não encontrei agendamento com esse telefone e código. Confira os dados.",
    );
  }
  return found;
}

function assertManageDeadline(date: string, time: string): void {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  const at = new Date(y, m - 1, d, h, min);
  const deadlineMs = SHOP_CONFIG.bookingRules.cancelDeadlineHours * 60 * 60 * 1000;
  if (at.getTime() - Date.now() < deadlineMs) {
    throw new Error(
      `O prazo para remarcar/cancelar pelo site é até ${SHOP_CONFIG.bookingRules.cancelDeadlineHours}h antes do horário. Fale com a barbearia no WhatsApp.`,
    );
  }
}

export async function findClientAppointment(
  phone: string,
  code: string,
): Promise<Appointment> {
  assertBookingBackendAvailable();
  if (!isValidBrPhone(phone) || code.replace(/[^A-Za-z0-9]/g, "").length < 8) {
    throw new Error("Informe o telefone completo e o código do agendamento.");
  }
  if (!isSupabaseConfigured) {
    const found = await findLocalByPhoneAndCode(phone, code);
    const { manageCodeHash: _h, ...pub } = found;
    return pub;
  }
  const { data, error } = await supabase.rpc("buscar_agendamento_cliente", {
    p_client_phone: normalizePhoneDigits(phone),
    p_codigo: code,
  });
  if (error) {
    throw safeError(
      error,
      "Não encontrei agendamento com esse telefone e código. Confira os dados.",
    );
  }
  return mapRow(
    rpcClientRow(
      data,
      "Não encontrei agendamento com esse telefone e código. Confira os dados.",
    ),
  );
}

export async function rescheduleClientAppointment(
  phone: string,
  code: string,
  newDate: string,
  newTime: string,
): Promise<Appointment> {
  assertBookingBackendAvailable();
  const time = normalizeTimeSlot(newTime);
  if (!isSupabaseConfigured) {
    const target = await findLocalByPhoneAndCode(phone, code);
    assertManageDeadline(target.date, target.time);
    if (
      !isSlotWithinOpeningHours(newDate, time, durationMinutes(target.service.duration))
    ) {
      throw new Error(
        isOpenWeekday(weekdayOfISODate(newDate))
          ? "Esse horário não cabe no funcionamento (terminaria depois do fechamento). Escolha um horário mais cedo."
          : closedDayMessage(newDate),
      );
    }
    const bloqueios = await listarBloqueiosPublicos();
    const disp = filtrarHorariosDaData(newDate, [time], bloqueios);
    if (disp.diaFechado || disp.horariosPermitidos.length === 0) {
      throw new Error("Este dia ou horário está bloqueado no expediente.");
    }
    const busy = localBusySlots().filter(
      (s) =>
        !(
          s.date === target.date &&
          s.time === target.time &&
          s.barberName === target.barberName
        ),
    );
    if (
      isSlotOccupied(busy, newDate, time, target.barberName, durationMinutes(target.service.duration))
    ) {
      throw new Error("Este horário já foi reservado. Escolha outro horário.");
    }
    const updated = readLocal().map((a) =>
      a.id === target.id ? { ...a, date: newDate, time } : a,
    );
    writeLocal(updated);
    const result = updated.find((a) => a.id === target.id) as LocalAppointment;
    const { manageCodeHash: _h, ...pub } = result;
    return pub;
  }
  const { data, error } = await supabase.rpc("remarcar_agendamento_cliente", {
    p_client_phone: normalizePhoneDigits(phone),
    p_codigo: code,
    p_new_date: newDate,
    p_new_time: time,
  });
  if (error) throw safeError(error, "Não consegui remarcar agora. Tente de novo.");
  return mapRow(rpcClientRow(data, "Não consegui remarcar agora. Tente de novo."));
}

export async function cancelClientAppointment(
  phone: string,
  code: string,
): Promise<Appointment> {
  assertBookingBackendAvailable();
  if (!isSupabaseConfigured) {
    const target = await findLocalByPhoneAndCode(phone, code);
    assertManageDeadline(target.date, target.time);
    const updated = readLocal().map((a) =>
      a.id === target.id ? { ...a, status: "Cancelado" as const } : a,
    );
    writeLocal(updated);
    const result = updated.find((a) => a.id === target.id) as LocalAppointment;
    const { manageCodeHash: _h, ...pub } = result;
    return pub;
  }
  const { data, error } = await supabase.rpc("cancelar_agendamento_cliente", {
    p_client_phone: normalizePhoneDigits(phone),
    p_codigo: code,
  });
  if (error) throw safeError(error, "Não consegui cancelar agora. Tente de novo.");
  return mapRow(rpcClientRow(data, "Não consegui cancelar agora. Tente de novo."));
}

// ---------------------------------------------------------------------------
// Ações do dono. Com sessão real: RPCs do dono (RLS + auditoria).
// Sem sessão real (demonstração): apenas dados locais deste aparelho.
// ---------------------------------------------------------------------------

async function ownerRpc(
  fn: string,
  args: Record<string, unknown>,
  fallback: string,
): Promise<AppointmentRow | null> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw safeError(error, fallback);
  return (Array.isArray(data) ? data[0] : data) as AppointmentRow | null;
}

function updateLocal(id: string, patch: Partial<LocalAppointment>): void {
  writeLocal(readLocal().map((a) => (a.id === id ? { ...a, ...patch } : a)));
}

export async function updateAppointmentStatusInDb(
  id: string,
  status: AppointmentStatus,
): Promise<void> {
  if (isSupabaseConfigured && (await hasRealSession())) {
    await ownerRpc(
      "dono_atualizar_status",
      { p_id: id, p_status: status },
      "Não consegui atualizar o status agora.",
    );
    return;
  }
  updateLocal(id, { status });
}

/** Cancelamento do dono: soft-cancel com auditoria, nunca apaga a linha. */
export async function cancelAppointmentAsOwner(id: string): Promise<void> {
  if (isSupabaseConfigured && (await hasRealSession())) {
    await ownerRpc(
      "dono_cancelar_agendamento",
      { p_id: id, p_motivo: "Cancelado pelo painel do dono" },
      "Não consegui cancelar agora.",
    );
    return;
  }
  updateLocal(id, { status: "Cancelado" });
}

/** @deprecated Mantido por compatibilidade: agora é soft-cancel. */
export const deleteAppointmentInDb = cancelAppointmentAsOwner;

/** Dono confirma o sinal somente após conferir o comprovante. */
export async function confirmDepositAsOwner(id: string): Promise<void> {
  if (isSupabaseConfigured && (await hasRealSession())) {
    await ownerRpc(
      "dono_confirmar_sinal",
      { p_id: id },
      "Não consegui confirmar o sinal agora.",
    );
    return;
  }
  updateLocal(id, { depositPaid: true, depositStatus: "confirmado" });
}

/** Gera um novo código de gestão (ex.: agendamentos antigos sem código). */
export async function regenerateManageCodeAsOwner(id: string): Promise<string> {
  if (isSupabaseConfigured && (await hasRealSession())) {
    const row = await ownerRpc(
      "dono_gerar_codigo",
      { p_id: id },
      "Não consegui gerar o código agora.",
    );
    const code = row?.codigo_gestao;
    if (!code) throw new Error("Não consegui gerar o código agora.");
    return code;
  }
  const code = generateManageCode();
  updateLocal(id, { manageCodeHash: await hashCode(code) });
  return code;
}
