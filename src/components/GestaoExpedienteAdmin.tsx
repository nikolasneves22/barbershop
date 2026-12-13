import React, { useCallback, useEffect, useState } from "react";
import { CalendarOff, Clock, Plus, Trash2, CalendarDays } from "lucide-react";
import {
  DIAS_SEMANA_PT,
  listarBloqueiosExpediente,
  bloquearDiaInteiro,
  bloquearAposHorario,
  alternarDiaSemanaFixo,
  removerBloqueioExpediente,
  type BloqueioExpediente,
} from "../lib/expediente";
import { SHOP_CONFIG, scheduleLabel } from "../config/shopConfig";

interface GestaoExpedienteAdminProps {
  onAtualizado?: () => void | Promise<void>;
  /** "login" = sessão real (banco); "test" = demonstração (só este aparelho). */
  authMode?: "login" | "test";
}

type ModoBloqueioUI = "dia_inteiro" | "ate_horario" | "dia_semana";

function getHojeISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Celular: fonte 16px evita zoom automático do iOS ao focar; altura
// mínima de 48px e min-w-0 evitam alvo pequeno e estouro da grade
// (input date/time tem largura mínima própria e empurrava o layout).
const inputClass =
  "w-full min-w-0 min-h-12 p-3 rounded-xl bg-[#0D0F12] border border-[#28303F] text-base text-white outline-none focus:border-[#E5A93C]";
const labelClass = "block text-xs font-semibold text-[#9CA3AF] mb-1";

export function GestaoExpedienteAdmin({ onAtualizado, authMode }: GestaoExpedienteAdminProps) {
  const [bloqueios, setBloqueios] = useState<BloqueioExpediente[]>([]);
  const [tipo, setTipo] = useState<ModoBloqueioUI>("dia_inteiro");
  const [dataBloqueio, setDataBloqueio] = useState<string>(getHojeISO());
  const [diaSemana, setDiaSemana] = useState<number>(0);
  const [horaCorte, setHoraCorte] = useState<string>("14:00");
  const [motivo, setMotivo] = useState<string>("");
  const [salvando, setSalvando] = useState<boolean>(false);
  const [removendoId, setRemovendoId] = useState<string>("");
  const [carregando, setCarregando] = useState<boolean>(true);
  const [erro, setErro] = useState<string>("");
  const [aviso, setAviso] = useState<string>("");

  const carregar = useCallback(async () => {
    try {
      const lista = await listarBloqueiosExpediente();
      setBloqueios(lista);
    } catch {
      setErro("Não consegui carregar os bloqueios agora. Toque em atualizar a agenda ou tente de novo.");
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar();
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
    setErro("");
    setAviso("");

    if (tipo !== "dia_semana") {
      if (!dataBloqueio) {
        setErro("Escolha a data do bloqueio.");
        return;
      }
      if (dataBloqueio < getHojeISO()) {
        setErro("Essa data já passou. Escolha hoje ou uma data futura.");
        return;
      }
    }
    if (tipo === "ate_horario" && !horaCorte) {
      setErro("Escolha o último horário de início desse dia.");
      return;
    }
    if (tipo === "dia_semana") {
      const nomeDia = DIAS_SEMANA_PT.find((d) => d.valor === diaSemana)?.nome ?? "Esse dia";
      // Mesmo dia já fechado na tela (ex.: domingo) pode ser bloqueado
      // aqui para o servidor também recusar reserva direta nesse dia.
      if (bloqueios.some((b) => b.tipo === "dia_semana" && b.dia_semana === diaSemana)) {
        setAviso(`${nomeDia} já está bloqueado como dia fixo. Veja na lista abaixo.`);
        return;
      }
    }

    setSalvando(true);
    try {
      if (tipo === "dia_inteiro") {
        await bloquearDiaInteiro(dataBloqueio, motivo);
        setAviso(
          `Folga bloqueada em ${dataBloqueio.split("-").reverse().join("/")}. Esse dia não aceita mais agendamentos.`,
        );
      } else if (tipo === "ate_horario") {
        await bloquearAposHorario(dataBloqueio, horaCorte, motivo);
        setAviso(
          `Bloqueado: em ${dataBloqueio.split("-").reverse().join("/")} o último início é às ${horaCorte}.`,
        );
      } else {
        await alternarDiaSemanaFixo(diaSemana, true, bloqueios, motivo);
        const nomeDia = DIAS_SEMANA_PT.find((d) => d.valor === diaSemana)?.nome ?? "Dia";
        setAviso(`${nomeDia} bloqueado toda semana.`);
      }
      setMotivo("");
      await notificarAtualizacao();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao salvar bloqueio. Tente de novo.");
    } finally {
      setSalvando(false);
    }
  };

  const handleRemover = async (id: string, descricao: string) => {
    if (removendoId) return;
    setErro("");
    setAviso("");
    setRemovendoId(id);
    try {
      await removerBloqueioExpediente(id);
      setAviso(`Bloqueio removido: ${descricao}. Os horários voltam a ficar disponíveis.`);
      await notificarAtualizacao();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao remover bloqueio. Tente de novo.");
    } finally {
      setRemovendoId("");
    }
  };

  const formatarDescricaoBloqueio = (item: BloqueioExpediente): string => {
    if (item.tipo === "dia_inteiro") {
      const dataFmt = item.data_especifica
        ? item.data_especifica.split("-").reverse().join("/")
        : "Data";
      return `Folga no dia ${dataFmt}`;
    }
    if (item.tipo === "ate_horario") {
      const dataFmt = item.data_especifica
        ? item.data_especifica.split("-").reverse().join("/")
        : "Data";
      return `Último início às ${item.hora_limite || ""} em ${dataFmt}`;
    }
    const nomeDia =
      DIAS_SEMANA_PT.find((d) => d.valor === item.dia_semana)?.nome || "Dia fixo";
    return `Fechado toda ${nomeDia}`;
  };

  return (
    <section
      data-testid="gestao-expediente"
      className="p-4 sm:p-5 rounded-2xl bg-[#161A22] border border-[#28303F] space-y-5"
    >
      <div>
        <h3 className="text-lg font-bold text-white flex items-center gap-2">
          <CalendarOff className="w-5 h-5 text-[#E5A93C] shrink-0" aria-hidden="true" />
          Bloquear agenda / expediente
        </h3>
        <p className="text-xs text-[#9CA3AF] mt-1">
          Funcionamento: {scheduleLabel()}. Bloqueie aqui folgas pontuais, dias de sair mais
          cedo ou um dia fixo de fechamento — o cliente deixa de ver esses horários na hora.
        </p>
      </div>

      {authMode === "test" && (
        <p className="p-3 rounded-xl bg-[#20200E] border border-[#E5A93C]/40 text-xs text-[#FCD34D]" role="status">
          Modo demonstração: bloqueios criados aqui ficam só neste aparelho e não alteram o
          expediente real. Entre com o e-mail do dono (Supabase) para gerenciar o expediente
          de verdade.
        </p>
      )}
      {erro && (
        <p className="p-3 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]" role="alert">
          {erro}
        </p>
      )}
      {aviso && (
        <p className="p-3 rounded-xl bg-[#064E3B]/40 border border-[#10B981]/40 text-sm text-[#A7F3D0]" role="status">
          {aviso}
        </p>
      )}

      <form
        data-testid="bloqueio-form"
        onSubmit={handleAdicionar}
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <div className="min-w-0">
          <label htmlFor="bloqueio-tipo" className={labelClass}>Tipo de bloqueio</label>
          <select
            id="bloqueio-tipo"
            data-testid="bloqueio-tipo"
            value={tipo}
            onChange={(e) => setTipo(e.target.value as ModoBloqueioUI)}
            className={inputClass}
          >
            <option value="dia_inteiro">Folga no dia (dia inteiro)</option>
            <option value="ate_horario">Sair mais cedo (último início)</option>
            <option value="dia_semana">Dia fixo fechado (toda semana)</option>
          </select>
        </div>

        {tipo === "dia_semana" ? (
          <div className="min-w-0">
            <label htmlFor="bloqueio-dia-semana" className={labelClass}>Dia da semana</label>
            <select
              id="bloqueio-dia-semana"
              data-testid="bloqueio-dia-semana"
              value={diaSemana}
              onChange={(e) => setDiaSemana(Number(e.target.value))}
              className={inputClass}
            >
              {DIAS_SEMANA_PT.map((d) => (
                <option key={d.valor} value={d.valor}>
                  {d.nome}
                  {SHOP_CONFIG.schedule.openWeekdays.includes(d.valor) ? "" : " (fechado na tela)"}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="min-w-0">
            <label htmlFor="bloqueio-data" className={labelClass}>Data</label>
            <input
              id="bloqueio-data"
              data-testid="bloqueio-data"
              type="date"
              value={dataBloqueio}
              min={getHojeISO()}
              onChange={(e) => setDataBloqueio(e.target.value)}
              required
              className={inputClass}
            />
          </div>
        )}

        {tipo === "ate_horario" && (
          <div className="min-w-0">
            <label htmlFor="bloqueio-hora" className={labelClass}>
              Último horário de início
            </label>
            <input
              id="bloqueio-hora"
              data-testid="bloqueio-hora"
              type="time"
              value={horaCorte}
              onChange={(e) => setHoraCorte(e.target.value)}
              required
              aria-describedby="bloqueio-hora-ajuda"
              className={inputClass}
            />
            <p id="bloqueio-hora-ajuda" className="text-[11px] text-[#9CA3AF] mt-1">
              Horários de início depois desse não são oferecidos nesse dia.
            </p>
          </div>
        )}

        <div className="min-w-0">
          <label htmlFor="bloqueio-motivo" className={labelClass}>
            Motivo (opcional, só o dono vê)
          </label>
          <input
            id="bloqueio-motivo"
            data-testid="bloqueio-motivo"
            maxLength={120}
            type="text"
            placeholder="Ex: Compromisso pessoal"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            className={`${inputClass} placeholder-[#6B7280]`}
          />
        </div>

        <div className="flex items-end min-w-0">
          <button
            type="submit"
            data-testid="bloqueio-salvar"
            disabled={salvando}
            className="w-full min-h-12 py-3 px-4 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] disabled:opacity-50 text-[#0D0F12] font-bold text-base flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-5 h-5" aria-hidden="true" />
            {salvando ? "Bloqueando..." : "Bloquear agenda"}
          </button>
        </div>
      </form>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
          Bloqueios ativos ({bloqueios.length})
        </p>

        {carregando ? (
          <p className="text-sm text-[#9CA3AF] py-3" role="status">Carregando bloqueios...</p>
        ) : bloqueios.length === 0 ? (
          <p className="text-sm text-[#9CA3AF] py-3">
            Nenhum bloqueio cadastrado. A agenda segue o funcionamento normal.
          </p>
        ) : (
          <ul data-testid="bloqueio-lista" className="divide-y divide-[#28303F] rounded-xl bg-[#0D0F12] border border-[#28303F]">
            {bloqueios.map((item, idx) => {
              const itemId = String(item.id ?? idx);
              const descricao = formatarDescricaoBloqueio(item);
              return (
                <li key={itemId} className="p-3 flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.tipo === "ate_horario" ? (
                      <Clock className="w-4 h-4 text-[#E5A93C] shrink-0" aria-hidden="true" />
                    ) : (
                      <CalendarDays className="w-4 h-4 text-[#E5A93C] shrink-0" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-white break-words">{descricao}</p>
                      {item.rotulo && (
                        <p className="text-xs text-[#9CA3AF] break-words">{item.rotulo}</p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="bloqueio-remover"
                    disabled={removendoId === itemId}
                    onClick={() => void handleRemover(itemId, descricao)}
                    aria-label={`Remover bloqueio: ${descricao}`}
                    className="shrink-0 min-h-11 px-3 rounded-lg bg-[#161A22] hover:bg-[#3B151A] text-[#FCA5A5] border border-[#28303F] transition cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 font-semibold"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                    {removendoId === itemId ? "Removendo..." : "Remover"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

export default GestaoExpedienteAdmin;
