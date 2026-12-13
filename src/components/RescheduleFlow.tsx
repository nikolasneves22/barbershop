/**
 * Remarcar ou cancelar — exige telefone COMPLETO + código do agendamento
 * (mostrado ao cliente na reserva; no banco fica só o hash). Validação,
 * prazo e limites acontecem no servidor (RPC); aqui há também um limite
 * de tentativas no aparelho. Disponibilidade vem de busy_slots.
 */
import { useMemo, useState } from "react";
import {
  SHOP_CONFIG,
  addMinutesToTime,
  durationMinutes,
  generateSlotsForDate,
  nextOpenDateISO,
  normalizeTimeSlot,
  formatBRL,
} from "../config/shopConfig";
import {
  BOOKING_UNAVAILABLE_MESSAGE,
  isBookingBlockedInProduction,
} from "../lib/supabaseClient";
import {
  cancelClientAppointment,
  findClientAppointment,
  isSlotOccupied,
  rescheduleClientAppointment,
} from "../services/appointmentsService";
import type { Appointment, BusySlot } from "../services/appointmentsService";
import { filtrarHorariosDaData } from "../lib/expediente";
import type { BloqueioExpediente } from "../lib/expediente";

const MAX_ATTEMPTS = 5;
const ATTEMPTS_KEY = "barbearia.manage-attempts";

function getLocalDateISO(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function readAttempts(): { count: number; blockedUntil: number } {
  try {
    const raw = sessionStorage.getItem(ATTEMPTS_KEY);
    return raw ? JSON.parse(raw) : { count: 0, blockedUntil: 0 };
  } catch {
    return { count: 0, blockedUntil: 0 };
  }
}

function registerFailure(): number {
  const cur = readAttempts();
  const count = cur.count + 1;
  const blockedUntil = count >= MAX_ATTEMPTS ? Date.now() + 10 * 60 * 1000 : 0;
  try {
    sessionStorage.setItem(
      ATTEMPTS_KEY,
      JSON.stringify({ count: blockedUntil ? 0 : count, blockedUntil }),
    );
  } catch {
    // sem sessionStorage, vale o limite do servidor
  }
  return blockedUntil;
}

function clearAttempts(): void {
  try {
    sessionStorage.removeItem(ATTEMPTS_KEY);
  } catch {
    // nada
  }
}

interface Props {
  busySlots: BusySlot[];
  bloqueios: BloqueioExpediente[];
  onChanged: () => void;
  /** Ocupação/expediente ainda carregando ou com erro: não ofertar horário. */
  availabilityStatus?: "loading" | "ready" | "error";
  onRetryAvailability?: () => void;
}

export function RescheduleFlow({ busySlots, bloqueios, onChanged, availabilityStatus = "ready", onRetryAvailability }: Props) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [found, setFound] = useState<Appointment | null>(null);
  const [newDate, setNewDate] = useState<string>(getLocalDateISO(0));
  const [newTime, setNewTime] = useState<string>("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ kind: "remarcado" | "cancelado"; appt: Appointment } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const disponibilidade = useMemo(
    () =>
      filtrarHorariosDaData(
        newDate,
        generateSlotsForDate(newDate, found ? durationMinutes(found.service.duration) : 0),
        bloqueios,
      ),
    [newDate, bloqueios, found],
  );

  const slots = useMemo(() => {
    if (!found) return [];
    return disponibilidade.horariosPermitidos.map((slot) => {
      const normalized = normalizeTimeSlot(slot);
      const occupied = isSlotOccupied(
        busySlots,
        newDate,
        normalized,
        found.barberName,
        durationMinutes(found.service.duration),
        { date: found.date, time: found.time, barberName: found.barberName },
      );
      return { time: normalized, free: !occupied };
    });
  }, [found, newDate, disponibilidade, busySlots]);

  function attemptsBlocked(): boolean {
    const { blockedUntil } = readAttempts();
    if (blockedUntil > Date.now()) {
      setError("Muitas tentativas. Aguarde alguns minutos ou fale com a barbearia no WhatsApp.");
      return true;
    }
    return false;
  }

  async function search() {
    setError("");
    setDone(null);
    setFound(null);
    setConfirmingCancel(false);
    if (attemptsBlocked()) return;
    if (phone.replace(/\D/g, "").length < 10 || code.replace(/[^A-Za-z0-9]/g, "").length < 8) {
      setError("Informe o telefone completo (com DDD) e o código do agendamento.");
      return;
    }
    setBusy(true);
    try {
      const appt = await findClientAppointment(phone, code);
      clearAttempts();
      setFound(appt);
      setNewDate(nextOpenDateISO(appt.date >= getLocalDateISO(0) ? appt.date : getLocalDateISO(0)));
      setNewTime("");
    } catch (e) {
      registerFailure();
      setError(e instanceof Error ? e.message : "Não consegui buscar seu agendamento.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmReschedule() {
    if (!found || !newTime || attemptsBlocked()) return;
    setError("");
    setBusy(true);
    try {
      const result = await rescheduleClientAppointment(phone, code, newDate, newTime);
      clearAttempts();
      setDone({ kind: "remarcado", appt: result });
      onChanged();
    } catch (e) {
      registerFailure();
      setError(e instanceof Error ? e.message : "Não consegui remarcar.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmCancel() {
    if (!found || attemptsBlocked()) return;
    setError("");
    setBusy(true);
    try {
      const result = await cancelClientAppointment(phone, code);
      clearAttempts();
      setDone({ kind: "cancelado", appt: result });
      onChanged();
    } catch (e) {
      registerFailure();
      setError(e instanceof Error ? e.message : "Não consegui cancelar.");
    } finally {
      setBusy(false);
      setConfirmingCancel(false);
    }
  }

  if (done) {
    const a = done.appt;
    return (
      <div className="p-6 rounded-2xl bg-[#161A22] border border-[#10B981]/40 text-center space-y-4" role="status">
        <h2 className="text-2xl font-bold text-white">
          {done.kind === "remarcado" ? "Remarcado!" : "Agendamento cancelado"}
        </h2>
        <p className="text-sm text-[#9CA3AF]">
          {a.service.name} com <strong className="text-white">{a.barberName}</strong> —{" "}
          {a.date.split("-").reverse().join("/")} às {a.time} ({formatBRL(a.service.price)})
        </p>
        {done.kind === "cancelado" && (
          <p className="text-sm text-[#9CA3AF]">
            Se você pagou sinal e cancelou dentro do prazo ({SHOP_CONFIG.bookingRules.cancelDeadlineHours}h
            antes), a barbearia devolve o valor ou abate numa nova data. Fale no WhatsApp{" "}
            {SHOP_CONFIG.contact.phoneDisplay}.
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            setDone(null);
            setFound(null);
            setPhone("");
            setCode("");
          }}
          className="py-3 px-5 rounded-xl bg-[#E5A93C] text-[#0D0F12] font-bold cursor-pointer"
        >
          Voltar
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-white">Remarcar ou cancelar</h2>
        <p className="text-sm text-[#9CA3AF] mt-1">
          Informe o telefone completo usado no agendamento e o código que você recebeu ao
          reservar. Remarcação/cancelamento sem custo até{" "}
          {SHOP_CONFIG.bookingRules.cancelDeadlineHours}h antes do horário.
        </p>
      </div>

      {isBookingBlockedInProduction && (
        <p className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]" role="alert">
          {BOOKING_UNAVAILABLE_MESSAGE}
        </p>
      )}
      {error && (
        <p className="p-3 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]" role="alert">
          {error}
        </p>
      )}

      <div className="space-y-3">
        <div>
          <label htmlFor="manage-phone" className="text-xs font-semibold text-[#9CA3AF]">
            Seu WhatsApp completo (com DDD)
          </label>
          <input
            id="manage-phone"
            type="tel"
            autoComplete="tel"
            maxLength={20}
            placeholder="Ex.: 38 99999-8888"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full min-w-0 min-h-12 mt-1 p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-base text-white placeholder-[#9CA3AF] focus:border-[#E5A93C] outline-none"
          />
        </div>
        <div>
          <label htmlFor="manage-code" className="text-xs font-semibold text-[#9CA3AF]">
            Código do agendamento
          </label>
          <input
            id="manage-code"
            type="text"
            autoComplete="off"
            maxLength={14}
            placeholder="Ex.: AB12-CD34-EF56"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            className="w-full min-w-0 min-h-12 mt-1 p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-base text-white placeholder-[#9CA3AF] focus:border-[#E5A93C] outline-none font-mono uppercase"
          />
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void search()}
          className="w-full min-h-12 py-3.5 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] disabled:opacity-50 text-[#0D0F12] font-bold cursor-pointer"
        >
          {busy ? "Buscando..." : "Buscar meu agendamento"}
        </button>
        <p className="text-xs text-[#9CA3AF]">
          Perdeu o código? Fale com a barbearia no WhatsApp {SHOP_CONFIG.contact.phoneDisplay} —
          por segurança, não remarcamos só com nome/telefone.
        </p>
      </div>

      {found && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-[#1F2430] border border-[#28303F] text-sm space-y-1">
            <p className="text-white font-semibold">
              {found.date.split("-").reverse().join("/")} às {found.time} — {found.service.name}
            </p>
            <p className="text-[#9CA3AF]">
              Com {found.barberName} • {formatBRL(found.service.price)} • duração{" "}
              {found.service.duration} (termina às{" "}
              {addMinutesToTime(found.time, durationMinutes(found.service.duration))})
            </p>
          </div>

          <div className="space-y-3">
            <h3 className="font-semibold text-white">Nova data e hora</h3>
            <div>
              <label htmlFor="reschedule-date" className="text-xs font-semibold text-[#9CA3AF]">
                Nova data
              </label>
              <input
                id="reschedule-date"
                type="date"
                value={newDate}
                min={getLocalDateISO(0)}
                max={getLocalDateISO(SHOP_CONFIG.bookingRules.maxAdvanceDays)}
                onChange={(e) => {
                  setNewDate(e.target.value);
                  setNewTime("");
                }}
                className="w-full min-w-0 min-h-12 mt-1 p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-base text-white focus:border-[#E5A93C] outline-none"
              />
            </div>
            {availabilityStatus === "loading" ? (
              <p className="p-4 rounded-xl bg-[#161A22] border border-[#28303F] text-sm text-[#9CA3AF]" role="status" aria-live="polite">
                Carregando horários ocupados…
              </p>
            ) : availabilityStatus === "error" ? (
              <div className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5] space-y-3" role="alert">
                <p>Não consegui carregar os horários ocupados. Não remarque sem essa conferência.</p>
                {onRetryAvailability && (
                  <button type="button" onClick={onRetryAvailability} className="min-h-11 px-4 rounded-lg bg-[#E5A93C] text-[#0D0F12] font-bold cursor-pointer">
                    Tentar de novo
                  </button>
                )}
              </div>
            ) : disponibilidade.diaFechado ? (
              <div className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]">
                <p className="font-semibold text-white">Sem atendimento nesta data</p>
                {disponibilidade.motivoFechamento && (
                  <p className="text-xs mt-1">{disponibilidade.motivoFechamento}</p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2" role="group" aria-label="Horários disponíveis">
                {slots.map((slot) => {
                  const isSelected = newTime === slot.time;
                  return (
                    <button
                      type="button"
                      key={slot.time}
                      disabled={!slot.free}
                      aria-pressed={isSelected}
                      aria-label={slot.free ? `Remarcar para ${slot.time}, termina às ${addMinutesToTime(slot.time, durationMinutes(found.service.duration))}` : `${slot.time} ocupado`}
                      onClick={() => setNewTime(slot.time)}
                      className={`min-h-11 py-2.5 px-2 rounded-lg font-mono text-sm font-semibold border transition ${
                        !slot.free
                          ? "bg-[#12151B] text-[#525A6B] border-[#222834] line-through cursor-not-allowed opacity-60"
                          : isSelected
                            ? "bg-[#E5A93C] text-[#0D0F12] border-[#E5A93C] cursor-pointer"
                            : "bg-[#161A22] text-white border-[#28303F] hover:border-[#E5A93C]/50 cursor-pointer"
                      }`}
                    >
                      {slot.time}
                    </button>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              disabled={!newTime || busy || availabilityStatus !== "ready"}
              onClick={() => void confirmReschedule()}
              className="w-full min-h-12 py-3.5 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] disabled:opacity-50 text-[#0D0F12] font-bold cursor-pointer"
            >
              Confirmar remarcação
            </button>
          </div>

          <div className="border-t border-[#28303F] pt-4 space-y-2">
            {!confirmingCancel ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmingCancel(true)}
                className="w-full min-h-12 py-3 rounded-xl bg-[#1F2430] border border-[#EF4444]/40 text-[#FCA5A5] font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancelar este agendamento
              </button>
            ) : (
              <div className="space-y-2" role="alertdialog" aria-label="Confirmar cancelamento">
                <p className="text-sm text-white">
                  Tem certeza? O horário será liberado. Regra do sinal: sem custo até{" "}
                  {SHOP_CONFIG.bookingRules.cancelDeadlineHours}h antes.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void confirmCancel()}
                    className="min-h-12 py-3 rounded-xl bg-[#EF4444] text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    Sim, cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmingCancel(false)}
                    className="min-h-12 py-3 rounded-xl bg-[#1F2430] border border-[#28303F] text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Voltar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <p className="text-xs text-[#9CA3AF]">
        {SHOP_CONFIG.shopName} • {SHOP_CONFIG.address.street}, {SHOP_CONFIG.address.neighborhood} —{" "}
        {SHOP_CONFIG.address.city}/{SHOP_CONFIG.address.state}
      </p>
    </div>
  );
}
