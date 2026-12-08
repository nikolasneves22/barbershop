import React, { useCallback, useEffect, useState } from "react";
import { CalendarOff, Clock, Plus, Trash2, CalendarDays } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import {
  DIAS_SEMANA_PT,
  listarBloqueiosExpediente,
  type BloqueioExpediente,
} from "../lib/expediente";

interface GestaoExpedienteAdminProps {
  onAtualizado?: () => void | Promise<void>;
}

type ModoBloqueioUI = "folga_dia" | "saida_antecipada" | "dia_semana";

function getHojeISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function normalizarHoraPostgres(hora: string): string {
  const limpa = hora.trim().slice(0, 5);
  return /^\d{2}:\d{2}$/.test(limpa) ? `${limpa}:00` : limpa;
}

export function GestaoExpedienteAdmin({ onAtualizado }: GestaoExpedienteAdminProps) {
  const [bloqueios, setBloqueios] = useState<BloqueioExpediente[]>([]);
  const [tipo, setTipo] = useState<ModoBloqueioUI>("folga_dia");
  const [dataBloqueio, setDataBloqueio] = useState<string>(getHojeISO());
  const [diaSemana, setDiaSemana] = useState<number>(0);
  const [horaCorte, setHoraCorte] = useState<string>("14:00");
  const [motivo, setMotivo] = useState<string>("");
  const [salvando, setSalvando] = useState<boolean>(false);
  const [carregando, setCarregando] = useState<boolean>(true);

  const carregar = useCallback(async () => {
    try {
      const lista = await listarBloqueiosExpediente();
      setBloqueios(lista);
    } catch (err) {
      console.error("Erro ao listar bloqueios de expediente:", err);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const notificarAtualizacao = async () => {
    await carregar();
    if (onAtualizado) {
      await onAtualizado();
    }
  };

  const handleAdicionar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (salvando) return;

    setSalvando(true);
    try {
      const motivoLimpo = motivo.trim();
      const dataFmt = dataBloqueio ? dataBloqueio.split("-").reverse().join("/") : "";
      const horaFmt = horaCorte.trim().slice(0, 5);
      const nomeDia =
        DIAS_SEMANA_PT.find((d) => d.valor === diaSemana)?.label || "Dia fixo";

      const rotuloBase =
        tipo === "folga_dia"
          ? `Folga no dia ${dataFmt}`
          : tipo === "saida_antecipada"
          ? `Saída antecipada em ${dataFmt} até ${horaFmt}`
          : `Fechado toda ${nomeDia}`;

      const rotuloFinal = motivoLimpo ? `${rotuloBase} — ${motivoLimpo}` : rotuloBase;

      const payload: Record<string, unknown> = {
        tipo,
        data_especifica: tipo === "dia_semana" ? null : dataBloqueio,
        dia_semana: tipo === "dia_semana" ? diaSemana : null,
        hora_limite: tipo === "saida_antecipada" ? normalizarHoraPostgres(horaCorte) : null,
        "rótulo": rotuloFinal,
      };

      const { error } = await supabase
        .from("bloqueios_expediente")
        .insert(payload);

      if (error) {
        throw new Error(error.message);
      }

      setMotivo("");
      await notificarAtualizacao();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao salvar bloqueio.";
      alert(msg);
    } finally {
      setSalvando(false);
    }
  };

  const handleRemover = async (id: string) => {
    try {
      const { error } = await supabase
        .from("bloqueios_expediente")
        .delete()
        .eq("id", id);

      if (error) {
        throw new Error(error.message);
      }

      await notificarAtualizacao();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao remover bloqueio.";
      alert(msg);
    }
  };

  const formatarDescricaoBloqueio = (item: BloqueioExpediente): string => {
    if (item.tipo === "folga_dia" || item.tipo === "dia_inteiro") {
      const dataFmt = item.data_especifica
        ? item.data_especifica.split("-").reverse().join("/")
        : "Data";
      return `Folga no dia ${dataFmt}`;
    }

    if (item.tipo === "saida_antecipada" || item.tipo === "ate_horario") {
      const dataFmt = item.data_especifica
        ? item.data_especifica.split("-").reverse().join("/")
        : "Data";
      return `Saída antecipada em ${dataFmt} até ${item.hora_limite || ""}`;
    }

    const nomeDia =
      DIAS_SEMANA_PT.find((d) => d.value === item.dia_semana)?.label || "Dia fixo";
    return `Fechado toda ${nomeDia}`;
  };

  return (
    <section className="p-5 rounded-2xl bg-[#161A22] border border-[#28303F] space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <CalendarOff className="w-5 h-5 text-[#E5A93C]" />
            Gerenciamento Rápido de Expediente
          </h3>
          <p className="text-xs text-[#9CA3AF] mt-0.5">
            Bloqueie folgas pontuais, saídas antecipadas ou dias fixos de fechamento.
          </p>
        </div>
      </div>

      <form
        onSubmit={handleAdicionar}
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <div>
          <label className="block text-xs text-[#9CA3AF] mb-1">Tipo de bloqueio</label>
          <select
            value={tipo}
            onChange={(e) => setTipo(e.target.value as ModoBloqueioUI)}
            className="w-full p-2.5 rounded-xl bg-[#0D0F12] border border-[#28303F] text-sm text-white outline-none focus:border-[#E5A93C]"
          >
            <option value="folga_dia">Folga no dia</option>
            <option value="saida_antecipada">Sair mais cedo</option>
            <option value="dia_semana">Dia fixo fechado</option>
          </select>
        </div>

        {tipo === "dia_semana" ? (
          <div>
            <label className="block text-xs text-[#9CA3AF] mb-1">Dia da semana</label>
            <select
              value={diaSemana}
              onChange={(e) => setDiaSemana(Number(e.target.value))}
              className="w-full p-2.5 rounded-xl bg-[#0D0F12] border border-[#28303F] text-sm text-white outline-none focus:border-[#E5A93C]"
            >
              {DIAS_SEMANA_PT.map((d) => (
                <option key={d.valor} value={d.valor}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div>
            <label className="block text-xs text-[#9CA3AF] mb-1">Data</label>
            <input
              type="date"
              value={dataBloqueio}
              onChange={(e) => setDataBloqueio(e.target.value)}
              required
              className="w-full p-2.5 rounded-xl bg-[#0D0F12] border border-[#28303F] text-sm text-white outline-none focus:border-[#E5A93C]"
            />
          </div>
        )}

        {tipo === "saida_antecipada" ? (
          <div>
            <label className="block text-xs text-[#9CA3AF] mb-1">Fechar a partir de</label>
            <input
              type="time"
              value={horaCorte}
              onChange={(e) => setHoraCorte(e.target.value)}
              required
              className="w-full p-2.5 rounded-xl bg-[#0D0F12] border border-[#28303F] text-sm text-white outline-none focus:border-[#E5A93C]"
            />
          </div>
        ) : (
          <div>
            <label className="block text-xs text-[#9CA3AF] mb-1">Motivo (opcional)</label>
            <input
              type="text"
              placeholder="Ex: Compromisso pessoal"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-[#0D0F12] border border-[#28303F] text-sm text-white placeholder-[#6B7280] outline-none focus:border-[#E5A93C]"
            />
          </div>
        )}

        <div className="flex items-end">
          <button
            type="submit"
            disabled={salvando}
            className="w-full py-2.5 px-4 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] disabled:opacity-50 text-[#0D0F12] font-bold text-sm flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-4 h-4" />
            {salvando ? "Salvando..." : "Bloquear"}
          </button>
        </div>
      </form>

      {tipo === "saida_antecipada" && (
        <div>
          <label className="block text-xs text-[#9CA3AF] mb-1">Motivo (opcional)</label>
          <input
            type="text"
            placeholder="Ex: Saída antecipada"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            className="w-full p-2.5 rounded-xl bg-[#0D0F12] border border-[#28303F] text-sm text-white placeholder-[#6B7280] outline-none focus:border-[#E5A93C]"
          />
        </div>
      )}

      {/* Lista de Bloqueios Ativos */}
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
          Bloqueios Ativos ({bloqueios.length})
        </p>

        {carregando ? (
          <p className="text-xs text-[#9CA3AF] py-3">Carregando bloqueios...</p>
        ) : bloqueios.length === 0 ? (
          <p className="text-xs text-[#9CA3AF] py-3">
            Nenhum bloqueio de expediente cadastrado.
          </p>
        ) : (
          <div className="divide-y divide-[#28303F] rounded-xl bg-[#0D0F12] border border-[#28303F]">
            {bloqueios.map((item, idx) => {
              const itemId = String(item.id ?? idx);

              return (
                <div
                  key={itemId}
                  className="p-3 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="flex items-center gap-2.5">
                    {item.tipo === "saida_antecipada" || item.tipo === "ate_horario" ? (
                      <Clock className="w-4 h-4 text-[#E5A93C] shrink-0" />
                    ) : (
                      <CalendarDays className="w-4 h-4 text-[#E5A93C] shrink-0" />
                    )}
                    <div>
                      <p className="font-medium text-white">
                        {formatarDescricaoBloqueio(item)}
                      </p>
                      {item.rotulo && (
                        <p className="text-xs text-[#9CA3AF]">{item.rotulo}</p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemover(itemId)}
                    title="Remover bloqueio"
                    className="p-1.5 rounded-lg bg-[#161A22] hover:bg-[#3B151A] text-[#9CA3AF] hover:text-[#F87171] border border-[#28303F] transition cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export default GestaoExpedienteAdmin;