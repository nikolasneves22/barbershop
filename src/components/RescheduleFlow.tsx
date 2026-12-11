/**
 * Remarcar em 1 toque — Barbearia Novo Estilo.
 *
 * O cliente informa nome + WhatsApp, vê os agendamentos futuros dele,
 * escolhe um e escolhe nova data/hora livre (mesmo barbeiro, respeitando
 * horários ocupados e bloqueios de expediente). A remarcação é um UPDATE
 * por id no mesmo registro (data/hora) — não cancela nem cria um novo
 * agendamento. Funciona no Supabase e no fallback local.
 */

import { useMemo, useState } from "react";
import {
  SHOP_CONFIG,
  generateTimeSlots,
  normalizeTimeSlot,
  formatBRL,
} from "../config/shopConfig";
import {
  findClientAppointments,
  isSlotOccupied,
  updateAppointmentDateTimeInDb,
} from "../services/appointmentsService";
import type { Appointment } from "../services/appointmentsService";
import { filtrarHorariosDaData } from "../lib/expediente";
import type { BloqueioExpediente } from "../lib/expediente";

const AVAILABLE_TIMES: string[] = generateTimeSlots("07:00", "19:40", 40) ?? [];

function getLocalDateISO(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

interface RescheduleFlowProps {
  appointments: Appointment[];
  bloqueios: BloqueioExpediente[];
  onRescheduled: () => void;
}

export function RescheduleFlow({ appointments, bloqueios, onRescheduled }: RescheduleFlowProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [found, setFound] = useState<Appointment[]>([]);
  const [searched, setSearched] = useState(false);
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [newDate, setNewDate] = useState<string>(getLocalDateISO(0));
  const [newTime, setNewTime] = useState<string>("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<Appointment | null>(null);
  const [busy, setBusy] = useState(false);

  const disponibilidade = useMemo(
    () => filtrarHorariosDaData(newDate, AVAILABLE_TIMES, bloqueios),
    [newDate, bloqueios],
  );

  const slots = useMemo(() => {
    if (!selected) return [];
    return disponibilidade.horariosPermitidos.map((slot) => {
      const normalized = normalizeTimeSlot(slot);
      const occupied = isSlotOccupied(
        appointments,
        newDate,
        normalized,
        selected.barberName,
        selected.id,
      );
      return { time: normalized, free: !occupied };
    });
  }, [selected, newDate, disponibilidade, appointments]);

  async function search() {
    setError("");
    setDone(null);
    setSelected(null);
    if (name.trim().length < 2 || phone.replace(/\D/g, "").length < 10) {
      setError("Informe seu nome e o WhatsApp usado no agendamento.");
      return;
    }
    setBusy(true);
    try {
      const list = await findClientAppointments(name, phone);
      setFound(list);
      setSearched(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui buscar seus agendamentos.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!selected || !newTime) return;
    setError("");
    setBusy(true);
    try {
      const result = await updateAppointmentDateTimeInDb(selected.id, newDate, newTime);
      setDone(result);
      onRescheduled();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui remarcar.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="p-6 rounded-2xl bg-[#161A22] border border-[#10B981]/40 text-center space-y-4">
        <h2 className="text-2xl font-bold text-white">Remarcado!</h2>
        <p className="text-sm text-[#9CA3AF]">
          {done.service.name} com <strong className="text-white">{done.barberName}</strong>
        </p>
        <p className="text-sm text-[#9CA3AF]">
          Nova data:{" "}
          <strong className="text-white">
            {done.date.split("-").reverse().join("/")} às {done.time}
          </strong>
        </p>
        <p className="text-sm text-[#9CA3AF]">
          Cliente: <strong className="text-white">{done.clientName}</strong> ({done.clientPhone}) —{" "}
          {formatBRL(done.service.price)}
        </p>
        <button
          type="button"
          onClick={() => {
            setDone(null);
            setSelected(null);
            setFound([]);
            setSearched(false);
            setName("");
            setPhone("");
          }}
          className="py-3 px-5 rounded-xl bg-[#E5A93C] text-[#0D0F12] font-bold cursor-pointer"
        >
          Remarcar outro horário
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-white">Remarcar horário</h2>
        <p className="text-sm text-[#9CA3AF] mt-1">
          Informe seu nome e WhatsApp, escolha o agendamento e a nova data/hora — sem cancelar e
          agendar de novo.
        </p>
      </div>

      {error && (
        <p className="p-3 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]">
          {error}
        </p>
      )}

      <div className="space-y-3">
        <input
          type="text"
          placeholder="Seu nome *"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-white placeholder-[#9CA3AF] focus:border-[#E5A93C] outline-none"
        />
        <input
          type="tel"
          placeholder="Seu WhatsApp *"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="w-full p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-white placeholder-[#9CA3AF] focus:border-[#E5A93C] outline-none"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void search()}
          className="w-full py-3.5 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] disabled:opacity-50 text-[#0D0F12] font-bold cursor-pointer"
        >
          {busy ? "Buscando..." : "Buscar meus agendamentos"}
        </button>
      </div>

      {searched && found.length === 0 && (
        <p className="text-sm text-[#9CA3AF]">
          Não encontrei agendamentos futuros com esse nome e telefone.
        </p>
      )}

      {found.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-semibold text-white">Seus agendamentos futuros</h3>
          {found.map((a) => (
            <button
              type="button"
              key={a.id}
              onClick={() => {
                setSelected(a);
                setNewDate(a.date);
                setNewTime("");
                setError("");
              }}
              className={`w-full p-3.5 rounded-xl border text-left transition cursor-pointer ${
                selected?.id === a.id
                  ? "bg-[#1F2430] border-[#E5A93C]"
                  : "bg-[#161A22] border-[#28303F] hover:border-[#E5A93C]/50"
              }`}
            >
              <strong className="text-white">
                {a.date.split("-").reverse().join("/")} às {a.time}
              </strong>{" "}
              <span className="text-[#9CA3AF]">
                — {a.service.name} com {a.barberName} ({formatBRL(a.service.price)})
              </span>
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="space-y-3">
          <h3 className="font-semibold text-white">
            Nova data e hora — {selected.service.name} com {selected.barberName}
          </h3>
          <input
            type="date"
            value={newDate}
            min={getLocalDateISO(0)}
            onChange={(e) => {
              setNewDate(e.target.value);
              setNewTime("");
            }}
            className="w-full p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-white focus:border-[#E5A93C] outline-none"
          />
          {disponibilidade.diaFechado ? (
            <div className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]">
              <p className="font-semibold text-white">Sem atendimento nesta data</p>
              {disponibilidade.motivoFechamento && (
                <p className="text-xs mt-1">{disponibilidade.motivoFechamento}</p>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
              {slots.map((slot) => {
                const isSelected = newTime === slot.time;
                return (
                  <button
                    type="button"
                    key={slot.time}
                    disabled={!slot.free}
                    onClick={() => setNewTime(slot.time)}
                    className={`py-2.5 px-2 rounded-lg font-mono text-xs sm:text-sm font-semibold border transition ${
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
            disabled={!newTime || busy}
            onClick={() => void confirm()}
            className="w-full py-3.5 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] disabled:opacity-50 text-[#0D0F12] font-bold cursor-pointer"
          >
            Confirmar remarcação
          </button>
          <p className="text-xs text-[#9CA3AF]">
            Duração: {selected.service.duration} — o horário atual (
            {selected.date.split("-").reverse().join("/")} às {selected.time}) fica livre.
          </p>
        </div>
      )}

      <p className="text-xs text-[#9CA3AF]">
        {SHOP_CONFIG.shopName} • {SHOP_CONFIG.address.street}, {SHOP_CONFIG.address.neighborhood} —{" "}
        {SHOP_CONFIG.address.city}/{SHOP_CONFIG.address.state}
      </p>
    </div>
  );
}
