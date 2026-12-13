export type PaymentMethodId = "pix" | "cash_at_shop" | "card_at_shop";

export interface PaymentMethodConfig {
  id: PaymentMethodId;
  label: string;
  enabled: boolean;
  description: string;
}

export interface ServiceItem {
  id: string;
  name: string;
  duration: string;
  price: number;
}

export interface BarberItem {
  id: string;
  name: string;
  specialty: string;
}

export interface DepositConfig {
  enabled: boolean;
  mode: "percent" | "fixed";
  /** Percentual do valor do serviço quando mode = "percent" (ex.: 20). */
  percent: number;
  /** Valor fixo em reais quando mode = "fixed". */
  fixedAmount: number;
}

export interface ShopConfig {
  /** OBRIGATÓRIO (white-label): nome comercial exibido ao cliente. */
  shopName: string;
  author: string;
  tagline: string;
  /** Marca para título/PWA/metadados — trocar junto com shopName ao vender. */
  brand: {
    /** OBRIGATÓRIO: nome curto do app instalado (PWA). */
    shortName: string;
    /** OBRIGATÓRIO: descrição pública curta (metadados/PWA), sem promessas. */
    description: string;
  };
  /**
   * Grade de horários ofertada. É a ÚNICA fonte da grade no app:
   * agendamento, remarcação, relatórios e textos leem daqui.
   * Atenção: bloqueios de expediente (banco/painel) continuam valendo
   * por cima desta grade; mudar a grade aqui não muda regras no banco.
   */
  schedule: {
    /** OBRIGATÓRIO: primeiro horário ofertado, "HH:MM". */
    firstSlot: string;
    /** OBRIGATÓRIO: último horário de início ofertado, "HH:MM". */
    lastSlot: string;
    /** OBRIGATÓRIO: intervalo da grade, em minutos. */
    slotIntervalMinutes: number;
    /**
     * OBRIGATÓRIO: fechamento "HH:MM" — nenhum atendimento pode TERMINAR
     * depois daqui (serviço longo perde os últimos inícios da grade).
     */
    closesAt: string;
    /**
     * OBRIGATÓRIO: dias de funcionamento (0=domingo … 6=sábado).
     * Dia fora da lista não é ofertado (ex.: domingo fechado = sem 0).
     * Bloqueios do painel/banco valem por cima disto.
     */
    openWeekdays: number[];
  };
  /** Minutos sem atividade até o painel do dono bloquear de novo. */
  ownerSessionTimeoutMinutes: number;
  /**
   * Sinal OPCIONAL via PIX, pago DEPOIS de reservar — ver calcDeposit().
   * Quem não paga sinal paga o total cheio no local.
   */
  deposit: DepositConfig;
  /** OBRIGATÓRIO: endereço físico completo do fornecedor (com legal.zipCode). */
  address: {
    street: string;
    neighborhood: string;
    city: string;
    state: string;
  };
  contact: {
    /** OBRIGATÓRIO: telefone/WhatsApp público da loja, formatado. */
    phoneDisplay: string;
    /** OBRIGATÓRIO: apenas números, com 55 + DDD + número. */
    whatsappNumber: string;
  };
  pix: {
    enabled: boolean;
    /** OBRIGATÓRIO se enabled: tipo da chave exibido ao cliente. */
    keyType: string;
    /** OBRIGATÓRIO se enabled: chave PIX real do fornecedor. */
    key: string;
    /** OBRIGATÓRIO se enabled: nome do recebedor conferido pelo cliente. */
    beneficiaryName: string;
  };
  paymentMethods: PaymentMethodConfig[];
  services: ServiceItem[];
  barbers: BarberItem[];
  /**
   * Login de TESTE/DEMONSTRAÇÃO do painel (usuário + senha).
   * ATENÇÃO: troque ou desligue (enabled: false) ANTES de publicar/vender.
   * Nunca venda para um cliente com admin/123456 — qualquer pessoa que
   * conheça esse login entra no painel. O login de verdade é e-mail+senha
   * via Supabase Auth (ver README).
   */
  testLogin: { enabled: boolean; username: string; password: string };
  /** Regras comerciais exibidas antes da confirmação (CDC/LGPD). */
  bookingRules: {
    /** Antecedência mínima para remarcar/cancelar sem custo, em horas. */
    cancelDeadlineHours: number;
    /** Tolerância de atraso, em minutos. */
    lateToleranceMinutes: number;
    /** Janela máxima de agendamento, em dias. */
    maxAdvanceDays: number;
    /** Prazo para a loja conferir o sinal e confirmar, em horas úteis. */
    depositReviewHours: number;
    /**
     * Prazo máximo do reembolso após a aprovação/identificação do
     * pagamento, em dias úteis (mesmo meio de origem quando possível).
     */
    refundBusinessDays: number;
    /**
     * Prazo máximo de resposta do SAC/atendimento ao consumidor, em dias
     * corridos (Decreto 7.962/2013, art. 4º: responder em até 5 dias).
     */
    supportResponseDays: number;
  };
  /**
   * =====================================================================
   * IDENTIFICAÇÃO JURÍDICA DO FORNECEDOR — CAMPOS OBRIGATÓRIOS
   * =====================================================================
   * Preencher com os dados REAIS de cada barbearia cliente ANTES de
   * vender/publicar como loja real (Decreto 7.962/2013, art. 2º, e LGPD).
   * NUNCA invente razão social, CNPJ/CPF, CEP, e-mail ou canal: campo
   * ainda desconhecido fica VAZIO ("") — o cliente nunca vê placeholder,
   * e o painel demo/admin mostra aviso interno listando o que falta
   * (getMissingRequiredConfigFields). Enquanto houver campo obrigatório
   * vazio, o site é demonstração, não loja pronta para venda.
   */
  legal: {
    /** OBRIGATÓRIO: razão social ou nome completo do fornecedor. */
    legalName: string;
    /** OBRIGATÓRIO: CNPJ ou CPF do fornecedor, conforme o caso. */
    document: string;
    /** OBRIGATÓRIO: CEP do endereço do fornecedor (address + este CEP). */
    zipCode: string;
    /** OBRIGATÓRIO: e-mail de contato do fornecedor. */
    email: string;
    /**
     * OBRIGATÓRIO: canal de atendimento/SAC publicado ao cliente
     * (telefone/WhatsApp e/ou e-mail). Se ficar vazio, a tela usa o
     * telefone de contact — mas o aviso interno continua cobrando a
     * confirmação expressa deste canal.
     */
    supportContact: string;
    /**
     * OBRIGATÓRIO: horário de atendimento do SAC (ex.: "seg a sex, 9h às
     * 18h"). Não inventar: enquanto vazio, nenhum horário é prometido
     * ao cliente e o aviso interno cobra o preenchimento.
     */
    supportHours: string;
    /**
     * OBRIGATÓRIO: canal para direitos LGPD (acesso, correção, exclusão
     * etc.) — e-mail/WhatsApp. Se ficar vazio, a tela usa o telefone de
     * contact, mas o aviso interno continua cobrando a confirmação.
     */
    privacyContact: string;
    /**
     * CONDICIONAL: nome do encarregado de dados (DPO), se houver. Agente
     * de pequeno porte pode ser dispensado de indicar encarregado
     * (Resolução CD/ANPD nº 2/2022), mas o canal privacyContact acima é
     * obrigatório mesmo assim. Vazio = nenhum nome é exibido.
     */
    privacyOfficerName: string;
    /** OBRIGATÓRIO: retenção da agenda após o atendimento, em meses. */
    retentionMonths: number;
    /** OBRIGATÓRIO: fornecedor do sistema (operador de dados). */
    systemProvider: string;
    /**
     * OBRIGATÓRIO: versão dos textos jurídicos exibida ao cliente.
     * Subir a versão e atualizar documentUpdatedAt a cada mudança de
     * privacidade/termos/cancelamento ou de dados do fornecedor.
     */
    documentVersion: string;
    /** OBRIGATÓRIO: data desta versão dos textos, "AAAA-MM-DD". */
    documentUpdatedAt: string;
  };
}

// =========================================================================
// EDITE APENAS ESTE OBJETO PARA CADA NOVA BARBEARIA CLIENTE
// =========================================================================
export const SHOP_CONFIG: ShopConfig = {
  shopName: "Barbearia Novo Estilo",
  author: "Nikolas Neves",
  tagline: "Corte clássico, barba terapia e precisão artesanal",
  brand: {
    shortName: "Novo Estilo",
    description:
      "Agende seu horário: escolha serviço, barbeiro, data e hora.",
  },
  // Grade atual da loja (mesma de antes, agora centralizada aqui).
  // Seg–sáb; domingo fechado. Fechamento 20:20: combo de 60 min tem
  // último início às 19:00 (19:40 terminaria 20:40, depois de fechar).
  // Ao mudar aqui, alinhar config_loja/bloqueios no Supabase.
  schedule: {
    firstSlot: "07:00",
    lastSlot: "19:40",
    slotIntervalMinutes: 40,
    closesAt: "20:20",
    openWeekdays: [1, 2, 3, 4, 5, 6],
  },
  ownerSessionTimeoutMinutes: 30,
  deposit: { enabled: true, mode: "percent", percent: 20, fixedAmount: 0 },
  address: {
    street: "Rua lagoa dos Bagres, 233",
    neighborhood: "Carmelo",
    city: "Montes Claros",
    state: "MG",
  },
  contact: {
    phoneDisplay: "(38) 98844-9402",
    whatsappNumber: "5538988449402",
  },
  pix: {
    enabled: true,
    keyType: "Celular",
    key: "38988449402",
    beneficiaryName: "BARBEARIA NOVO ESTILO",
  },
  paymentMethods: [
    {
      id: "pix",
      label: "PIX na barbearia",
      enabled: true,
      description: "Pague na barbearia, no atendimento",
    },
    {
      id: "cash_at_shop",
      label: "Dinheiro na barbearia",
      enabled: true,
      description: "Pagamento no balcão após o atendimento",
    },
    {
      id: "card_at_shop",
      label: "Cartão na maquininha",
      enabled: true,
      description: "Débito ou crédito direto na barbearia",
    },
  ],
  services: [
    { id: "corte", name: "Corte de Cabelo", duration: "40 min", price: 45 },
    { id: "barba", name: "Barba Terapia", duration: "30 min", price: 35 },
    { id: "combo", name: "Combo Cabelo + Barba", duration: "60 min", price: 70 },
    { id: "pigmentacao", name: "Pigmentação", duration: "25 min", price: 30 },
  ],
  barbers: [
    { id: "Nikolas", name: "Nik do Corte", specialty: "Corte Clássico & Navalha" },
    { id: "lucas", name: "Lucas Navalha", specialty: "Degradê & Barba Terapia" },
    { id: "Joao", name: "JM", specialty: "Freestyle & Pigmentação" },
  ],
  // Login de DEMONSTRAÇÃO (decisão do Nikolas: manter na demo e trocar ao
  // vender). Ele NÃO acessa a agenda completa do banco: sem sessão real do
  // Supabase, o painel mostra só dados deste aparelho/demo. Ao vender:
  // 1) crie o usuário do dono no Supabase Auth e cadastre-o em donos_loja;
  // 2) troque username/password aqui por valores únicos do cliente OU
  //    desligue (enabled: false) — recomendado desligar em produção;
  // 3) nunca repita a mesma credencial em dois clientes.
  // Passo a passo completo: guia "barbearia-aplicar-correcoes.md".
  testLogin: { enabled: true, username: "admin", password: "123456" },
  bookingRules: {
    cancelDeadlineHours: 4,
    lateToleranceMinutes: 10,
    maxAdvanceDays: 60,
    depositReviewHours: 4,
    // Reembolso: até 5 dias úteis após aprovação/identificação, pelo
    // mesmo meio de origem quando possível (ver textos jurídicos).
    refundBusinessDays: 5,
    // SAC: resposta em até 5 dias corridos (Decreto 7.962/2013, art. 4º).
    supportResponseDays: 5,
  },
  legal: {
    // OBRIGATÓRIOS ainda não informados: ficam VAZIOS de propósito (não
    // inventar). O cliente nunca vê placeholder; o painel demo/admin
    // lista o que falta. Preencher com os dados reais antes de vender.
    legalName: "",
    document: "",
    zipCode: "",
    email: "",
    supportContact: "",
    supportHours: "",
    privacyContact: "",
    privacyOfficerName: "",
    retentionMonths: 12,
    systemProvider: "Nikolas Neves",
    documentVersion: "1.1",
    documentUpdatedAt: "2026-12-13",
  },
};

export function normalizeTimeSlot(timeStr: string): string {
  const clean = timeStr.trim();
  const [hoursRaw, minutesRaw] = clean.split(":");
  if (!hoursRaw || !minutesRaw) return clean;
  const hours = String(Number(hoursRaw)).padStart(2, "0");
  const minutes = String(Number(minutesRaw)).padStart(2, "0");
  return `${hours}:${minutes}`;
}

/**
 * Valor de configuração pronto para exibir ao cliente, ou null.
 * Vazio e qualquer resíduo de placeholder entre colchetes NUNCA vão
 * para a tela do cliente — quem cobra o preenchimento é o aviso
 * interno do painel (getMissingRequiredConfigFields).
 */
export function filledConfigValue(value: string | undefined | null): string | null {
  const v = (value ?? "").trim();
  if (!v || v.startsWith("[")) return null;
  return v;
}

export interface MissingConfigField {
  /** Rótulo legível para o aviso interno do painel. */
  label: string;
  /** Caminho exato no shopConfig.ts para corrigir. */
  configPath: string;
}

/**
 * Campos obrigatórios (jurídicos e white-label) ainda vazios/inválidos.
 * Usado SÓ no aviso interno do painel demo/admin — nunca ao cliente.
 * Não inventa dado: apenas aponta o que o dono precisa informar.
 */
export function getMissingRequiredConfigFields(): MissingConfigField[] {
  const c = SHOP_CONFIG;
  const missing: MissingConfigField[] = [];
  const requireText = (value: string, label: string, configPath: string) => {
    if (!filledConfigValue(value)) missing.push({ label, configPath });
  };
  const digits = (value: string) => value.replace(/\D/g, "");

  requireText(c.shopName, "Nome comercial da barbearia", "shopName");
  requireText(c.brand.shortName, "Nome curto do app (PWA)", "brand.shortName");
  requireText(c.brand.description, "Descrição pública da marca", "brand.description");
  requireText(c.schedule.firstSlot, "Primeiro horário da grade", "schedule.firstSlot");
  requireText(c.schedule.lastSlot, "Último horário da grade", "schedule.lastSlot");
  requireText(c.schedule.closesAt, "Horário de fechamento", "schedule.closesAt");
  if (!c.schedule.openWeekdays?.length) {
    missing.push({ label: "Dias de funcionamento", configPath: "schedule.openWeekdays" });
  }
  if (!(c.schedule.slotIntervalMinutes > 0)) {
    missing.push({ label: "Intervalo da grade de horários", configPath: "schedule.slotIntervalMinutes" });
  }
  requireText(c.address.street, "Endereço (rua e número)", "address.street");
  requireText(c.address.neighborhood, "Endereço (bairro)", "address.neighborhood");
  requireText(c.address.city, "Endereço (cidade)", "address.city");
  requireText(c.address.state, "Endereço (UF)", "address.state");
  requireText(c.contact.phoneDisplay, "Telefone/WhatsApp público", "contact.phoneDisplay");
  if (!isValidBrPhone(c.contact.whatsappNumber)) {
    missing.push({ label: "WhatsApp válido (55 + DDD + número)", configPath: "contact.whatsappNumber" });
  }
  if (c.pix.enabled) {
    requireText(c.pix.keyType, "Tipo da chave PIX", "pix.keyType");
    requireText(c.pix.key, "Chave PIX do fornecedor", "pix.key");
    requireText(c.pix.beneficiaryName, "Nome do recebedor PIX", "pix.beneficiaryName");
  }
  // Jurídico obrigatório (Decreto 7.962/2013 + LGPD).
  requireText(c.legal.legalName, "Razão social ou nome completo do fornecedor", "legal.legalName");
  const docDigits = digits(c.legal.document);
  if (!filledConfigValue(c.legal.document) || (docDigits.length !== 11 && docDigits.length !== 14)) {
    missing.push({ label: "CNPJ ou CPF do fornecedor", configPath: "legal.document" });
  }
  if (digits(c.legal.zipCode).length !== 8) {
    missing.push({ label: "CEP do fornecedor", configPath: "legal.zipCode" });
  }
  if (!filledConfigValue(c.legal.email) || !c.legal.email.includes("@")) {
    missing.push({ label: "E-mail de contato do fornecedor", configPath: "legal.email" });
  }
  requireText(c.legal.supportContact, "Canal de atendimento/SAC confirmado", "legal.supportContact");
  requireText(c.legal.supportHours, "Horário de atendimento do SAC", "legal.supportHours");
  requireText(c.legal.privacyContact, "Canal para direitos LGPD confirmado", "legal.privacyContact");
  if (!(c.legal.retentionMonths > 0)) {
    missing.push({ label: "Prazo de retenção dos dados (meses)", configPath: "legal.retentionMonths" });
  }
  requireText(c.legal.systemProvider, "Fornecedor do sistema (operador)", "legal.systemProvider");
  requireText(c.legal.documentVersion, "Versão dos textos jurídicos", "legal.documentVersion");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.legal.documentUpdatedAt.trim())) {
    missing.push({ label: "Data da versão dos textos jurídicos (AAAA-MM-DD)", configPath: "legal.documentUpdatedAt" });
  }
  return missing;
}

/** Data da versão jurídica formatada para o cliente ("13/12/2026") ou null. */
export function legalDocumentDateLabel(): string | null {
  const raw = SHOP_CONFIG.legal.documentUpdatedAt.trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const WEEKDAY_LONG = [
  "domingo", "segunda-feira", "terça-feira", "quarta-feira",
  "quinta-feira", "sexta-feira", "sábado",
];

/** Rótulo do funcionamento ("seg, ter… • 07:00 às 20:20 • dom fechado"). */
export function scheduleLabel(): string {
  const s = SHOP_CONFIG.schedule;
  const open = [...new Set(s.openWeekdays)].filter((d) => d >= 0 && d <= 6).sort();
  const closed = [0, 1, 2, 3, 4, 5, 6].filter((d) => !open.includes(d));
  const openLabel = open.map((d) => WEEKDAY_SHORT[d]).join(", ");
  const closedLabel = closed.length
    ? ` • ${closed.map((d) => WEEKDAY_SHORT[d]).join(", ")} fechado`
    : "";
  return `${openLabel} • ${normalizeTimeSlot(s.firstSlot)} às ${normalizeTimeSlot(s.closesAt)} (último início ${normalizeTimeSlot(s.lastSlot)})${closedLabel}`;
}

export function timeToMinutes(time: string): number {
  const [h, m] = normalizeTimeSlot(time).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToTime(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function addMinutesToTime(time: string, minutes: number): string {
  return minutesToTime(timeToMinutes(time) + minutes);
}

/** Dia da semana local (0=domingo) de uma data ISO, sem deslocar por fuso. */
export function weekdayOfISODate(dateISO: string): number {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getDay();
}

export function isOpenWeekday(weekday: number): boolean {
  return SHOP_CONFIG.schedule.openWeekdays.includes(weekday);
}

export function closedDayMessage(dateISO: string): string {
  const weekday = weekdayOfISODate(dateISO);
  return `Fechado ${weekday === 0 || weekday === 6 ? "aos" : "às"} ${WEEKDAY_LONG[weekday]}s (${scheduleLabel()}). Escolha outro dia.`;
}

/**
 * Inícios ofertados numa data para um serviço: dia de funcionamento,
 * grade, até o último início E terminando até o fechamento.
 */
export function generateSlotsForDate(dateISO: string, serviceDurationMinutes = 0): string[] {
  if (!dateISO || !isOpenWeekday(weekdayOfISODate(dateISO))) return [];
  const s = SHOP_CONFIG.schedule;
  const interval = Math.max(5, s.slotIntervalMinutes || 40);
  const first = timeToMinutes(s.firstSlot);
  const lastStart = Math.min(
    timeToMinutes(s.lastSlot),
    timeToMinutes(s.closesAt) - Math.max(0, serviceDurationMinutes),
  );
  const slots: string[] = [];
  for (let t = first; t <= lastStart; t += interval) slots.push(minutesToTime(t));
  return slots;
}

export function isSlotWithinOpeningHours(
  dateISO: string,
  time: string,
  serviceDurationMinutes = 0,
): boolean {
  return generateSlotsForDate(dateISO, serviceDurationMinutes).includes(normalizeTimeSlot(time));
}

/** Próxima data (de `fromISO`, inclusive) em dia de funcionamento. */
export function nextOpenDateISO(fromISO: string): string {
  const [y, m, d] = fromISO.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  for (let i = 0; i < 14; i++) {
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    if (isOpenWeekday(weekdayOfISODate(iso))) return iso;
    date.setDate(date.getDate() + 1);
  }
  return fromISO;
}

// Sinal opcional (puro, testável)
export type DepositChoiceUI = "pix_after_booking" | "pay_at_shop";

export interface DepositPlan {
  total: number;
  /** Sinal opcional via PIX depois de reservar (0 = tudo no local). */
  deposit: number;
  /** Quanto se paga na barbearia (total cheio sem sinal). */
  dueAtShop: number;
}

export function depositPlan(servicePrice: number, choice: DepositChoiceUI): DepositPlan {
  const total = Math.max(0, servicePrice);
  const deposit = choice === "pix_after_booking" ? Math.min(total, calcDeposit(total)) : 0;
  return { total, deposit, dueAtShop: Math.max(0, total - deposit) };
}

/**
 * Produção sem Supabase válido NÃO aceita reserva (seria reserva falsa,
 * só neste aparelho). Demo local só em desenvolvimento.
 */
export function isBookingBlockedWithoutBackend(opts: {
  isProduction: boolean;
  isSupabaseConfigured: boolean;
}): boolean {
  return opts.isProduction && !opts.isSupabaseConfigured;
}

export function generateTimeSlots(
  startTime = SHOP_CONFIG.schedule.firstSlot,
  endTime = SHOP_CONFIG.schedule.lastSlot,
  intervalMinutes = SHOP_CONFIG.schedule.slotIntervalMinutes
): string[] {
  const [startHour, startMinute] = normalizeTimeSlot(startTime).split(":").map(Number);
  const [endHour, endMinute] = normalizeTimeSlot(endTime).split(":").map(Number);

  const startTotal = startHour * 60 + startMinute;
  const endTotal = endHour * 60 + endMinute;

  const slots: string[] = [];
  for (let current = startTotal; current <= endTotal; current += intervalMinutes) {
    const hours = String(Math.floor(current / 60)).padStart(2, "0");
    const minutes = String(current % 60).padStart(2, "0");
    slots.push(`${hours}:${minutes}`);
  }

  return slots;
}

export function formatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

export function getActivePaymentMethods() {
  return SHOP_CONFIG.paymentMethods.filter((m) => m.enabled);
}

export function buildWhatsappUrl(message: string): string {
  const cleanPhone = SHOP_CONFIG.contact.whatsappNumber.replace(/\D/g, "");
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}
/** Valor do sinal (PIX) para um serviço. 0 quando o sinal estiver desligado. */
export function calcDeposit(servicePrice: number): number {
  const d = SHOP_CONFIG.deposit;
  if (!d.enabled) return 0;
  if (d.mode === "fixed") return Math.max(0, d.fixedAmount);
  return Math.round(((servicePrice * d.percent) / 100) * 100) / 100;
}

/** Link wa.me para o WhatsApp de um CLIENTE (não o da barbearia). */
export function buildClientWhatsappUrl(clientPhone: string, message: string): string {
  const clean = clientPhone.replace(/\D/g, "");
  const withCountry = clean.length <= 11 ? `55${clean}` : clean;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(message)}`;
}

/** Duração em minutos a partir de textos como "40 min". Padrão 40. */
export function durationMinutes(duration: string): number {
  const m = duration.match(/(\d+)\s*(h|min)?/i);
  if (!m) return 40;
  const n = Number(m[1]);
  return m[2]?.toLowerCase() === "h" ? n * 60 : n;
}

/** Telefone só com dígitos, sem o 55 do país quando presente. */
export function normalizePhoneDigits(phone: string): string {
  let d = phone.replace(/\D/g, "");
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  return d;
}

/** Telefone brasileiro plausível: DDD válido + 10 ou 11 dígitos. */
export function isValidBrPhone(phone: string): boolean {
  const d = normalizePhoneDigits(phone);
  if (d.length !== 10 && d.length !== 11) return false;
  const ddd = Number(d.slice(0, 2));
  if (ddd < 11 || ddd > 99) return false;
  if (d.length === 11 && d[2] !== "9") return false;
  return true;
}
