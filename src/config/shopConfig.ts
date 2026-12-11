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
  shopName: string;
  author: string;
  tagline: string;
  /** Sinal (PIX) para garantir o horário — ver calcDeposit(). */
  deposit: DepositConfig;
  address: {
    street: string;
    neighborhood: string;
    city: string;
    state: string;
  };
  contact: {
    phoneDisplay: string;
    whatsappNumber: string; // Apenas números com 55 + DDD + número
  };
  pix: {
    enabled: boolean;
    keyType: string;
    key: string;
    beneficiaryName: string;
  };
  paymentMethods: PaymentMethodConfig[];
  services: ServiceItem[];
  barbers: BarberItem[];
  adminPin: string;
}

// =========================================================================
// EDITE APENAS ESTE OBJETO PARA CADA NOVA BARBEARIA CLIENTE
// =========================================================================
export const SHOP_CONFIG: ShopConfig = {
  shopName: "Barbearia Novo Estilo",
  author: "Nikolas Neves",
  tagline: "Corte clássico, barba terapia e precisão artesanal",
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
      label: "PIX (Copia e Cola)",
      enabled: true,
      description: "Pague agora via PIX e garanta seu horário",
    },
    {
      id: "cash_at_shop",
      label: "Dinheiro na Barbearia",
      enabled: true,
      description: "Pagamento no balcão após o atendimento",
    },
    {
      id: "card_at_shop",
      label: "Cartão na Maquininha",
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
    { id: "Nikolas", name: "NIk do Corte", specialty: "Corte Clássico & Navalha" },
    { id: "lucas", name: "Lucas Navalha", specialty: "Degradê & Barba Terapia" },
    { id: "Joao", name: "JM", specialty: "Freestyle & Pigmentação" },
  ],
  adminPin: "123456",
};

export function normalizeTimeSlot(timeStr: string): string {
  const clean = timeStr.trim();
  const [hoursRaw, minutesRaw] = clean.split(":");
  if (!hoursRaw || !minutesRaw) return clean;
  const hours = String(Number(hoursRaw)).padStart(2, "0");
  const minutes = String(Number(minutesRaw)).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function generateTimeSlots(
  startTime = "07:00",
  endTime = "19:40",
  intervalMinutes = 40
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
