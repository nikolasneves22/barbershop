import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Scissors,
  MapPin,
  Phone,
  Calendar,
  Clock,
  CheckCircle2,
  Copy,
  Lock,
  Send,
  CreditCard,
  ShieldCheck,
  Trash2,
  Check,
  RotateCcw,
} from "lucide-react";
import {
  SHOP_CONFIG,
  generateTimeSlots,
  normalizeTimeSlot,
  formatBRL,
  getActivePaymentMethods,
  buildWhatsappUrl,
  calcDeposit,
} from "./config/shopConfig";
import type {
  ServiceItem,
  BarberItem,
  PaymentMethodId,
} from "./config/shopConfig";
import { supabase } from "./lib/supabaseClient";
import {
  fetchAppointments,
  createAppointmentInDb,
  updateAppointmentStatusInDb,
  deleteAppointmentInDb,
} from "./services/appointmentsService";
import type { Appointment } from "./services/appointmentsService";
import {
  listarBloqueiosExpediente,
  filtrarHorariosDaData,
} from "./lib/expediente";
import type { BloqueioExpediente } from "./lib/expediente";
import { GestaoExpedienteAdmin } from "./components/GestaoExpedienteAdmin";
import { RescheduleFlow } from "./components/RescheduleFlow";
import {
  computeReminders,
  markReminderSent,
  reminderLabel,
  sendReminderViaWebhook,
} from "./data/reminders";
import {
  barberPerformance,
  emptiestDays,
  noShowReport,
  serviceSales,
} from "./data/reports";

type AdminFilter = "day" | "week" | "month" | "all";

const AVAILABLE_TIMES: string[] =
  generateTimeSlots("07:00", "19:40", 40) ?? [];

function getLocalDateISO(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function hasSlotConflict(
  existingAppointments: Appointment[],
  targetDate: string,
  targetTime: string,
  targetBarber: string
): boolean {
  const normalizedTargetTime = normalizeTimeSlot(targetTime);

  return existingAppointments.some((appt) => {
    if (appt.date !== targetDate) return false;
    if (normalizeTimeSlot(appt.time) !== normalizedTargetTime) return false;

    const sameBarber = appt.barberName === targetBarber;
    const generalSlot =
      appt.barberName === "Qualquer Barbeiro Disponível" ||
      targetBarber === "Qualquer Barbeiro Disponível";

    return sameBarber || generalSlot;
  });
}

function parseLocalDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

function isSameDay(dateStr: string, reference: Date): boolean {
  const d = parseLocalDate(dateStr);
  return (
    d.getFullYear() === reference.getFullYear() &&
    d.getMonth() === reference.getMonth() &&
    d.getDate() === reference.getDate()
  );
}

function isSameWeek(dateStr: string, reference: Date): boolean {
  const d = parseLocalDate(dateStr);
  const startOfWeek = new Date(
    reference.getFullYear(),
    reference.getMonth(),
    reference.getDate() - reference.getDay()
  );
  startOfWeek.setHours(0, 0, 0, 0);

  const endOfWeek = new Date(startOfWeek);
  endOfWeek.setDate(startOfWeek.getDate() + 6);
  endOfWeek.setHours(23, 59, 59, 999);

  return d >= startOfWeek && d <= endOfWeek;
}

function isSameMonth(dateStr: string, reference: Date): boolean {
  const d = parseLocalDate(dateStr);
  return (
    d.getFullYear() === reference.getFullYear() &&
    d.getMonth() === reference.getMonth()
  );
}

export function App() {
  const [activeTab, setActiveTab] = useState<"home" | "agendar" | "admin" | "remarcar">("home");

  // Estados do Agendamento
  const [selectedService, setSelectedService] = useState<ServiceItem>(SHOP_CONFIG.services[0]);
  const [selectedBarber, setSelectedBarber] = useState<string>("Qualquer Barbeiro Disponível");
  const [selectedDate, setSelectedDate] = useState<string>(getLocalDateISO(0));
  const [selectedTime, setSelectedTime] = useState<string>(AVAILABLE_TIMES[0]);
  const [clientName, setClientName] = useState<string>("");
  const [clientPhone, setClientPhone] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>(
    getActivePaymentMethods()[0]?.id || "pix"
  );
  const [bookingSuccess, setBookingSuccess] = useState<Appointment | null>(null);
  const [copiedPix, setCopiedPix] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  // Sinal (PIX): "paid" = cliente disse que já pagou o sinal; "pay_at_shop" = paga no local.
  const [depositChoice, setDepositChoice] = useState<"paid" | "pay_at_shop">("pay_at_shop");
  // Contador só para redesenhar a lista de lembretes quando um é marcado como enviado.
  const [reminderTick, setReminderTick] = useState(0);

  // Estados do Painel Admin, Expediente e Agenda Compartilhada
  const [pinInput, setPinInput] = useState<string>("");
  const [isAdminUnlocked, setIsAdminUnlocked] = useState<boolean>(false);
  const [adminFilter, setAdminFilter] = useState<AdminFilter>("all");
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [bloqueiosExpediente, setBloqueiosExpediente] = useState<BloqueioExpediente[]>([]);
  const [isLoadingAppointments, setIsLoadingAppointments] = useState<boolean>(true);

  const loadExpediente = useCallback(async () => {
    try {
      const lista = await listarBloqueiosExpediente();
      setBloqueiosExpediente(lista);
    } catch (err) {
      console.error("Erro ao carregar bloqueios de expediente:", err);
    }
  }, []);

  const loadAllAppointments = useCallback(async () => {
    try {
      const data = await fetchAppointments();
      setAppointments(data);
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoadingAppointments(false);
    }
  }, []);

  useEffect(() => {
    loadAllAppointments();
    loadExpediente();

    if (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY) {
      return;
    }

    const channel = supabase
      .channel("appointments-and-expediente-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "appointments" },
        () => {
          loadAllAppointments();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "bloqueios_expediente" },
        () => {
          loadExpediente();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadAllAppointments, loadExpediente]);

  const activePayments = getActivePaymentMethods();

  // Sinal (PIX) de 20% do serviço selecionado — ver SHOP_CONFIG.deposit.
  const depositAmount = useMemo(() => calcDeposit(selectedService.price), [selectedService]);
  const depositRemainder = Math.max(0, selectedService.price - depositAmount);

  // Lembretes no WhatsApp (1 dia antes e 2h antes) e relatórios do dono.
  const reminders = useMemo(
    () => computeReminders(appointments),
    [appointments, reminderTick],
  );
  const reports = useMemo(
    () => ({
      noShow: noShowReport(appointments),
      barbers: barberPerformance(appointments),
      services: serviceSales(appointments),
      emptyDays: emptiestDays(appointments, bloqueiosExpediente, 7),
    }),
    [appointments, bloqueiosExpediente],
  );

  const disponibilidadeDia = useMemo(() => {
    return filtrarHorariosDaData(selectedDate, AVAILABLE_TIMES, bloqueiosExpediente);
  }, [selectedDate, bloqueiosExpediente]);

  const bookedTimesForSelectedSlot = useMemo(() => {
    const occupied = new Set<string>();
    for (const slot of AVAILABLE_TIMES) {
      if (hasSlotConflict(appointments, selectedDate, slot, selectedBarber)) {
        occupied.add(normalizeTimeSlot(slot));
      }
    }
    return occupied;
  }, [appointments, selectedDate, selectedBarber]);

  useEffect(() => {
    if (disponibilidadeDia.diaFechado) {
      setSelectedTime("");
      return;
    }

    const normalizedCurrent = normalizeTimeSlot(selectedTime);
    const isAllowedByExpediente = disponibilidadeDia.horariosPermitidos.some(
      (slot) => normalizeTimeSlot(slot) === normalizedCurrent
    );

    if (
      !selectedTime ||
      !isAllowedByExpediente ||
      bookedTimesForSelectedSlot.has(normalizedCurrent)
    ) {
      const nextFreeSlot = disponibilidadeDia.horariosPermitidos.find(
        (slot) => !bookedTimesForSelectedSlot.has(normalizeTimeSlot(slot))
      );
      setSelectedTime(nextFreeSlot ? normalizeTimeSlot(nextFreeSlot) : "");
    }
  }, [disponibilidadeDia, bookedTimesForSelectedSlot, selectedTime]);

  const stats = useMemo(() => {
    const now = new Date();

    const dayAppointments = appointments.filter((a) => isSameDay(a.date, now));
    const weekAppointments = appointments.filter((a) => isSameWeek(a.date, now));
    const monthAppointments = appointments.filter((a) => isSameMonth(a.date, now));

    return {
      dayCount: dayAppointments.length,
      dayRevenue: dayAppointments.reduce((sum, a) => sum + a.service.price, 0),
      weekCount: weekAppointments.length,
      weekRevenue: weekAppointments.reduce((sum, a) => sum + a.service.price, 0),
      monthCount: monthAppointments.length,
      monthRevenue: monthAppointments.reduce((sum, a) => sum + a.service.price, 0),
    };
  }, [appointments]);

  const filteredAppointments = useMemo(() => {
    const now = new Date();
    const list = appointments.filter((a) => {
      if (adminFilter === "day") return isSameDay(a.date, now);
      if (adminFilter === "week") return isSameWeek(a.date, now);
      if (adminFilter === "month") return isSameMonth(a.date, now);
      return true;
    });

    return [...list].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return normalizeTimeSlot(a.time).localeCompare(normalizeTimeSlot(b.time));
    });
  }, [appointments, adminFilter]);

  const handleCopyPix = () => {
    navigator.clipboard.writeText(SHOP_CONFIG.pix.key);
    setCopiedPix(true);
    setTimeout(() => setCopiedPix(false), 3000);
  };

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!clientName.trim() || !clientPhone.trim()) {
      alert("Por favor, preencha seu nome e WhatsApp.");
      return;
    }

    const normalizedSlot = normalizeTimeSlot(selectedTime);
    const allowedInExpediente =
      !disponibilidadeDia.diaFechado &&
      disponibilidadeDia.horariosPermitidos.some(
        (slot) => normalizeTimeSlot(slot) === normalizedSlot
      );

    if (!allowedInExpediente) {
      alert(
        disponibilidadeDia.motivoFechamento ||
          "Esse dia ou horário está indisponível no expediente."
      );
      return;
    }

    if (
      !normalizedSlot ||
      hasSlotConflict(appointments, selectedDate, normalizedSlot, selectedBarber)
    ) {
      alert(
        "Esse horário já foi reservado para este dia e barbeiro. Escolha outro horário disponível."
      );
      return;
    }

    const chosenPayment =
      activePayments.find((p) => p.id === paymentMethod)?.label || "Na Barbearia";

    setIsSubmitting(true);
    try {
      const created = await createAppointmentInDb({
        clientName: clientName.trim(),
        clientPhone: clientPhone.trim(),
        service: selectedService,
        barberName: selectedBarber,
        date: selectedDate,
        time: normalizedSlot,
        paymentMethod: chosenPayment,
        status: "Agendado",
        depositAmount,
        depositPaid: depositChoice === "paid",
        depositChoice,
      });

      setAppointments((prev) =>
        prev.some((item) => item.id === created.id) ? prev : [...prev, created]
      );
      setBookingSuccess(created);
      setClientName("");
      setClientPhone("");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Não foi possível confirmar o agendamento.";
      alert(message);
      await loadAllAppointments();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (id: string) => {
    const target = appointments.find((item) => item.id === id);
    if (!target) return;

    const nextStatus: "Agendado" | "Concluído" =
      target.status === "Agendado" ? "Concluído" : "Agendado";

    setAppointments((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: nextStatus } : item))
    );

    try {
      await updateAppointmentStatusInDb(id, nextStatus);
    } catch (err) {
      console.error(err);
      await loadAllAppointments();
    }
  };

  // Marcar falta: o agendamento fica no histórico como "Falta" (não é apagado),
  // para o relatório de faltas do painel conseguir calcular a taxa.
  const handleMarkNoShow = async (id: string) => {
    setAppointments((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: "Falta" as const } : item))
    );

    try {
      await updateAppointmentStatusInDb(id, "Falta");
    } catch (err) {
      console.error(err);
      await loadAllAppointments();
    }
  };

  // Envio automático do lembrete (só funciona com VITE_WHATSAPP_WEBHOOK_URL
  // configurado — ver REMINDERS.md). Sem ele, usa-se o botão manual (wa.me).
  const handleSendReminderAuto = async (reminderId: string) => {
    const reminder = reminders.find((r) => r.id === reminderId);
    if (!reminder) return;
    const result = await sendReminderViaWebhook(reminder, reminder.appointment);
    if (result.ok) {
      setReminderTick((t) => t + 1);
    } else if (result.reason === "not_configured") {
      alert(
        "Envio automático não configurado: falta ligar o número na API oficial do WhatsApp Business e configurar VITE_WHATSAPP_WEBHOOK_URL. Use o botão 'Enviar no WhatsApp' para enviar manualmente."
      );
    } else {
      alert(`Não consegui enviar o lembrete automaticamente (${result.reason}). Tente enviar manualmente no WhatsApp.`);
    }
  };

  const handleDeleteAppointment = async (id: string) => {
    setAppointments((prev) => prev.filter((item) => item.id !== id));

    try {
      await deleteAppointmentInDb(id);
    } catch (err) {
      console.error(err);
      await loadAllAppointments();
    }
  };

  const handleRefreshAppointments = async () => {
    setIsLoadingAppointments(true);
    await Promise.all([loadAllAppointments(), loadExpediente()]);
  };

  const handleSendBookingWhatsapp = (appt: Appointment) => {
    const msg =
      `Olá! Acabei de agendar na *${SHOP_CONFIG.shopName}*:\n\n` +
      `• *Cliente:* ${appt.clientName}\n` +
      `• *Serviço:* ${appt.service.name} (${formatBRL(appt.service.price)})\n` +
      `• *Profissional:* ${appt.barberName}\n` +
      `• *Data/Hora:* ${appt.date.split("-").reverse().join("/")} às ${appt.time}\n` +
      `• *Pagamento:* ${appt.paymentMethod}`;

    window.open(buildWhatsappUrl(msg), "_blank");
  };

  const handleSendDailySummary = () => {
    const totalRevenue = filteredAppointments.reduce((acc, item) => acc + item.service.price, 0);
    const listText = filteredAppointments
      .map(
        (a) =>
          `- ${a.date.split("-").reverse().join("/")} às ${a.time} | ${a.clientName} (${a.service.name} - ${formatBRL(a.service.price)})`
      )
      .join("\n");

    const filterLabel =
      adminFilter === "day"
        ? "DO DIA"
        : adminFilter === "week"
        ? "DA SEMANA"
        : adminFilter === "month"
        ? "DO MÊS"
        : "GERAL";

    const summary =
      `*RESUMO ${filterLabel} - ${SHOP_CONFIG.shopName.toUpperCase()}*\n\n` +
      `• *Clientes no Dia:* ${stats.dayCount} (${formatBRL(stats.dayRevenue)})\n` +
      `• *Clientes na Semana:* ${stats.weekCount} (${formatBRL(stats.weekRevenue)})\n` +
      `• *Clientes no Mês:* ${stats.monthCount} (${formatBRL(stats.monthRevenue)})\n` +
      `• *Total Filtrado:* ${filteredAppointments.length} (${formatBRL(totalRevenue)})\n\n` +
      `*Atendimentos:*\n${listText || "Nenhum agendamento no período."}`;

    window.open(buildWhatsappUrl(summary), "_blank");
  };

  const handleUnlockAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput === SHOP_CONFIG.adminPin) {
      setIsAdminUnlocked(true);
      setPinInput("");
    } else {
      alert("PIN incorreto!");
    }
  };

  return (
    <div className="min-h-screen bg-[#0D0F12] text-[#F5F6FB] pb-24 flex flex-col">
      {/* Cabeçalho */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-[#0D0F12]/90 border-b border-[#28303F] px-4 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div
            onClick={() => setActiveTab("home")}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <div className="w-10 h-10 rounded-xl bg-[#E5A93C] text-[#0D0F12] flex items-center justify-center font-bold">
              <Scissors className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-lg tracking-tight text-white leading-none">
                {SHOP_CONFIG.shopName}
              </h1>
              <p className="text-xs text-[#9CA3AF] mt-1">
                {SHOP_CONFIG.address.neighborhood} • {SHOP_CONFIG.address.city}
              </p>
            </div>
          </div>

          <div className="hidden sm:flex gap-2">
            <button
              onClick={() => setActiveTab("home")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                activeTab === "home"
                  ? "bg-[#1F2430] text-[#E5A93C]"
                  : "text-[#9CA3AF] hover:text-white"
              }`}
            >
              Início
            </button>
            <button
              onClick={() => {
                setBookingSuccess(null);
                setActiveTab("agendar");
              }}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                activeTab === "agendar"
                  ? "bg-[#E5A93C] text-[#0D0F12] font-bold"
                  : "text-[#9CA3AF] hover:text-white"
              }`}
            >
              Agendar Horário
            </button>
            <button
              onClick={() => setActiveTab("remarcar")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                activeTab === "remarcar"
                  ? "bg-[#1F2430] text-[#E5A93C]"
                  : "text-[#9CA3AF] hover:text-white"
              }`}
            >
              Remarcar
            </button>
            <button
              onClick={() => setActiveTab("admin")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                activeTab === "admin"
                  ? "bg-[#1F2430] text-[#E5A93C]"
                  : "text-[#9CA3AF] hover:text-white"
              }`}
            >
              Admin
            </button>
          </div>
        </div>
      </header>

      {/* Conteúdo Principal */}
      <main className="max-w-5xl w-full mx-auto px-4 pt-6 flex-1">
        {/* TELA INICIAL */}
        {activeTab === "home" && (
          <div className="space-y-8">
            <section className="relative overflow-hidden rounded-2xl border border-[#28303F] bg-[#161A22] p-6 sm:p-10">
              <div className="max-w-xl space-y-4">
                <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider bg-[#20200E] text-[#FCD34D] border border-[#E5A93C]/30">
                  Agendamento Online
                </span>
                <h2 className="text-3xl sm:text-4xl font-bold text-white leading-tight">
                  {SHOP_CONFIG.tagline}
                </h2>
                <p className="text-[#9CA3AF] text-sm sm:text-base">
                  Escolha seu serviço, selecione seu barbeiro preferido e garanta seu horário em menos de 1 minuto.
                </p>
                <div className="pt-2 flex flex-wrap gap-3">
                  <button
                    onClick={() => {
                      setBookingSuccess(null);
                      setActiveTab("agendar");
                    }}
                    className="bg-[#E5A93C] hover:bg-[#D99827] text-[#0D0F12] font-bold px-6 py-3.5 rounded-xl transition flex items-center gap-2 cursor-pointer"
                  >
                    <Calendar className="w-5 h-5" />
                    Agendar Agora
                  </button>
                  <a
                    href={buildWhatsappUrl(`Olá! Gostaria de tirar uma dúvida sobre a ${SHOP_CONFIG.shopName}.`)}
                    target="_blank"
                    rel="noreferrer"
                    className="bg-[#1F2430] hover:bg-[#28303F] text-white font-medium px-5 py-3.5 rounded-xl border border-[#28303F] transition flex items-center gap-2"
                  >
                    <Phone className="w-4 h-4 text-[#E5A93C]" />
                    {SHOP_CONFIG.contact.phoneDisplay}
                  </a>
                </div>
              </div>
            </section>

            {/* Catálogo de Serviços */}
            <section className="space-y-4">
              <h3 className="text-xl font-bold text-white">Nossos Serviços</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {SHOP_CONFIG.services.map((service) => (
                  <div
                    key={service.id}
                    onClick={() => {
                      setSelectedService(service);
                      setBookingSuccess(null);
                      setActiveTab("agendar");
                    }}
                    className="p-4 rounded-xl bg-[#161A22] border border-[#28303F] hover:border-[#E5A93C] transition cursor-pointer flex items-center justify-between"
                  >
                    <div>
                      <h4 className="font-semibold text-white">{service.name}</h4>
                      <span className="text-xs text-[#9CA3AF] flex items-center gap-1 mt-1">
                        <Clock className="w-3.5 h-3.5" /> {service.duration}
                      </span>
                    </div>
                    <span className="font-mono font-bold text-lg text-[#E5A93C]">
                      {formatBRL(service.price)}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Equipe */}
            <section className="space-y-4">
              <h3 className="text-xl font-bold text-white">Nossa Equipe</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {SHOP_CONFIG.barbers.map((barber: BarberItem) => (
                  <div
                    key={barber.id}
                    className="p-4 rounded-xl bg-[#161A22] border border-[#28303F] space-y-2"
                  >
                    <div className="w-10 h-10 rounded-full bg-[#1F2430] text-[#E5A93C] flex items-center justify-center font-bold">
                      {barber.name.charAt(0)}
                    </div>
                    <h4 className="font-semibold text-white">{barber.name}</h4>
                    <p className="text-xs text-[#9CA3AF]">{barber.specialty}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Endereço */}
            <section className="p-5 rounded-xl bg-[#161A22] border border-[#28303F] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <MapPin className="w-5 h-5 text-[#E5A93C] shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-white">Localização</h4>
                  <p className="text-sm text-[#9CA3AF]">
                    {SHOP_CONFIG.address.street} - {SHOP_CONFIG.address.neighborhood},{" "}
                    {SHOP_CONFIG.address.city}/{SHOP_CONFIG.address.state}
                  </p>
                </div>
              </div>
              <span className="text-xs text-[#9CA3AF]">07h às 19h40 (intervalos de 40 min)</span>
            </section>
          </div>
        )}

        {/* TELA DE AGENDAMENTO */}
        {activeTab === "agendar" && (
          <div className="max-w-xl mx-auto">
            {bookingSuccess ? (
              <div className="p-6 rounded-2xl bg-[#161A22] border border-[#10B981]/40 text-center space-y-5">
                <div className="w-14 h-14 rounded-full bg-[#064E3B] text-[#34D399] flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold text-white">Agendamento Confirmado!</h2>
                  <p className="text-sm text-[#9CA3AF] mt-1">
                    Seu horário foi reservado na {SHOP_CONFIG.shopName}.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-[#1F2430] text-left text-sm space-y-2 border border-[#28303F]">
                  <p>
                    <strong className="text-[#9CA3AF]">Cliente:</strong> {bookingSuccess.clientName}
                  </p>
                  <p>
                    <strong className="text-[#9CA3AF]">Serviço:</strong>{" "}
                    {bookingSuccess.service.name} ({formatBRL(bookingSuccess.service.price)})
                  </p>
                  <p>
                    <strong className="text-[#9CA3AF]">Barbeiro:</strong>{" "}
                    {bookingSuccess.barberName}
                  </p>
                  <p>
                    <strong className="text-[#9CA3AF]">Data e Hora:</strong>{" "}
                    {bookingSuccess.date.split("-").reverse().join("/")} às {bookingSuccess.time}
                  </p>
                  <p>
                    <strong className="text-[#9CA3AF]">Pagamento:</strong>{" "}
                    {bookingSuccess.paymentMethod}
                  </p>
                  {bookingSuccess.depositAmount !== undefined && bookingSuccess.depositAmount > 0 && (
                    <p>
                      <strong className="text-[#9CA3AF]">Sinal (PIX):</strong>{" "}
                      {formatBRL(bookingSuccess.depositAmount)} —{" "}
                      {bookingSuccess.depositPaid
                        ? "pago (a conferir o comprovante)"
                        : `a pagar no local (restante: ${formatBRL(
                            Math.max(0, bookingSuccess.service.price - bookingSuccess.depositAmount),
                          )})`}
                    </p>
                  )}
                </div>

                {paymentMethod === "pix" && SHOP_CONFIG.pix.enabled && (
                  <div className="p-4 rounded-xl bg-[#20200E] border border-[#E5A93C]/40 space-y-3">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#FCD34D]">
                      Chave PIX ({SHOP_CONFIG.pix.keyType})
                    </p>
                    <p className="font-mono text-base font-bold text-white break-all">
                      {SHOP_CONFIG.pix.key}
                    </p>
                    <button
                      onClick={handleCopyPix}
                      className="w-full py-2.5 px-4 rounded-lg bg-[#E5A93C] text-[#0D0F12] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Copy className="w-4 h-4" />
                      {copiedPix ? "Chave PIX Copiada!" : "Copiar Chave PIX"}
                    </button>
                  </div>
                )}

                <button
                  onClick={() => handleSendBookingWhatsapp(bookingSuccess)}
                  className="w-full py-3.5 px-4 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-black font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  Enviar Comprovante no WhatsApp
                </button>
              </div>
            ) : (
              <form onSubmit={handleConfirmBooking} className="space-y-6">
                <h2 className="text-2xl font-bold text-white">Agendar Horário</h2>

                {/* Passo 1: Serviço */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                    1. Escolha o Serviço
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    {SHOP_CONFIG.services.map((srv) => (
                      <button
                        type="button"
                        key={srv.id}
                        onClick={() => setSelectedService(srv)}
                        className={`p-3.5 rounded-xl border text-left flex justify-between items-center transition cursor-pointer ${
                          selectedService.id === srv.id
                            ? "bg-[#1F2430] border-[#E5A93C] text-white"
                            : "bg-[#161A22] border-[#28303F] text-[#9CA3AF]"
                        }`}
                      >
                        <span className="font-medium text-white">{srv.name}</span>
                        <span className="font-mono font-bold text-[#E5A93C]">
                          {formatBRL(srv.price)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Passo 2: Barbeiro */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                    2. Escolha o Barbeiro
                  </label>
                  <select
                    value={selectedBarber}
                    onChange={(e) => setSelectedBarber(e.target.value)}
                    className="w-full p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-white focus:border-[#E5A93C] outline-none"
                  >
                    <option value="Qualquer Barbeiro Disponível">
                      Qualquer Barbeiro Disponível
                    </option>
                    {SHOP_CONFIG.barbers.map((b) => (
                      <option key={b.id} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Passo 3: Data e Hora */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                      3. Data e Horário (A cada 40 min)
                    </label>
                    <span className="text-[11px] text-[#9CA3AF]">
                      Horários ocupados ou bloqueados ficam indisponíveis
                    </span>
                  </div>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-white focus:border-[#E5A93C] outline-none"
                  />

                  {disponibilidadeDia.diaFechado ? (
                    <div className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]">
                      <p className="font-semibold text-white">Sem atendimento nesta data</p>
                      {disponibilidadeDia.motivoFechamento && (
                        <p className="text-xs mt-1">{disponibilidadeDia.motivoFechamento}</p>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                      {disponibilidadeDia.horariosPermitidos.map((time) => {
                        const normalizedSlot = normalizeTimeSlot(time);
                        const isBooked = bookedTimesForSelectedSlot.has(normalizedSlot);
                        const isSelected =
                          normalizeTimeSlot(selectedTime) === normalizedSlot && !isBooked;

                        return (
                          <button
                            type="button"
                            key={time}
                            disabled={isBooked}
                            onClick={() => setSelectedTime(normalizedSlot)}
                            title={isBooked ? "Horário já reservado" : `Reservar às ${normalizedSlot}`}
                            className={`py-2.5 px-2 rounded-lg font-mono text-xs sm:text-sm font-semibold border transition flex flex-col items-center justify-center ${
                              isBooked
                                ? "bg-[#12151B] text-[#525A6B] border-[#222834] line-through cursor-not-allowed opacity-60"
                                : isSelected
                                ? "bg-[#E5A93C] text-[#0D0F12] border-[#E5A93C] cursor-pointer"
                                : "bg-[#161A22] text-white border-[#28303F] hover:border-[#E5A93C]/50 cursor-pointer"
                            }`}
                          >
                            <span>{normalizedSlot}</span>
                            {isBooked && (
                              <span className="text-[10px] font-sans no-underline text-[#EF4444]/80 mt-0.5">
                                Ocupado
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Passo 4: Sinal (PIX) — 20% para garantir o horário */}
                {depositAmount > 0 && (
                  <div className="space-y-3">
                    <label className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                      4. Sinal (PIX) — {formatBRL(depositAmount)} para garantir seu horário
                    </label>
                    <div className="p-4 rounded-xl bg-[#20200E] border border-[#E5A93C]/40 space-y-2 text-sm">
                      <p className="text-white">
                        Sinal: <strong className="text-[#E5A93C]">{formatBRL(depositAmount)}</strong>
                        {" "}• Restante no local: <strong>{formatBRL(depositRemainder)}</strong>
                      </p>
                      <p className="text-[#9CA3AF]">
                        Total do serviço: {formatBRL(selectedService.price)}. O sinal é pago via PIX
                        com a chave abaixo; o restante é pago na barbearia.
                      </p>
                      {SHOP_CONFIG.pix.enabled && (
                        <p className="text-[#9CA3AF]">
                          Chave PIX ({SHOP_CONFIG.pix.keyType}):{" "}
                          <span className="font-mono font-bold text-white break-all">
                            {SHOP_CONFIG.pix.key}
                          </span>{" "}
                          — {SHOP_CONFIG.pix.beneficiaryName}
                        </p>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setDepositChoice("paid")}
                        className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                          depositChoice === "paid"
                            ? "bg-[#1F2430] border-[#E5A93C]"
                            : "bg-[#161A22] border-[#28303F]"
                        }`}
                      >
                        <span className="font-semibold text-white text-sm">Já paguei o sinal</span>
                        <span className="block text-xs text-[#9CA3AF] mt-1">
                          Paguei {formatBRL(depositAmount)} via PIX
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDepositChoice("pay_at_shop")}
                        className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                          depositChoice === "pay_at_shop"
                            ? "bg-[#1F2430] border-[#E5A93C]"
                            : "bg-[#161A22] border-[#28303F]"
                        }`}
                      >
                        <span className="font-semibold text-white text-sm">Vou pagar no local</span>
                        <span className="block text-xs text-[#9CA3AF] mt-1">
                          Pago o sinal junto, na barbearia
                        </span>
                      </button>
                    </div>
                    <p className="text-xs text-[#9CA3AF]">
                      O pagamento do sinal não é confirmado automaticamente pelo app — o barbeiro
                      confere o comprovante no WhatsApp.
                    </p>
                  </div>
                )}

                {/* Passo 5: Dados e Pagamento */}
                <div className="space-y-3">
                  <label className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                    5. Seus Dados e Pagamento
                  </label>
                  <input
                    type="text"
                    placeholder="Seu nome completo"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    required
                    className="w-full p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-white placeholder-[#9CA3AF] focus:border-[#E5A93C] outline-none"
                  />
                  <input
                    type="tel"
                    placeholder="Seu WhatsApp (Ex: 38 99999-8888)"
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    required
                    className="w-full p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-white placeholder-[#9CA3AF] focus:border-[#E5A93C] outline-none"
                  />

                  <div className="space-y-2 pt-2">
                    {activePayments.map((method) => (
                      <button
                        type="button"
                        key={method.id}
                        onClick={() => setPaymentMethod(method.id)}
                        className={`w-full p-3.5 rounded-xl border text-left transition cursor-pointer ${
                          paymentMethod === method.id
                            ? "bg-[#1F2430] border-[#E5A93C]"
                            : "bg-[#161A22] border-[#28303F]"
                        }`}
                      >
                        <div className="flex items-center gap-2 font-semibold text-white">
                          <CreditCard className="w-4 h-4 text-[#E5A93C]" />
                          {method.label}
                        </div>
                        <p className="text-xs text-[#9CA3AF] mt-1">{method.description}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!selectedTime || isSubmitting || disponibilidadeDia.diaFechado}
                  className="w-full py-4 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] disabled:opacity-50 disabled:cursor-not-allowed text-[#0D0F12] font-bold text-base transition cursor-pointer"
                >
                  {isSubmitting
                    ? "Reservando horário..."
                    : disponibilidadeDia.diaFechado
                    ? "Sem atendimento nesta data"
                    : selectedTime
                    ? `Confirmar Agendamento (${selectedTime}) • ${formatBRL(selectedService.price)}`
                    : "Sem horários disponíveis nesta data"}
                </button>
              </form>
            )}
          </div>
        )}

        {/* TELA DE REMARCAR */}
        {activeTab === "remarcar" && (
          <div className="max-w-xl mx-auto">
            <RescheduleFlow
              appointments={appointments}
              bloqueios={bloqueiosExpediente}
              onRescheduled={loadAllAppointments}
            />
          </div>
        )}

        {/* PAINEL ADMIN DO DONO */}
        {activeTab === "admin" && (
          <div className="max-w-4xl mx-auto">
            {!isAdminUnlocked ? (
              <form
                onSubmit={handleUnlockAdmin}
                className="max-w-sm mx-auto p-6 rounded-2xl bg-[#161A22] border border-[#28303F] text-center space-y-4"
              >
                <div className="w-12 h-12 rounded-full bg-[#1F2430] text-[#E5A93C] flex items-center justify-center mx-auto">
                  <Lock className="w-6 h-6" />
                </div>
                <h2 className="text-xl font-bold text-white">Painel do Proprietário</h2>
                <p className="text-xs text-[#9CA3AF]">
                  Digite o PIN de acesso
                </p>
                <input
                  type="password"
                  maxLength={6}
                  placeholder="****"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  className="w-full p-3 text-center font-mono text-2xl tracking-widest rounded-xl bg-[#0D0F12] border border-[#28303F] text-white outline-none focus:border-[#E5A93C]"
                />
                <button
                  type="submit"
                  className="w-full py-3 rounded-xl bg-[#E5A93C] text-[#0D0F12] font-bold cursor-pointer"
                >
                  Entrar no Painel
                </button>
              </form>
            ) : (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-2xl font-bold text-white">Gestão • {SHOP_CONFIG.shopName}</h2>
                    <p className="text-xs text-[#9CA3AF]">
                      Registro de clientes por dia, semana e mês • Sincronizado em tempo real
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleRefreshAppointments}
                      className="bg-[#1F2430] hover:bg-[#28303F] text-[#9CA3AF] hover:text-white font-semibold px-3.5 py-2.5 rounded-xl text-xs border border-[#28303F] flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {isLoadingAppointments ? "Atualizando..." : "Atualizar Agenda"}
                    </button>
                    <button
                      type="button"
                      onClick={handleSendDailySummary}
                      className="bg-[#25D366] hover:bg-[#20bd5a] text-black font-bold px-4 py-2.5 rounded-xl text-sm flex items-center gap-2 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      Enviar Resumo no WhatsApp
                    </button>
                  </div>
                </div>

                {/* Controle Rápido de Folgas, Sair Mais Cedo e Dias Fixos */}
                <GestaoExpedienteAdmin onAtualizado={loadExpediente} />

                {/* Contadores por Dia, Semana e Mês */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-[#161A22] border border-[#28303F]">
                    <span className="text-xs text-[#9CA3AF] uppercase tracking-wider">
                      Clientes no Dia
                    </span>
                    <p className="text-3xl font-bold text-white mt-1">{stats.dayCount}</p>
                    <p className="text-xs font-mono text-[#E5A93C] mt-1">
                      {formatBRL(stats.dayRevenue)}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-[#161A22] border border-[#28303F]">
                    <span className="text-xs text-[#9CA3AF] uppercase tracking-wider">
                      Clientes na Semana
                    </span>
                    <p className="text-3xl font-bold text-white mt-1">{stats.weekCount}</p>
                    <p className="text-xs font-mono text-[#E5A93C] mt-1">
                      {formatBRL(stats.weekRevenue)}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-[#161A22] border border-[#28303F]">
                    <span className="text-xs text-[#9CA3AF] uppercase tracking-wider">
                      Clientes no Mês
                    </span>
                    <p className="text-3xl font-bold text-white mt-1">{stats.monthCount}</p>
                    <p className="text-xs font-mono text-[#E5A93C] mt-1">
                      {formatBRL(stats.monthRevenue)}
                    </p>
                  </div>
                </div>

                {/* Relatórios do dono */}
                <section className="p-5 rounded-2xl bg-[#161A22] border border-[#28303F] space-y-4">
                  <h3 className="font-semibold text-white">Relatórios</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                    <div className="p-3 rounded-xl bg-[#1F2430] border border-[#28303F]">
                      <span className="text-xs text-[#9CA3AF] uppercase tracking-wider">Faltas</span>
                      <p className="text-2xl font-bold text-white mt-1">
                        {reports.noShow.faltas}{" "}
                        <span className="text-sm text-[#9CA3AF]">
                          de {reports.noShow.total} ({Math.round(reports.noShow.missedRate * 100)}%)
                        </span>
                      </p>
                      <p className="text-xs text-[#9CA3AF] mt-1">
                        {reports.noShow.concluidos} concluídos. Marque “Falta” na tabela quando o
                        cliente não aparecer — cancelamentos apagados não entram no histórico.
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#1F2430] border border-[#28303F]">
                      <span className="text-xs text-[#9CA3AF] uppercase tracking-wider">
                        Barbeiro com mais atendimentos
                      </span>
                      {reports.barbers.length === 0 ? (
                        <p className="text-sm text-[#9CA3AF] mt-2">Sem atendimentos ainda.</p>
                      ) : (
                        <div className="mt-1 space-y-1">
                          {reports.barbers.map((b) => (
                            <p key={b.barberName} className="text-white">
                              {b.barberName} — {b.count} atendimento{b.count === 1 ? "" : "s"} (
                              {formatBRL(b.revenue)})
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="p-3 rounded-xl bg-[#1F2430] border border-[#28303F]">
                      <span className="text-xs text-[#9CA3AF] uppercase tracking-wider">
                        Serviço mais vendido
                      </span>
                      {reports.services.length === 0 ? (
                        <p className="text-sm text-[#9CA3AF] mt-2">Sem atendimentos ainda.</p>
                      ) : (
                        <div className="mt-1 space-y-1">
                          {reports.services.map((s) => (
                            <p key={s.serviceName} className="text-white">
                              {s.serviceName} — {s.count}x ({formatBRL(s.revenue)})
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-[#9CA3AF] uppercase tracking-wider">
                      Dias mais vazios (próximos 7 dias)
                    </span>
                    {reports.emptyDays.length === 0 ? (
                      <p className="text-sm text-[#9CA3AF] mt-1">
                        Nenhum dia com horários livres nos próximos 7 dias.
                      </p>
                    ) : (
                      <ul className="mt-1 space-y-1 text-sm">
                        {reports.emptyDays.slice(0, 3).map((d) => (
                          <li key={d.date} className="text-white">
                            {d.date.split("-").reverse().join("/")} — {d.freeSlots} de{" "}
                            {d.totalSlots} horários livres ({d.bookedSlots} reservado
                            {d.bookedSlots === 1 ? "" : "s"})
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>

                {/* Lembretes no WhatsApp */}
                <section className="p-5 rounded-2xl bg-[#161A22] border border-[#28303F] space-y-3">
                  <h3 className="font-semibold text-white">Lembretes no WhatsApp</h3>
                  <p className="text-xs text-[#9CA3AF]">
                    1 dia antes e 2 horas antes de cada agendamento. O envio automático precisa da
                    API oficial do WhatsApp Business (ver REMINDERS.md) — sem ela, use o botão
                    manual, que abre a conversa com a mensagem pronta.
                  </p>
                  {reminders.length === 0 ? (
                    <p className="text-sm text-[#9CA3AF]">
                      Nenhum lembrete para agendamentos futuros.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {reminders.slice(0, 20).map((r) => (
                        <li
                          key={r.id}
                          className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#1F2430] border border-[#28303F] text-sm"
                        >
                          <div>
                            <p className="text-white font-semibold">
                              {r.appointment.clientName} — {r.appointment.service.name} com{" "}
                              {r.appointment.barberName}
                            </p>
                            <p className="text-xs text-[#9CA3AF]">
                              {r.appointment.date.split("-").reverse().join("/")} às{" "}
                              {r.appointment.time} • {reminderLabel(r.kind)} • vence{" "}
                              {new Date(r.dueAt).toLocaleString("pt-BR")} •{" "}
                              {r.sent ? "Enviado" : "Pendente"}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                window.open(r.waUrl, "_blank");
                                markReminderSent(r.id);
                                setReminderTick((t) => t + 1);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#25D366] text-black text-xs font-bold cursor-pointer"
                            >
                              Enviar no WhatsApp
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSendReminderAuto(r.id)}
                              className="px-3 py-1.5 rounded-lg bg-[#1F2430] border border-[#28303F] text-xs font-semibold text-[#9CA3AF] hover:text-white cursor-pointer"
                            >
                              Enviar automático
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {/* Filtros da Tabela */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-white">Registro Detalhado de Atendimentos</h3>
                  <div className="flex flex-wrap gap-1.5 bg-[#161A22] p-1 rounded-xl border border-[#28303F]">
                    {(
                      [
                        { id: "all", label: "Todos" },
                        { id: "day", label: "Hoje" },
                        { id: "week", label: "Semana" },
                        { id: "month", label: "Mês" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setAdminFilter(tab.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          adminFilter === tab.id
                            ? "bg-[#E5A93C] text-[#0D0F12]"
                            : "text-[#9CA3AF] hover:text-white"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tabela: Cliente, Tipo de Corte, Valor, Horário */}
                <div className="overflow-x-auto rounded-2xl bg-[#161A22] border border-[#28303F]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#28303F] bg-[#1F2430]/70 text-xs uppercase tracking-wider text-[#9CA3AF]">
                        <th className="py-3.5 px-4">Cliente</th>
                        <th className="py-3.5 px-4">Tipo de Corte</th>
                        <th className="py-3.5 px-4">Valor</th>
                        <th className="py-3.5 px-4">Horário</th>
                        <th className="py-3.5 px-4 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#28303F] text-sm">
                      {filteredAppointments.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 px-4 text-center text-[#9CA3AF]">
                            Nenhum agendamento encontrado para este período.
                          </td>
                        </tr>
                      ) : (
                        filteredAppointments.map((item) => (
                          <tr key={item.id} className="hover:bg-[#1F2430]/40 transition">
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-white">{item.clientName}</div>
                              <div className="text-xs text-[#9CA3AF]">{item.clientPhone}</div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="text-white">{item.service.name}</div>
                              <div className="text-xs text-[#9CA3AF]">{item.barberName}</div>
                            </td>
                            <td className="py-3.5 px-4 font-mono font-bold text-[#E5A93C]">
                              {formatBRL(item.service.price)}
                              {item.depositAmount !== undefined && item.depositAmount > 0 && (
                                <div className="text-[11px] font-sans font-normal text-[#9CA3AF]">
                                  Sinal {formatBRL(item.depositAmount)} —{" "}
                                  {item.depositPaid ? "pago" : "a pagar no local"}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-white">
                              <div>{item.time}</div>
                              <div className="text-xs text-[#9CA3AF]">
                                {item.date.split("-").reverse().join("/")}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleToggleStatus(item.id)}
                                  title={
                                    item.status === "Concluído"
                                      ? "Marcar como Agendado"
                                      : "Marcar como Concluído"
                                  }
                                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border cursor-pointer ${
                                    item.status === "Concluído"
                                      ? "bg-[#064E3B]/60 text-[#34D399] border-[#10B981]/40"
                                      : "bg-[#1F2430] text-[#E5A93C] border-[#28303F]"
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  {item.status}
                                </button>
                                {item.status !== "Falta" && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMarkNoShow(item.id)}
                                    title="Marcar como falta (o agendamento fica no histórico para o relatório)"
                                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#1F2430] text-[#FCA5A5] border border-[#28303F] cursor-pointer"
                                  >
                                    Falta
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAppointment(item.id)}
                                  title="Cancelar/Remover agendamento (libera o horário)"
                                  className="p-1.5 rounded-lg bg-[#1F2430] hover:bg-[#3B151A] text-[#9CA3AF] hover:text-[#F87171] border border-[#28303F] transition cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Rodapé com Autoria */}
      <footer className="max-w-5xl w-full mx-auto px-4 pt-10 pb-4 text-center text-xs text-[#9CA3AF]">
        <p>
          {SHOP_CONFIG.shopName} • Desenvolvido por{" "}
          <span className="text-[#E5A93C] font-semibold">{SHOP_CONFIG.author}</span>
        </p>
      </footer>

      {/* Barra Fixa Mobile */}
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-[#161A22]/95 backdrop-blur-md border-t border-[#28303F] p-2.5 flex justify-around sm:hidden">
        <button
          onClick={() => setActiveTab("home")}
          className={`flex flex-col items-center text-xs gap-1 ${
            activeTab === "home" ? "text-[#E5A93C]" : "text-[#9CA3AF]"
          }`}
        >
          <Scissors className="w-5 h-5" />
          Início
        </button>
        <button
          onClick={() => {
            setBookingSuccess(null);
            setActiveTab("agendar");
          }}
          className={`flex flex-col items-center text-xs gap-1 ${
            activeTab === "agendar" ? "text-[#E5A93C]" : "text-[#9CA3AF]"
          }`}
        >
          <Calendar className="w-5 h-5" />
          Agendar
        </button>
        <button
          onClick={() => setActiveTab("remarcar")}
          className={`flex flex-col items-center text-xs gap-1 ${
            activeTab === "remarcar" ? "text-[#E5A93C]" : "text-[#9CA3AF]"
          }`}
        >
          <Calendar className="w-5 h-5" />
          Remarcar
        </button>
        <button
          onClick={() => setActiveTab("admin")}
          className={`flex flex-col items-center text-xs gap-1 ${
            activeTab === "admin" ? "text-[#E5A93C]" : "text-[#9CA3AF]"
          }`}
        >
          <ShieldCheck className="w-5 h-5" />
          Admin
        </button>
      </nav>
    </div>
  );
}

export default App;