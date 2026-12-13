/**
 * Expediente/bloqueios.
 * - Visitante lê só a view pública `bloqueios_publicos`
 *   (tipo/data/dia/hora, SEM o motivo/rótulo livre).
 * - Dono com sessão real lê/escreve a tabela (RLS de `donos_loja`).
 * - Demonstração/sem Supabase: bloqueios locais deste aparelho.
 */
import {
  BOOKING_UNAVAILABLE_MESSAGE,
  hasRealSession,
  isBookingBlockedInProduction,
  isSupabaseConfigured,
  supabase,
} from "./supabaseClient";
import {
  closedDayMessage,
  isOpenWeekday,
} from "../config/shopConfig";

export type TipoBloqueioExpediente =
  | "dia_inteiro"
  | "ate_horario"
  | "dia_semana";

export interface BloqueioExpediente {
  id: string;
  tipo: TipoBloqueioExpediente;
  data_especifica: string | null;
  dia_semana: number | null;
  hora_limite: string | null;
  rotulo: string;
  criado_em?: string;
}

export interface DisponibilidadeDia {
  diaFechado: boolean;
  motivoFechamento?: string;
  horariosPermitidos: string[];
}

export const DIAS_SEMANA_PT = [
  { valor: 0, nome: "Domingo" },
  { valor: 1, nome: "Segunda-feira" },
  { valor: 2, nome: "Terça-feira" },
  { valor: 3, nome: "Quarta-feira" },
  { valor: 4, nome: "Quinta-feira" },
  { valor: 5, nome: "Sexta-feira" },
  { valor: 6, nome: "Sábado" },
];

const LOCAL_BLOCKS_KEY = "barbearia.bloqueios-demo.v1";
const GENERIC_LABEL = "Sem atendimento neste período (expediente da barbearia).";

function horaParaMinutos(hora: string): number {
  const [h, m] = hora.trim().slice(0, 5).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatarDataBR(dataISO: string): string {
  const p = dataISO.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : dataISO;
}

function obterDiaSemanaLocal(dataISO: string): number {
  const [ano, mes, dia] = dataISO.split("-").map(Number);
  return new Date(ano, (mes || 1) - 1, dia || 1).getDay();
}

function normalizarTipo(raw: unknown): TipoBloqueioExpediente {
  if (raw === "folga_dia" || raw === "dia_inteiro") return "dia_inteiro";
  if (raw === "saida_antecipada" || raw === "ate_horario") return "ate_horario";
  return "dia_semana";
}

function mapear(row: Record<string, unknown>, publico: boolean): BloqueioExpediente {
  return {
    id: String(row.id ?? ""),
    tipo: normalizarTipo(row.tipo),
    data_especifica:
      typeof row.data_especifica === "string"
        ? row.data_especifica.slice(0, 10)
        : null,
    dia_semana: typeof row.dia_semana === "number" ? row.dia_semana : null,
    hora_limite:
      typeof row.hora_limite === "string" ? row.hora_limite.slice(0, 5) : null,
    // Visitante nunca recebe o motivo livre cadastrado pelo dono.
    rotulo: publico
      ? GENERIC_LABEL
      : typeof row.rotulo === "string" && row.rotulo.trim()
        ? row.rotulo
        : "Bloqueio de expediente",
    criado_em: typeof row.criado_em === "string" ? row.criado_em : undefined,
  };
}

function readLocalBlocks(): BloqueioExpediente[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_BLOCKS_KEY);
    return raw ? (JSON.parse(raw) as BloqueioExpediente[]) : [];
  } catch {
    return [];
  }
}

function writeLocalBlocks(list: BloqueioExpediente[]): void {
  try {
    window.localStorage.setItem(LOCAL_BLOCKS_KEY, JSON.stringify(list));
  } catch {
    // demo só nesta sessão
  }
}

async function shouldUseLocalBlocks(): Promise<boolean> {
  return !isSupabaseConfigured || !(await hasRealSession());
}

/** Bloqueios para a tela pública (sem motivo). */
export async function listarBloqueiosPublicos(): Promise<BloqueioExpediente[]> {
  // Produção sem backend válido: nada de expediente "local" fingindo valer.
  if (isBookingBlockedInProduction) throw new Error(BOOKING_UNAVAILABLE_MESSAGE);
  if (!isSupabaseConfigured) return readLocalBlocks();
  const { data, error } = await supabase
    .from("bloqueios_publicos")
    .select("id, tipo, data_especifica, dia_semana, hora_limite");
  if (error) {
    throw new Error("Não consegui carregar o expediente agora.");
  }
  return (data ?? []).map((r) => mapear(r as Record<string, unknown>, true));
}

/** Bloqueios do painel: tabela completa só com sessão real; senão, demo local. */
export async function listarBloqueiosExpediente(): Promise<BloqueioExpediente[]> {
  if (await shouldUseLocalBlocks()) return readLocalBlocks();
  const { data, error } = await supabase
    .from("bloqueios_expediente")
    .select("id, tipo, data_especifica, dia_semana, hora_limite, rotulo, criado_em");
  if (error) throw new Error("Não consegui carregar os bloqueios agora.");
  return (data ?? []).map((r) => mapear(r as Record<string, unknown>, false));
}

async function insertBlock(
  payload: Omit<BloqueioExpediente, "id" | "criado_em">,
): Promise<BloqueioExpediente> {
  if (await shouldUseLocalBlocks()) {
    const created: BloqueioExpediente = { ...payload, id: crypto.randomUUID() };
    writeLocalBlocks([...readLocalBlocks(), created]);
    return created;
  }
  const { data, error } = await supabase
    .from("bloqueios_expediente")
    .insert({
      tipo: payload.tipo,
      data_especifica: payload.data_especifica,
      dia_semana: payload.dia_semana,
      hora_limite: payload.hora_limite ? `${payload.hora_limite}:00` : null,
      rotulo: payload.rotulo,
    })
    .select("id, tipo, data_especifica, dia_semana, hora_limite, rotulo, criado_em")
    .single();
  if (error) throw new Error("Não consegui salvar o bloqueio agora.");
  return mapear(data as Record<string, unknown>, false);
}

function validarDataBloqueio(dataISO: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataISO) || Number.isNaN(Date.parse(`${dataISO}T12:00:00`))) {
    throw new Error("Escolha uma data válida para o bloqueio.");
  }
  const hoje = new Date();
  const hojeISO = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
  if (dataISO < hojeISO) {
    throw new Error("Essa data já passou. Escolha hoje ou uma data futura.");
  }
}

export async function bloquearDiaInteiro(
  dataISO: string,
  motivo?: string,
): Promise<BloqueioExpediente> {
  validarDataBloqueio(dataISO);
  const m = motivo?.trim().slice(0, 120);
  return insertBlock({
    tipo: "dia_inteiro",
    data_especifica: dataISO,
    dia_semana: null,
    hora_limite: null,
    rotulo: m
      ? `Folga em ${formatarDataBR(dataISO)} — ${m}`
      : `Folga em ${formatarDataBR(dataISO)} (dia inteiro)`,
  });
}

export async function bloquearAposHorario(
  dataISO: string,
  horaLimite: string,
  motivo?: string,
): Promise<BloqueioExpediente> {
  validarDataBloqueio(dataISO);
  const hora = horaLimite.trim().slice(0, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
    throw new Error("Escolha um horário válido para o último início.");
  }
  const m = motivo?.trim().slice(0, 120);
  const base = `Último início às ${hora} em ${formatarDataBR(dataISO)}`;
  return insertBlock({
    tipo: "ate_horario",
    data_especifica: dataISO,
    dia_semana: null,
    hora_limite: hora,
    rotulo: m ? `${base} — ${m}` : base,
  });
}

export async function alternarDiaSemanaFixo(
  diaSemana: number,
  bloquear: boolean,
  bloqueiosAtuais: BloqueioExpediente[],
  motivo?: string,
): Promise<void> {
  const existentes = bloqueiosAtuais.filter(
    (b) => b.tipo === "dia_semana" && b.dia_semana === diaSemana,
  );
  if (!bloquear) {
    for (const item of existentes) await removerBloqueioExpediente(item.id);
    return;
  }
  if (existentes.length > 0) return;
  const nomeDia = DIAS_SEMANA_PT.find((d) => d.valor === diaSemana)?.nome ?? `Dia ${diaSemana}`;
  const m = motivo?.trim().slice(0, 120);
  await insertBlock({
    tipo: "dia_semana",
    data_especifica: null,
    dia_semana: diaSemana,
    hora_limite: null,
    rotulo: m ? `${nomeDia} fechado (fixo) — ${m}` : `${nomeDia} fechado (fixo)`,
  });
}

export async function removerBloqueioExpediente(id: string): Promise<void> {
  if (await shouldUseLocalBlocks()) {
    writeLocalBlocks(readLocalBlocks().filter((b) => b.id !== id));
    return;
  }
  const { error } = await supabase
    .from("bloqueios_expediente")
    .delete()
    .eq("id", id);
  if (error) throw new Error("Não consegui remover o bloqueio agora.");
}

export function filtrarHorariosDaData(
  dataISO: string,
  horariosBase: string[],
  bloqueios: BloqueioExpediente[],
  agora: Date = new Date(),
): DisponibilidadeDia {
  if (!dataISO) return { diaFechado: false, horariosPermitidos: [...horariosBase] };
  const diaSemana = obterDiaSemanaLocal(dataISO);
  if (!isOpenWeekday(diaSemana)) {
    return { diaFechado: true, motivoFechamento: closedDayMessage(dataISO), horariosPermitidos: [] };
  }
  // Hoje: horário que já passou (ou é agora) não pode ser reservado.
  const hojeISO = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-${String(agora.getDate()).padStart(2, "0")}`;
  const minutosAgora = agora.getHours() * 60 + agora.getMinutes();
  const futuros =
    dataISO === hojeISO
      ? horariosBase.filter((s) => horaParaMinutos(s) > minutosAgora)
      : dataISO < hojeISO
        ? []
        : [...horariosBase];
  if (futuros.length === 0) {
    return {
      diaFechado: true,
      motivoFechamento:
        dataISO === hojeISO
          ? "Os horários de hoje já passaram. Escolha outra data."
          : "Esta data já passou. Escolha outra data.",
      horariosPermitidos: [],
    };
  }

  const fixo = bloqueios.find(
    (b) => b.tipo === "dia_semana" && b.dia_semana === diaSemana,
  );
  if (fixo) {
    return { diaFechado: true, motivoFechamento: fixo.rotulo, horariosPermitidos: [] };
  }
  const inteiro = bloqueios.find(
    (b) => b.tipo === "dia_inteiro" && b.data_especifica === dataISO,
  );
  if (inteiro) {
    return { diaFechado: true, motivoFechamento: inteiro.rotulo, horariosPermitidos: [] };
  }
  const limites = bloqueios
    .filter(
      (b) => b.tipo === "ate_horario" && b.data_especifica === dataISO && b.hora_limite,
    )
    .map((b) => horaParaMinutos(b.hora_limite as string));
  if (limites.length === 0) {
    return { diaFechado: false, horariosPermitidos: futuros };
  }
  const limite = Math.min(...limites);
  const permitidos = futuros.filter((s) => horaParaMinutos(s) <= limite);
  return {
    diaFechado: permitidos.length === 0,
    motivoFechamento:
      permitidos.length === 0
        ? "Sem horários disponíveis após o limite configurado para este dia."
        : undefined,
    horariosPermitidos: permitidos,
  };
}
