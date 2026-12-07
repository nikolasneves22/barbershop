import { supabase } from './supabaseClient';

export type TipoBloqueio = 'dia_inteiro' | 'ate_hora' | 'dia_semana';

export interface BloqueioExpediente {
  id: string;
  tipo: TipoBloqueio;
  data_especifica: string | null;
  dia_semana: number | null;
  hora_limite: string | null;
  rotulo: string;
  criado_em: string;
}

export const DIAS_SEMANA_PT = [
  { valor: 0, nome: 'Domingo' },
  { valor: 1, nome: 'Segunda' },
  { valor: 2, nome: 'Terça' },
  { valor: 3, nome: 'Quarta' },
  { valor: 4, nome: 'Quinta' },
  { valor: 5, nome: 'Sexta' },
  { valor: 6, nome: 'Sábado' },
];

export function obterDiaSemanaLocal(dataISO: string): number {
  const [ano, mes, dia] = dataISO.split('-').map(Number);
  return new Date(ano, mes - 1, dia).getDay();
}

export function horaParaMinutos(hora: string): number {
  const partes = hora.split(':').map(Number);
  return (partes[0] || 0) * 60 + (partes[1] || 0);
}

export async function listarBloqueiosExpediente(): Promise<BloqueioExpediente[]> {
  const { data, error } = await supabase
    .from('bloqueios_expediente')
    .select('*')
    .order('criado_em', { ascending: false });

  if (error) throw error;
  return (data ?? []) as BloqueioExpediente[];
}

export async function bloquearDiaInteiro(
  dataISO: string,
  motivoExtra?: string
): Promise<void> {
  const dataFormatada = dataISO.split('-').reverse().join('/');
  const rotulo = motivoExtra?.trim()
    ? `${dataFormatada} • Folga (${motivoExtra.trim()})`
    : `${dataFormatada} • Dia inteiro bloqueado`;

  const { error } = await supabase.from('bloqueios_expediente').insert({
    tipo: 'dia_inteiro',
    data_especifica: dataISO,
    dia_semana: null,
    hora_limite: null,
    rotulo,
  });

  if (error) throw error;
}

export async function bloquearAposHorario(
  dataISO: string,
  horaLimiteHHMM: string
): Promise<void> {
  const dataFormatada = dataISO.split('-').reverse().join('/');
  const rotulo = `${dataFormatada} • Trabalha só até ${horaLimiteHHMM}`;

  const { error } = await supabase.from('bloqueios_expediente').insert({
    tipo: 'ate_hora',
    data_especifica: dataISO,
    dia_semana: null,
    hora_limite: `${horaLimiteHHMM}:00`,
    rotulo,
  });

  if (error) throw error;
}

export async function alternarDiaSemanaFixo(
  diaSemana: number,
  bloquear: boolean,
  bloqueiosAtuais: BloqueioExpediente[]
): Promise<void> {
  const existente = bloqueiosAtuais.find(
    (b) => b.tipo === 'dia_semana' && b.dia_semana === diaSemana
  );

  if (bloquear && !existente) {
    const infoDia = DIAS_SEMANA_PT.find((d) => d.valor === diaSemana);
    const { error } = await supabase.from('bloqueios_expediente').insert({
      tipo: 'dia_semana',
      data_especifica: null,
      dia_semana: diaSemana,
      hora_limite: null,
      rotulo: `Todo(a) ${infoDia?.nome ?? 'Dia'} • Fechado`,
    });
    if (error) throw error;
  }

  if (!bloquear && existente) {
    const { error } = await supabase
      .from('bloqueios_expediente')
      .delete()
      .eq('id', existente.id);
    if (error) throw error;
  }
}

export async function removerBloqueioExpediente(id: string): Promise<void> {
  const { error } = await supabase
    .from('bloqueios_expediente')
    .delete()
    .eq('id', id);

  if (error) throw error;
}

export interface ResultadoDisponibilidadeDia {
  diaFechado: boolean;
  motivoFechamento?: string;
  horariosPermitidos: string[];
}

export function filtrarHorariosDaData(
  dataISO: string,
  horariosBase: string[],
  bloqueios: BloqueioExpediente[]
): ResultadoDisponibilidadeDia {
  if (!dataISO) {
    return { diaFechado: false, horariosPermitidos: horariosBase };
  }

  const diaSemana = obterDiaSemanaLocal(dataISO);

  const bloqueioDiaInteiro = bloqueios.find(
    (b) => b.tipo === 'dia_inteiro' && b.data_especifica === dataISO
  );
  if (bloqueioDiaInteiro) {
    return {
      diaFechado: true,
      motivoFechamento: bloqueioDiaInteiro.rotulo,
      horariosPermitidos: [],
    };
  }

  const bloqueioSemana = bloqueios.find(
    (b) => b.tipo === 'dia_semana' && b.dia_semana === diaSemana
  );
  if (bloqueioSemana) {
    return {
      diaFechado: true,
      motivoFechamento: bloqueioSemana.rotulo,
      horariosPermitidos: [],
    };
  }

  const bloqueioAteHora = bloqueios.find(
    (b) =>
      b.tipo === 'ate_hora' &&
      b.data_especifica === dataISO &&
      Boolean(b.hora_limite)
  );

  if (bloqueioAteHora && bloqueioAteHora.hora_limite) {
    const limiteMinutos = horaParaMinutos(bloqueioAteHora.hora_limite);
    const filtrados = horariosBase.filter(
      (slot) => horaParaMinutos(slot) < limiteMinutos
    );
    return {
      diaFechado: filtrados.length === 0,
      motivoFechamento:
        filtrados.length === 0 ? bloqueioAteHora.rotulo : undefined,
      horariosPermitidos: filtrados,
    };
  }

  return {
    diaFechado: false,
    horariosPermitidos: horariosBase,
  };
}