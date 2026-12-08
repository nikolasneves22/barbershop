import { supabase } from "./supabaseClient";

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

function horaParaMinutos(hora: string): number {
  const limpo = hora.trim().slice(0, 5);
  const [h, m] = limpo.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function normalizarHoraLimite(hora: string): string {
  const limpo = hora.trim().slice(0, 5);
  if (/^\d{2}:\d{2}$/.test(limpo)) {
    return `${limpo}:00`;
  }
  return hora.trim();
}

function formatarDataBR(dataISO: string): string {
  const partes = dataISO.split("-");
  if (partes.length !== 3) return dataISO;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function obterDiaSemanaLocal(dataISO: string): number {
  const [ano, mes, dia] = dataISO.split("-").map(Number);
  return new Date(ano, (mes || 1) - 1, dia || 1).getDay();
}

function normalizarTipoBloqueio(rawTipo: unknown): TipoBloqueioExpediente {
  if (rawTipo === "folga_dia" || rawTipo === "dia_inteiro") {
    return "dia_inteiro";
  }
  if (rawTipo === "saida_antecipada" || rawTipo === "ate_horario") {
    return "ate_horario";
  }
  return "dia_semana";
}

function mapearLinhaBanco(row: Record<string, unknown>): BloqueioExpediente {
  const rotuloBanco =
    typeof row["rótulo"] === "string" && row["rótulo"].trim()
      ? row["rótulo"]
      : typeof row["rotulo"] === "string" && row["rotulo"].trim()
      ? row["rotulo"]
      : "Bloqueio de expediente";

  return {
    id: String(row["id"] ?? ""),
    tipo: normalizarTipoBloqueio(row["tipo"]),
    data_especifica:
      typeof row["data_especifica"] === "string" ? row["data_especifica"] : null,
    dia_semana:
      typeof row["dia_semana"] === "number" ? row["dia_semana"] : null,
    hora_limite:
      typeof row["hora_limite"] === "string"
        ? String(row["hora_limite"]).slice(0, 5)
        : null,
    rotulo: rotuloBanco,
    criado_em: typeof row["criado_em"] === "string" ? row["criado_em"] : undefined,
  };
}

export async function listarBloqueiosExpediente(): Promise<BloqueioExpediente[]> {
  const { data, error } = await supabase
    .from("bloqueios_expediente")
    .select("*");

  if (error) {
    throw new Error(`Erro ao listar bloqueios de expediente: ${error.message}`);
  }

  return (data || []).map((item) =>
    mapearLinhaBanco(item as Record<string, unknown>)
  );
}

export async function bloquearDiaInteiro(
  dataISO: string,
  motivo?: string
): Promise<BloqueioExpediente> {
  const motivoLimpo = motivo?.trim();
  const rotulo = motivoLimpo
    ? `Folga em ${formatarDataBR(dataISO)} — ${motivoLimpo}`
    : `Folga em ${formatarDataBR(dataISO)} (dia inteiro)`;

  const payload = {
    tipo: "dia_inteiro",
    data_especifica: dataISO,
    dia_semana: null,
    hora_limite: null,
    ["rótulo"]: rotulo,
  };

  const { data, error } = await supabase
    .from("bloqueios_expediente")
    .insert(payload)
    .select("*")
    .single();

  if (error) {
    throw new Error(`Erro ao bloquear dia inteiro: ${error.message}`);
  }

  return mapearLinhaBanco(data as Record<string, unknown>);
}

export async function bloquearAposHorario(
  dataISO: string,
  horaLimite: string,
  motivo?: string
): Promise<BloqueioExpediente> {
  const horaFormatada = horaLimite.trim().slice(0, 5);
  const motivoLimpo = motivo?.trim();
  const base = `Saída às ${horaFormatada} em ${formatarDataBR(dataISO)}`;
  const rotulo = motivoLimpo ? `${base} — ${motivoLimpo}` : base;

  const payload = {
    tipo: "ate_horario",
    data_especifica: dataISO,
    dia_semana: null,
    hora_limite: normalizarHoraLimite(horaFormatada),
    ["rótulo"]: rotulo,
  };

  const { data, error } = await supabase
    .from("bloqueios_expediente")
    .insert(payload)
    .select("*")
    .single();

  if (error) {
    throw new Error(`Erro ao limitar horário do dia: ${error.message}`);
  }

  return mapearLinhaBanco(data as Record<string, unknown>);
}

export async function alternarDiaSemanaFixo(
  diaSemana: number,
  bloquear: boolean,
  bloqueiosAtuais: BloqueioExpediente[],
  motivo?: string
): Promise<void> {
  const existentes = bloqueiosAtuais.filter(
    (b) => b.tipo === "dia_semana" && b.dia_semana === diaSemana
  );

  if (!bloquear) {
    for (const item of existentes) {
      await removerBloqueioExpediente(item.id);
    }
    return;
  }

  if (existentes.length > 0) {
    return;
  }

  const nomeDia =
    DIAS_SEMANA_PT.find((d) => d.valor === diaSemana)?.nome ||
    `Dia ${diaSemana}`;
  const motivoLimpo = motivo?.trim();
  const rotulo = motivoLimpo
    ? `${nomeDia} fechado (fixo) — ${motivoLimpo}`
    : `${nomeDia} fechado (fixo)`;

  const payload = {
    tipo: "dia_semana",
    data_especifica: null,
    dia_semana: diaSemana,
    hora_limite: null,
    ["rótulo"]: rotulo,
  };

  const { error } = await supabase
    .from("bloqueios_expediente")
    .insert(payload);

  if (error) {
    throw new Error(`Erro ao bloquear dia da semana: ${error.message}`);
  }
}

export async function removerBloqueioExpediente(id: string): Promise<void> {
  const { error } = await supabase
    .from("bloqueios_expediente")
    .delete()
    .eq("id", id);

  if (error) {
    throw new Error(`Erro ao remover bloqueio: ${error.message}`);
  }
}

export function filtrarHorariosDaData(
  dataISO: string,
  horariosBase: string[],
  bloqueios: BloqueioExpediente[]
): DisponibilidadeDia {
  if (!dataISO) {
    return {
      diaFechado: false,
      horariosPermitidos: [...horariosBase],
    };
  }

  const diaSemana = obterDiaSemanaLocal(dataISO);

  const bloqueioDiaFixo = bloqueios.find(
    (b) => b.tipo === "dia_semana" && b.dia_semana === diaSemana
  );
  if (bloqueioDiaFixo) {
    return {
      diaFechado: true,
      motivoFechamento: bloqueioDiaFixo.rotulo,
      horariosPermitidos: [],
    };
  }

  const bloqueioDataInteira = bloqueios.find(
    (b) => b.tipo === "dia_inteiro" && b.data_especifica === dataISO
  );
  if (bloqueioDataInteira) {
    return {
      diaFechado: true,
      motivoFechamento: bloqueioDataInteira.rotulo,
      horariosPermitidos: [],
    };
  }

  const limitesHorario = bloqueios
    .filter(
      (b) =>
        b.tipo === "ate_horario" &&
        b.data_especifica === dataISO &&
        Boolean(b.hora_limite)
    )
    .map((b) => horaParaMinutos(b.hora_limite as string));

  if (limitesHorario.length === 0) {
    return {
      diaFechado: false,
      horariosPermitidos: [...horariosBase],
    };
  }

  const limiteMaisRestrito = Math.min(...limitesHorario);
  const horariosPermitidos = horariosBase.filter(
    (slot) => horaParaMinutos(slot) <= limiteMaisRestrito
  );

  return {
    diaFechado: horariosPermitidos.length === 0,
    motivoFechamento:
      horariosPermitidos.length === 0
        ? "Sem horários disponíveis após o limite configurado para este dia."
        : undefined,
    horariosPermitidos,
  };
}