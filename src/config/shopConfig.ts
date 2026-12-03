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

export interface ShopConfig {
  shopName: string;
  author: string;
  tagline: string;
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
  shopName: "Barbearia Imperial",
  author: "Nikolas Neves",
  tagline: "Corte clássico, barba terapia e precisão artesanal",
  address: {
    street: "Rua Coronel Prates, 450",
    neighborhood: "Centro",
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
    beneficiaryName: "BARBEARIA IMPERIAL",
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
    { id: "carlos", name: "Mestre Carlos", specialty: "Corte Clássico & Navalha" },
    { id: "lucas", name: "Lucas Navalha", specialty: "Degradê & Barba Terapia" },
    { id: "rodrigo", name: "Rodrigo Fade", specialty: "Freestyle & Pigmentação" },
  ],
  adminPin: "1234",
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