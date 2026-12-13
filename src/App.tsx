import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Scissors,
  MapPin,
  Phone,
  Calendar,
  Clock,
  CheckCircle2,
  Copy,
  Send,
  CreditCard,
  ShieldCheck,
  Trash2,
  Check,
  RotateCcw,
} from "lucide-react";
import {
  SHOP_CONFIG,
  addMinutesToTime,
  depositPlan,
  generateSlotsForDate,
  nextOpenDateISO,
  normalizeTimeSlot,
  formatBRL,
  getActivePaymentMethods,
  buildWhatsappUrl,
  calcDeposit,
  durationMinutes,
  isValidBrPhone,
  filledConfigValue,
  getMissingRequiredConfigFields,
  scheduleLabel,
} from "./config/shopConfig";
import type {
  ServiceItem,
  BarberItem,
  DepositChoiceUI,
  PaymentMethodId,
} from "./config/shopConfig";
import {
  BOOKING_UNAVAILABLE_MESSAGE,
  isBookingBlockedInProduction,
  isSupabaseConfigured,
  supabase,
} from "./lib/supabaseClient";
import {
  fetchBusySlots,
  fetchOwnerAppointments,
  createAppointmentInDb,
  updateAppointmentStatusInDb,
  cancelAppointmentAsOwner,
  confirmDepositAsOwner,
  regenerateManageCodeAsOwner,
  clearSensitiveLocalData,
  isSlotOccupied,
} from "./services/appointmentsService";
import type { Appointment, BusySlot } from "./services/appointmentsService";
import {
  listarBloqueiosPublicos,
  filtrarHorariosDaData,
} from "./lib/expediente";
import type { BloqueioExpediente } from "./lib/expediente";
import { GestaoExpedienteAdmin } from "./components/GestaoExpedienteAdmin";
import { OwnerLogin, clearTestLoginSession, type OwnerAuthMode } from "./components/OwnerLogin";
import { RescheduleFlow } from "./components/RescheduleFlow";
import {
  computeReminders,
  markReminderSent,
  reminderLabel,
} from "./data/reminders";
import { LegalDialog, type LegalDoc } from "./components/LegalTexts";
import {
  barberPerformance,
  countByStatus,
  emptiestDays,
  isRevenueAppointment,
  noShowReport,
  revenueTotal,
  serviceSales,
} from "./data/reports";

type AdminFilter = "day" | "week" | "month" | "all";


function getLocalDateISO(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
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
  const [selectedDate, setSelectedDate] = useState<string>(() => nextOpenDateISO(getLocalDateISO(0)));
  const [selectedTime, setSelectedTime] = useState<string>("");
  const [clientName, setClientName] = useState<string>("");
  const [clientPhone, setClientPhone] = useState<string>("");
  // Forma de pagar no local: restante (com sinal) ou total cheio (sem sinal).
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>("cash_at_shop");
  const [bookingSuccess, setBookingSuccess] = useState<Appointment | null>(null);
  const [copiedPix, setCopiedPix] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  // Sinal OPCIONAL: reserva primeiro; "pix_after_booking" paga o sinal via
  // PIX na tela de confirmação, "pay_at_shop" paga o total cheio no local.
  const [depositChoice, setDepositChoice] = useState<DepositChoiceUI>("pay_at_shop");
  const [privacyAck, setPrivacyAck] = useState<boolean>(false);
  const [bookingError, setBookingError] = useState<string>("");
  useEffect(() => {
    if (bookingError) document.getElementById("booking-error-confirm")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [bookingError]);
  const [legalDoc, setLegalDoc] = useState<LegalDoc | null>(null);
  const [ownerError, setOwnerError] = useState<string>("");
  const [ownerNotice, setOwnerNotice] = useState<string>("");
  // Contador só para redesenhar a lista de lembretes quando um é marcado como enviado.
  const [reminderTick, setReminderTick] = useState(0);

  // Estados do Painel Admin, Expediente e Agenda Compartilhada
  const [ownerEmail, setOwnerEmail] = useState<string | null>(null);
  const [ownerAuthMode, setOwnerAuthMode] = useState<OwnerAuthMode | null>(null);
  const isAdminUnlocked = ownerAuthMode !== null;
  const [adminFilter, setAdminFilter] = useState<AdminFilter>("all");
  // appointments = agenda do painel (dono real ou demo local). Visitante
  // NUNCA recebe esta lista: só busySlots (data/hora/barbeiro/duração).
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [busySlots, setBusySlots] = useState<BusySlot[]>([]);
  const [bloqueiosExpediente, setBloqueiosExpediente] = useState<BloqueioExpediente[]>([]);
  const [isLoadingAppointments, setIsLoadingAppointments] = useState<boolean>(true);
  // Ocupação+expediente: sem carregar (ou com erro) NÃO oferta horário,
  // para não reservar em cima de horário ocupado/bloqueado sem saber.
  const [availabilityStatus, setAvailabilityStatus] = useState<"loading" | "ready" | "error">(
    isBookingBlockedInProduction ? "error" : "loading",
  );
  const [loginNotice, setLoginNotice] = useState<string>("");
  const [pendingCancel, setPendingCancel] = useState<Appointment | null>(null);
  const lastOwnerActivityRef = useRef<number>(Date.now());

  /** Ocupação + expediente juntos; erro vira estado visível com retry. */
  const loadAvailability = useCallback(async () => {
    if (isBookingBlockedInProduction) {
      setAvailabilityStatus("error");
      setIsLoadingAppointments(false);
      return;
    }
    setAvailabilityStatus("loading");
    try {
      const [busy, blocks] = await Promise.all([
        fetchBusySlots(),
        listarBloqueiosPublicos(),
      ]);
      setBusySlots(busy);
      setBloqueiosExpediente(blocks);
      setAvailabilityStatus("ready");
    } catch {
      setAvailabilityStatus("error");
    } finally {
      setIsLoadingAppointments(false);
    }
  }, []);

  const loadOwnerAppointments = useCallback(async () => {
    try {
      setAppointments(await fetchOwnerAppointments());
    } catch {
      setOwnerError("Não consegui carregar a agenda do painel agora.");
    } finally {
      setIsLoadingAppointments(false);
    }
  }, []);

  // Visitante: só ocupação pública + expediente público. Sem Realtime da
  // tabela de agendamentos (entregaria dados pessoais a qualquer assinante).
  useEffect(() => {
    void loadAvailability();
    document.title = `${SHOP_CONFIG.shopName} — Agendamento Online`;
    const setMeta = (selector: string, content: string) =>
      document.querySelector(selector)?.setAttribute("content", content);
    setMeta(
      'meta[name="description"]',
      `Agende seu horário na ${SHOP_CONFIG.shopName}, em ${SHOP_CONFIG.address.city}/${SHOP_CONFIG.address.state}: ${SHOP_CONFIG.brand.description}`,
    );
    setMeta('meta[name="author"]', SHOP_CONFIG.author);
    setMeta('meta[name="apple-mobile-web-app-title"]', SHOP_CONFIG.brand.shortName);
  }, [loadAvailability]);

  // Trocar de aba sempre começa do topo (título não fica sob o header).
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [activeTab]);

  // Painel: agenda completa só após login (real = banco via RLS;
  // demonstração = apenas dados locais deste aparelho).
  useEffect(() => {
    if (ownerAuthMode) void loadOwnerAppointments();
  }, [ownerAuthMode, loadOwnerAppointments]);

  const activePayments = getActivePaymentMethods();

  // Sinal opcional (config) e quanto sobra/total no local, alinhados.
  const plan = useMemo(
    () => depositPlan(selectedService.price, depositChoice),
    [selectedService, depositChoice],
  );
  const depositAmount = Math.min(selectedService.price, calcDeposit(selectedService.price));
  const depositRemainder = plan.dueAtShop;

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

  const slotsForSelectedDay = useMemo(
    () => generateSlotsForDate(selectedDate, durationMinutes(selectedService.duration)),
    [selectedDate, selectedService],
  );
  const disponibilidadeDia = useMemo(() => {
    return filtrarHorariosDaData(selectedDate, slotsForSelectedDay, bloqueiosExpediente);
  }, [selectedDate, slotsForSelectedDay, bloqueiosExpediente]);

  const bookedTimesForSelectedSlot = useMemo(() => {
    const occupied = new Set<string>();
    for (const slot of slotsForSelectedDay) {
      if (
        isSlotOccupied(
          busySlots,
          selectedDate,
          slot,
          selectedBarber,
          durationMinutes(selectedService.duration),
        )
      ) {
        occupied.add(normalizeTimeSlot(slot));
      }
    }
    return occupied;
  }, [busySlots, selectedDate, selectedBarber, selectedService, slotsForSelectedDay]);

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

    const active = appointments.filter(isRevenueAppointment);
    const dayAppointments = active.filter((a) => isSameDay(a.date, now));
    const weekAppointments = active.filter((a) => isSameWeek(a.date, now));
    const monthAppointments = active.filter((a) => isSameMonth(a.date, now));

    return {
      dayCount: dayAppointments.length,
      dayRevenue: revenueTotal(dayAppointments),
      weekCount: weekAppointments.length,
      weekRevenue: revenueTotal(weekAppointments),
      monthCount: monthAppointments.length,
      monthRevenue: revenueTotal(monthAppointments),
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
    setBookingError("");
    if (isBookingBlockedInProduction) {
      setBookingError(BOOKING_UNAVAILABLE_MESSAGE);
      return;
    }
    if (availabilityStatus !== "ready") {
      setBookingError(
        availabilityStatus === "loading"
          ? "Carregando os horários ocupados. Aguarde um instante e confirme de novo."
          : "Não consegui carregar os horários ocupados. Toque em tentar de novo antes de reservar.",
      );
      return;
    }

    if (clientName.trim().length < 2 || clientName.trim().length > 80) {
      setBookingError("Informe seu nome (2 a 80 caracteres).");
      return;
    }
    if (!isValidBrPhone(clientPhone)) {
      setBookingError("Informe um WhatsApp válido com DDD.");
      return;
    }
    if (!privacyAck) {
      setBookingError(
        "Leia e aceite a Política de Privacidade, os Termos de Uso e as regras de sinal/cancelamento/reembolso para continuar.",
      );
      return;
    }

    const normalizedSlot = normalizeTimeSlot(selectedTime);
    const allowedInExpediente =
      !disponibilidadeDia.diaFechado &&
      disponibilidadeDia.horariosPermitidos.some(
        (slot) => normalizeTimeSlot(slot) === normalizedSlot
      );

    if (!allowedInExpediente) {
      setBookingError("Esse dia ou horário está indisponível no expediente.");
      return;
    }

    if (
      !normalizedSlot ||
      isSlotOccupied(
        busySlots,
        selectedDate,
        normalizedSlot,
        selectedBarber,
        durationMinutes(selectedService.duration),
      )
    ) {
      setBookingError(
        "Esse horário já foi reservado para este dia e barbeiro. Escolha outro horário disponível.",
      );
      return;
    }

    // RPC aceita o ID (pix/cash_at_shop/card_at_shop), não o rótulo de tela.
    const chosenPayment = paymentMethod;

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
        // RPC: "paid" = sinal opcional a pagar/conferir DEPOIS da reserva
        // (nasce pendente_conferencia); "pay_at_shop" = total cheio no local.
        depositChoice:
          depositAmount > 0 && SHOP_CONFIG.pix.enabled && depositChoice === "pix_after_booking"
            ? "paid"
            : "pay_at_shop",
      });

      setBusySlots((prev) => [
        ...prev,
        {
          date: created.date,
          time: created.time,
          barberName: created.barberName,
          durationMinutes: durationMinutes(created.service.duration),
        },
      ]);
      setBookingSuccess(created);
      setClientName("");
      setClientPhone("");
      setPrivacyAck(false);
    } catch (err) {
      setBookingError(
        err instanceof Error ? err.message : "Não foi possível reservar o horário.",
      );
      await loadAvailability();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (id: string) => {
    const target = appointments.find((item) => item.id === id);
    if (!target || target.status === "Cancelado") return;
    const nextStatus: "Agendado" | "Concluído" =
      target.status === "Agendado" ? "Concluído" : "Agendado";
    setOwnerError("");
    try {
      await updateAppointmentStatusInDb(id, nextStatus);
      await loadOwnerAppointments();
    } catch (err) {
      setOwnerError(err instanceof Error ? err.message : "Não consegui atualizar o status.");
    }
  };

  const handleMarkNoShow = async (id: string) => {
    setOwnerError("");
    try {
      await updateAppointmentStatusInDb(id, "Falta");
      await loadOwnerAppointments();
    } catch (err) {
      setOwnerError(err instanceof Error ? err.message : "Não consegui marcar a falta.");
    }
  };

  // Cancelamento do dono: soft-cancel (histórico preservado), com
  // diálogo de confirmação acessível (foco/Escape), sem confirm nativo.
  const handleCancelAppointment = (id: string) => {
    const target = appointments.find((item) => item.id === id);
    if (target) setPendingCancel(target);
  };

  const confirmCancelAppointment = async () => {
    if (!pendingCancel) return;
    const id = pendingCancel.id;
    setPendingCancel(null);
    setOwnerError("");
    try {
      await cancelAppointmentAsOwner(id);
      setOwnerNotice("Agendamento cancelado e horário liberado. O registro ficou no histórico, fora da receita.");
      await Promise.all([loadOwnerAppointments(), loadAvailability()]);
    } catch (err) {
      setOwnerError(err instanceof Error ? err.message : "Não consegui cancelar.");
    }
  };

  const handleConfirmDeposit = async (id: string) => {
    setOwnerError("");
    try {
      await confirmDepositAsOwner(id);
      setOwnerNotice("Sinal marcado como conferido/confirmado.");
      await loadOwnerAppointments();
    } catch (err) {
      setOwnerError(err instanceof Error ? err.message : "Não consegui confirmar o sinal.");
    }
  };

  const handleGenerateCode = async (id: string) => {
    setOwnerError("");
    try {
      const code = await regenerateManageCodeAsOwner(id);
      setOwnerNotice(
        `Novo código do agendamento: ${code} — passe ao cliente por um canal seguro. O código anterior deixou de valer.`,
      );
    } catch (err) {
      setOwnerError(err instanceof Error ? err.message : "Não consegui gerar o código.");
    }
  };

  const handleRefreshAppointments = async () => {
    setIsLoadingAppointments(true);
    await Promise.all([loadOwnerAppointments(), loadAvailability()]);
  };

  const handleSendBookingWhatsapp = (appt: Appointment) => {
    const sinalPendente =
      appt.depositStatus === "pendente_conferencia" &&
      appt.depositAmount !== undefined &&
      appt.depositAmount > 0;
    const pagamento = sinalPendente
      ? `Sinal opcional via PIX de ${formatBRL(appt.depositAmount as number)} (comprovante para conferência) + restante de ${formatBRL(Math.max(0, appt.service.price - (appt.depositAmount as number)))} no local (${appt.paymentMethod})`
      : `Total de ${formatBRL(appt.service.price)} no local (${appt.paymentMethod}), sem sinal antecipado`;
    const msg =
      `Olá! Acabei de agendar na *${SHOP_CONFIG.shopName}*:\n\n` +
      `• *Cliente:* ${appt.clientName}\n` +
      `• *Serviço:* ${appt.service.name} (${formatBRL(appt.service.price)}, ${appt.service.duration})\n` +
      `• *Profissional:* ${appt.barberName}\n` +
      `• *Data/Hora:* ${appt.date.split("-").reverse().join("/")} às ${appt.time} (termina às ${addMinutesToTime(appt.time, durationMinutes(appt.service.duration))})\n` +
      `• *Pagamento:* ${pagamento}` +
      (sinalPendente ? `\n• *Sinal PIX:* segue o comprovante para conferência` : "");
    window.open(buildWhatsappUrl(msg), "_blank", "noopener,noreferrer");
  };

  const handleSendDailySummary = () => {
    // Cancelados (e faltas) NÃO entram na lista nem na receita do resumo.
    const revenueAppointments = filteredAppointments.filter(isRevenueAppointment);
    const cancelledCount = countByStatus(filteredAppointments, "Cancelado");
    const noShowCount = countByStatus(filteredAppointments, "Falta");
    const totalRevenue = revenueTotal(revenueAppointments);
    const listText = revenueAppointments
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
      `• *Clientes no dia (sem cancelados/faltas):* ${stats.dayCount} (${formatBRL(stats.dayRevenue)})\n` +
      `• *Clientes na semana (sem cancelados/faltas):* ${stats.weekCount} (${formatBRL(stats.weekRevenue)})\n` +
      `• *Clientes no mês (sem cancelados/faltas):* ${stats.monthCount} (${formatBRL(stats.monthRevenue)})\n` +
      `• *Total filtrado (sem cancelados/faltas):* ${revenueAppointments.length} (${formatBRL(totalRevenue)})\n` +
      (cancelledCount > 0 ? `• *Cancelados no período (fora da receita):* ${cancelledCount}\n` : "") +
      (noShowCount > 0 ? `• *Faltas no período (fora da receita):* ${noShowCount}\n` : "") +
      `\n*Atendimentos:*\n${listText || "Nenhum atendimento válido no período."}`;
    window.open(buildWhatsappUrl(summary), "_blank", "noopener,noreferrer");
  };

  const handleOwnerLogout = useCallback(async (notice = "") => {
    clearTestLoginSession();
    clearSensitiveLocalData();
    if (isSupabaseConfigured) await supabase.auth.signOut();
    setAppointments([]);
    setOwnerError("");
    setOwnerNotice("");
    setPendingCancel(null);
    setOwnerEmail(null);
    setOwnerAuthMode(null);
    setLoginNotice(notice);
    void loadAvailability();
  }, [loadAvailability]);

  // Timeout da sessão do dono: sem atividade pelo tempo do config, o
  // painel bloqueia e encerra a sessão (real e demonstração). Vale
  // também ao voltar do segundo plano no celular (visibilitychange).
  useEffect(() => {
    if (!ownerAuthMode) return;
    lastOwnerActivityRef.current = Date.now();
    const timeoutMs = Math.max(1, SHOP_CONFIG.ownerSessionTimeoutMinutes) * 60 * 1000;
    const markActivity = () => {
      lastOwnerActivityRef.current = Date.now();
    };
    const checkTimeout = () => {
      if (Date.now() - lastOwnerActivityRef.current >= timeoutMs) {
        void handleOwnerLogout(
          `Sessão bloqueada após ${SHOP_CONFIG.ownerSessionTimeoutMinutes} min sem atividade. Entre de novo para continuar.`,
        );
      }
    };
    const interval = window.setInterval(checkTimeout, 15000);
    window.addEventListener("pointerdown", markActivity);
    window.addEventListener("keydown", markActivity);
    document.addEventListener("visibilitychange", checkTimeout);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pointerdown", markActivity);
      window.removeEventListener("keydown", markActivity);
      document.removeEventListener("visibilitychange", checkTimeout);
    };
  }, [ownerAuthMode, handleOwnerLogout]);

  // Sessão real encerrada/expirada fora daqui também bloqueia o painel.
  useEffect(() => {
    if (!isSupabaseConfigured || ownerAuthMode !== "login") return;
    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setAppointments([]);
        setOwnerEmail(null);
        setOwnerAuthMode(null);
        setLoginNotice("Sua sessão foi encerrada. Entre de novo para continuar.");
      }
    });
    return () => listener.subscription.unsubscribe();
  }, [ownerAuthMode]);

  return (
    <div className="min-h-dvh bg-[#0D0F12] text-[#F5F6FB] pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:pb-10 flex flex-col">
      {/* Cabeçalho */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-[#0D0F12]/90 border-b border-[#28303F] px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <button
            type="button"
            onClick={() => setActiveTab("home")}
            aria-label={`${SHOP_CONFIG.shopName} — início`}
            className="flex items-center gap-2.5 cursor-pointer text-left"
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
          </button>

          <div className="hidden sm:flex gap-2">
            <button
              onClick={() => setActiveTab("home")}
              className={`min-h-11 px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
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
              className={`min-h-11 px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                activeTab === "agendar"
                  ? "bg-[#E5A93C] text-[#0D0F12] font-bold"
                  : "text-[#9CA3AF] hover:text-white"
              }`}
            >
              Agendar Horário
            </button>
            <button
              onClick={() => setActiveTab("remarcar")}
              className={`min-h-11 px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                activeTab === "remarcar"
                  ? "bg-[#1F2430] text-[#E5A93C]"
                  : "text-[#9CA3AF] hover:text-white"
              }`}
            >
              Remarcar/Cancelar
            </button>
            <button
              onClick={() => setActiveTab("admin")}
              className={`min-h-11 px-4 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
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
                    className="min-h-12 bg-[#E5A93C] hover:bg-[#D99827] text-[#0D0F12] font-bold px-6 py-3.5 rounded-xl transition flex items-center gap-2 cursor-pointer"
                  >
                    <Calendar className="w-5 h-5" />
                    Agendar Agora
                  </button>
                  <a
                    href={buildWhatsappUrl(`Olá! Gostaria de tirar uma dúvida sobre a ${SHOP_CONFIG.shopName}.`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-12 bg-[#1F2430] hover:bg-[#28303F] text-white font-medium px-5 py-3.5 rounded-xl border border-[#28303F] transition flex items-center gap-2"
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
                  <button
                    type="button"
                    key={service.id}
                    onClick={() => {
                      setSelectedService(service);
                      setBookingSuccess(null);
                      setActiveTab("agendar");
                    }}
                    aria-label={`Agendar ${service.name}, ${service.duration}, ${formatBRL(service.price)}`}
                    className="p-4 rounded-xl bg-[#161A22] border border-[#28303F] hover:border-[#E5A93C] transition cursor-pointer flex items-center justify-between text-left w-full"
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
                  </button>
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
              <span className="text-xs text-[#9CA3AF]">{scheduleLabel()}</span>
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
                  <h2 className="text-2xl font-bold text-white">Horário reservado!</h2>
                  <p className="text-sm text-[#9CA3AF] mt-1">
                    {bookingSuccess.depositStatus === "pendente_conferencia"
                      ? `Reserva feita. Agora, se quiser, pague o sinal opcional via PIX abaixo e envie o comprovante: a ${SHOP_CONFIG.shopName} confere em até ${SHOP_CONFIG.bookingRules.depositReviewHours}h úteis.`
                      : `Seu horário foi reservado na ${SHOP_CONFIG.shopName}. Você paga o total no local, sem sinal antecipado.`}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-[#1F2430] text-left text-sm space-y-2 border border-[#28303F]">
                  <p>
                    <strong className="text-[#9CA3AF]">Cliente:</strong> {bookingSuccess.clientName}
                  </p>
                  <p>
                    <strong className="text-[#9CA3AF]">Serviço:</strong>{" "}
                    {bookingSuccess.service.name} ({formatBRL(bookingSuccess.service.price)} •{" "}
                    {bookingSuccess.service.duration})
                  </p>
                  <p>
                    <strong className="text-[#9CA3AF]">Barbeiro:</strong>{" "}
                    {bookingSuccess.barberName}
                  </p>
                  <p>
                    <strong className="text-[#9CA3AF]">Data e Hora:</strong>{" "}
                    {bookingSuccess.date.split("-").reverse().join("/")} às {bookingSuccess.time}{" "}
                    (termina às{" "}
                    {addMinutesToTime(
                      bookingSuccess.time,
                      durationMinutes(bookingSuccess.service.duration),
                    )}
                    )
                  </p>
                  {bookingSuccess.depositStatus === "pendente_conferencia" &&
                  bookingSuccess.depositAmount !== undefined &&
                  bookingSuccess.depositAmount > 0 ? (
                    <p>
                      <strong className="text-[#9CA3AF]">Sinal opcional (PIX):</strong>{" "}
                      {formatBRL(bookingSuccess.depositAmount)} para{" "}
                      {SHOP_CONFIG.pix.beneficiaryName} — aguardando pagamento/comprovante para
                      conferência • Restante na barbearia:{" "}
                      {formatBRL(
                        Math.max(0, bookingSuccess.service.price - bookingSuccess.depositAmount),
                      )}{" "}
                      ({bookingSuccess.paymentMethod})
                    </p>
                  ) : (
                    <p>
                      <strong className="text-[#9CA3AF]">Pagamento no local:</strong> total de{" "}
                      {formatBRL(bookingSuccess.service.price)} ({bookingSuccess.paymentMethod}),
                      sem sinal antecipado
                    </p>
                  )}
                </div>

                {bookingSuccess.manageCode && (
                  <div className="p-4 rounded-xl bg-[#20200E] border border-[#E5A93C]/40 space-y-2" role="status">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#FCD34D]">
                      Código do seu agendamento — guarde agora
                    </p>
                    <p className="font-mono text-2xl font-bold text-white tracking-widest">
                      {bookingSuccess.manageCode}
                    </p>
                    <p className="text-xs text-[#9CA3AF]">
                      Com esse código e seu telefone completo você remarca ou cancela pelo site
                      (sem custo até {SHOP_CONFIG.bookingRules.cancelDeadlineHours}h antes). Não
                      compartilhe o código. Ele não é enviado de novo por segurança.
                    </p>
                  </div>
                )}

                {bookingSuccess.depositStatus === "pendente_conferencia" &&
                  bookingSuccess.depositAmount !== undefined &&
                  bookingSuccess.depositAmount > 0 &&
                  SHOP_CONFIG.pix.enabled && (
                  <div className="p-4 rounded-xl bg-[#20200E] border border-[#E5A93C]/40 space-y-3">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#FCD34D]">
                      Agora pague o sinal de {formatBRL(bookingSuccess.depositAmount)} — chave PIX ({SHOP_CONFIG.pix.keyType})
                    </p>
                    <p className="text-xs text-[#9CA3AF]">
                      Confira o recebedor ({SHOP_CONFIG.pix.beneficiaryName}) e o valor exato
                      antes de pagar. Depois envie o comprovante pelo WhatsApp abaixo.
                    </p>
                    <p className="font-mono text-base font-bold text-white break-all">
                      {SHOP_CONFIG.pix.key}
                    </p>
                    <button
                      onClick={handleCopyPix}
                      className="w-full min-h-12 py-3 px-4 rounded-lg bg-[#E5A93C] text-[#0D0F12] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Copy className="w-4 h-4" />
                      {copiedPix ? "Chave PIX Copiada!" : "Copiar Chave PIX"}
                    </button>
                  </div>
                )}

                <button
                  onClick={() => handleSendBookingWhatsapp(bookingSuccess)}
                  className="w-full min-h-12 py-3.5 px-4 rounded-xl bg-[#25D366] hover:bg-[#20bd5a] text-black font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  {bookingSuccess.depositStatus === "pendente_conferencia"
                    ? "Enviar comprovante do sinal no WhatsApp"
                    : "Enviar confirmação no WhatsApp"}
                </button>
              </div>
            ) : (
              <form onSubmit={handleConfirmBooking} className="space-y-6">
                <h2 className="text-2xl font-bold text-white">Agendar Horário</h2>
                {isBookingBlockedInProduction && (
                  <div className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5] space-y-3" role="alert">
                    <p>{BOOKING_UNAVAILABLE_MESSAGE}</p>
                    <a
                      href={buildWhatsappUrl(`Olá! Quero agendar um horário na ${SHOP_CONFIG.shopName}.`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center px-4 rounded-lg bg-[#25D366] text-black font-bold"
                    >
                      Chamar no WhatsApp {SHOP_CONFIG.contact.phoneDisplay}
                    </a>
                  </div>
                )}
                {bookingError && (
                  <p className="p-3 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]" role="alert">
                    {bookingError}
                  </p>
                )}

                {/* Passo 1: Serviço */}
                <div className="space-y-2">
                  <p id="step-service" className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                    1. Escolha o Serviço
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {SHOP_CONFIG.services.map((srv) => (
                      <button
                        type="button"
                        key={srv.id}
                        aria-pressed={selectedService.id === srv.id}
                        onClick={() => setSelectedService(srv)}
                        className={`p-3.5 rounded-xl border text-left flex justify-between items-center transition cursor-pointer ${
                          selectedService.id === srv.id
                            ? "bg-[#1F2430] border-[#E5A93C] text-white"
                            : "bg-[#161A22] border-[#28303F] text-[#9CA3AF]"
                        }`}
                      >
                        <span className="font-medium text-white">
                          {srv.name}
                          <span className="block text-xs font-normal text-[#9CA3AF] mt-0.5">
                            Duração {srv.duration}
                          </span>
                        </span>
                        <span className="font-mono font-bold text-[#E5A93C]">
                          {formatBRL(srv.price)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Passo 2: Barbeiro */}
                <div className="space-y-2">
                  <label htmlFor="booking-barber" className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                    2. Escolha o Barbeiro
                  </label>
                  <select
                    id="booking-barber"
                    value={selectedBarber}
                    onChange={(e) => setSelectedBarber(e.target.value)}
                    className="w-full min-w-0 min-h-12 p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-base text-white focus:border-[#E5A93C] outline-none"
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
                    <label htmlFor="booking-date" className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                      3. Data e Horário (A cada {SHOP_CONFIG.schedule.slotIntervalMinutes} min)
                    </label>
                    <span className="text-[11px] text-[#9CA3AF] text-right">
                      {scheduleLabel()}
                    </span>
                  </div>
                  <input
                    id="booking-date"
                    type="date"
                    value={selectedDate}
                    min={getLocalDateISO(0)}
                    max={getLocalDateISO(SHOP_CONFIG.bookingRules.maxAdvanceDays)}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full min-w-0 min-h-12 p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-base text-white focus:border-[#E5A93C] outline-none"
                  />

                  {availabilityStatus === "loading" ? (
                    <p className="p-4 rounded-xl bg-[#161A22] border border-[#28303F] text-sm text-[#9CA3AF]" role="status" aria-live="polite">
                      Carregando horários ocupados…
                    </p>
                  ) : availabilityStatus === "error" ? (
                    <div className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5] space-y-3" role="alert">
                      <p>
                        {isBookingBlockedInProduction
                          ? BOOKING_UNAVAILABLE_MESSAGE
                          : "Não consegui carregar os horários ocupados agora. Para não reservar em cima de outro cliente, tente de novo."}
                      </p>
                      {!isBookingBlockedInProduction && (
                        <button
                          type="button"
                          onClick={() => void loadAvailability()}
                          className="min-h-11 px-4 rounded-lg bg-[#E5A93C] text-[#0D0F12] font-bold cursor-pointer"
                        >
                          Tentar de novo
                        </button>
                      )}
                    </div>
                  ) : disponibilidadeDia.diaFechado ? (
                    <div className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]">
                      <p className="font-semibold text-white">Sem atendimento nesta data</p>
                      {disponibilidadeDia.motivoFechamento && (
                        <p className="text-xs mt-1">{disponibilidadeDia.motivoFechamento}</p>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 sm:grid-cols-5 gap-2" role="group" aria-label="Horários disponíveis">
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
                            aria-pressed={isSelected}
                            aria-label={isBooked ? `${normalizedSlot} ocupado` : `Reservar às ${normalizedSlot}, termina às ${addMinutesToTime(normalizedSlot, durationMinutes(selectedService.duration))}`}
                            onClick={() => setSelectedTime(normalizedSlot)}
                            title={isBooked ? "Horário já reservado" : `Reservar às ${normalizedSlot}`}
                            className={`min-h-11 py-2.5 px-2 rounded-lg font-mono text-sm font-semibold border transition flex flex-col items-center justify-center ${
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

                {/* Passo 4: Sinal OPCIONAL — reserva primeiro, PIX depois */}
                {depositAmount > 0 && SHOP_CONFIG.pix.enabled && (
                  <div className="space-y-3">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                      4. Sinal opcional via PIX — {formatBRL(depositAmount)}
                    </p>
                    <p className="text-sm text-[#9CA3AF]">
                      Primeiro você reserva o horário. O sinal é opcional: se escolher pagar,
                      a chave PIX aparece só na tela de confirmação, depois da reserva.
                      Total do serviço: <strong className="text-white">{formatBRL(plan.total)}</strong>.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        aria-pressed={depositChoice === "pix_after_booking"}
                        onClick={() => setDepositChoice("pix_after_booking")}
                        className={`min-h-12 p-3.5 rounded-xl border text-left transition cursor-pointer ${
                          depositChoice === "pix_after_booking"
                            ? "bg-[#1F2430] border-[#E5A93C]"
                            : "bg-[#161A22] border-[#28303F]"
                        }`}
                      >
                        <span className="font-semibold text-white text-sm">
                          Reservar e pagar sinal de {formatBRL(depositAmount)} via PIX
                        </span>
                        <span className="block text-xs text-[#9CA3AF] mt-1">
                          Depois da reserva você paga o sinal e envia o comprovante para
                          conferência. Restante no local:{" "}
                          {formatBRL(Math.max(0, plan.total - depositAmount))}.
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={depositChoice === "pay_at_shop"}
                        onClick={() => setDepositChoice("pay_at_shop")}
                        className={`min-h-12 p-3.5 rounded-xl border text-left transition cursor-pointer ${
                          depositChoice === "pay_at_shop"
                            ? "bg-[#1F2430] border-[#E5A93C]"
                            : "bg-[#161A22] border-[#28303F]"
                        }`}
                      >
                        <span className="font-semibold text-white text-sm">
                          Sem sinal — pagar total no local
                        </span>
                        <span className="block text-xs text-[#9CA3AF] mt-1">
                          Você paga o total cheio de {formatBRL(plan.total)} na barbearia,
                          sem pagar nada agora.
                        </span>
                      </button>
                    </div>
                    <p className="text-xs text-[#9CA3AF]">
                      Cancelamento/remarcação sem custo até{" "}
                      {SHOP_CONFIG.bookingRules.cancelDeadlineHours}h antes; depois disso ou em
                      falta sem aviso, o sinal efetivamente pago pode ser retido. Se a loja
                      cancelar, você remarca ou recebe o sinal de volta.
                    </p>
                  </div>
                )}

                {/* Passo 5: Dados e Pagamento */}
                <div className="space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                    5. Seus Dados e Pagamento no Local
                  </p>
                  <div>
                    <label htmlFor="booking-name" className="text-xs font-semibold text-[#9CA3AF]">
                      Seu nome completo
                    </label>
                    <input
                      id="booking-name"
                      type="text"
                      autoComplete="name"
                      maxLength={80}
                      placeholder="Seu nome completo"
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      required
                      className="w-full min-w-0 min-h-12 mt-1 p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-base text-white placeholder-[#9CA3AF] focus:border-[#E5A93C] outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="booking-phone" className="text-xs font-semibold text-[#9CA3AF]">
                      Seu WhatsApp (com DDD)
                    </label>
                    <input
                      id="booking-phone"
                      type="tel"
                      autoComplete="tel"
                      maxLength={20}
                      placeholder="Ex.: 38 99999-8888"
                      value={clientPhone}
                      onChange={(e) => setClientPhone(e.target.value)}
                      required
                      className="w-full min-w-0 min-h-12 mt-1 p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-base text-white placeholder-[#9CA3AF] focus:border-[#E5A93C] outline-none"
                    />
                  </div>

                  <p className="text-xs text-[#9CA3AF] pt-2">
                    {depositChoice === "pix_after_booking" && depositAmount > 0 ? (
                      <>
                        Como você paga o{" "}
                        <strong className="text-white">
                          restante de {formatBRL(depositRemainder)}
                        </strong>{" "}
                        na barbearia? (o sinal opcional é pago via PIX depois de reservar)
                      </>
                    ) : (
                      <>
                        Como você paga o{" "}
                        <strong className="text-white">
                          total de {formatBRL(plan.total)}
                        </strong>{" "}
                        na barbearia?
                      </>
                    )}
                  </p>
                  <div className="space-y-2">
                    {activePayments.map((method) => (
                      <button
                        type="button"
                        key={method.id}
                        aria-pressed={paymentMethod === method.id}
                        onClick={() => setPaymentMethod(method.id)}
                        className={`w-full min-h-12 p-3.5 rounded-xl border text-left transition cursor-pointer ${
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

                <div
                  data-testid="resumo-agendamento"
                  className="p-4 rounded-xl bg-[#1F2430] border border-[#28303F] space-y-1.5 text-sm"
                  aria-live="polite"
                >
                  <p className="font-semibold text-white">Resumo da reserva</p>
                  <p className="text-[#9CA3AF]">
                    {selectedService.name} • {selectedService.duration} • {selectedBarber}
                  </p>
                  <p className="text-[#9CA3AF]">
                    {selectedDate.split("-").reverse().join("/")}
                    {selectedTime
                      ? ` às ${selectedTime} (termina às ${addMinutesToTime(selectedTime, durationMinutes(selectedService.duration))})`
                      : " — escolha um horário"}
                  </p>
                  <p className="text-white">
                    Total: <strong>{formatBRL(plan.total)}</strong>
                    {depositChoice === "pix_after_booking" && depositAmount > 0
                      ? ` • sinal opcional via PIX após reservar: ${formatBRL(depositAmount)} • restante no local: ${formatBRL(depositRemainder)}`
                      : ` • pagar total no local, sem sinal antecipado`}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-[#161A22] border border-[#28303F] space-y-3 text-sm text-[#9CA3AF]">
                  <p>
                    Ao agendar, você informa nome e WhatsApp para reservarmos seu horário,
                    enviarmos confirmação/lembrete e tratarmos remarcação ou cancelamento. Não
                    usaremos seu número para propaganda sem sua autorização.
                  </p>
                  <p className="flex flex-wrap gap-x-3 gap-y-1">
                    <button type="button" onClick={() => setLegalDoc("privacidade")} className="inline-flex min-h-11 items-center text-[#E5A93C] font-semibold underline cursor-pointer">
                      Política de Privacidade
                    </button>
                    <button type="button" onClick={() => setLegalDoc("termos")} className="inline-flex min-h-11 items-center text-[#E5A93C] font-semibold underline cursor-pointer">
                      Termos de Uso
                    </button>
                    <button type="button" onClick={() => setLegalDoc("cancelamento")} className="inline-flex min-h-11 items-center text-[#E5A93C] font-semibold underline cursor-pointer">
                      Sinal, cancelamento e reembolso
                    </button>
                  </p>
                  <label htmlFor="privacy-ack" className="flex items-start gap-3 cursor-pointer text-white py-1">
                    <input
                      id="privacy-ack"
                      type="checkbox"
                      checked={privacyAck}
                      onChange={(e) => setPrivacyAck(e.target.checked)}
                      className="mt-0.5 w-5 h-5 shrink-0 accent-[#E5A93C]"
                    />
                    <span>
                      Li e aceito a Política de Privacidade, os Termos de Uso e as regras de
                      sinal, cancelamento e reembolso (versão{" "}
                      {SHOP_CONFIG.legal.documentVersion}).
                    </span>
                  </label>
                </div>

                {bookingError && (
                  <p id="booking-error-confirm" className="p-3 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]" role="alert">
                    {bookingError}
                  </p>
                )}
                <button
                  type="submit"
                  data-testid="confirmar-agendamento"
                  disabled={
                    !selectedTime ||
                    isSubmitting ||
                    disponibilidadeDia.diaFechado ||
                    availabilityStatus !== "ready" ||
                    isBookingBlockedInProduction
                  }
                  className="w-full min-h-12 py-4 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] disabled:opacity-50 disabled:cursor-not-allowed text-[#0D0F12] font-bold text-base transition cursor-pointer"
                >
                  {isBookingBlockedInProduction
                    ? "Agendamento online indisponível"
                    : isSubmitting
                    ? "Reservando horário..."
                    : availabilityStatus === "loading"
                    ? "Carregando horários ocupados..."
                    : availabilityStatus === "error"
                    ? "Horários não carregados — tente de novo acima"
                    : disponibilidadeDia.diaFechado
                    ? "Sem atendimento nesta data"
                    : selectedTime
                    ? `Reservar ${selectedTime}–${addMinutesToTime(selectedTime, durationMinutes(selectedService.duration))} • ${formatBRL(plan.total)}`
                    : "Sem horários disponíveis nesta data"}
                </button>
              </form>
            )}
          </div>
        )}

        {/* TELA DE REMARCAR */}
        {activeTab === "remarcar" && (
          <div className="max-w-xl mx-auto pt-2 scroll-mt-24">
            <RescheduleFlow
              busySlots={busySlots}
              bloqueios={bloqueiosExpediente}
              onChanged={() => void loadAvailability()}
              availabilityStatus={availabilityStatus}
              onRetryAvailability={() => void loadAvailability()}
            />
          </div>
        )}

        {/* PAINEL ADMIN DO DONO */}
        {activeTab === "admin" && (
          <div className="max-w-4xl mx-auto">
            {!isAdminUnlocked ? (
              <OwnerLogin
                notice={loginNotice || undefined}
                onAuthenticated={(email, mode) => {
                  setLoginNotice("");
                  setOwnerEmail(email);
                  setOwnerAuthMode(mode);
                }}
              />
            ) : (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-2xl font-bold text-white">Gestão • {SHOP_CONFIG.shopName}</h2>
                    <p className="text-xs text-[#9CA3AF]">
                      {ownerAuthMode === "login"
                        ? "Agenda completa do banco (acesso do dono autenticado)"
                        : "Modo demonstração — somente dados deste aparelho"}
                      {` • Bloqueia após ${SHOP_CONFIG.ownerSessionTimeoutMinutes} min sem uso`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleRefreshAppointments}
                      className="min-h-11 bg-[#1F2430] hover:bg-[#28303F] text-[#9CA3AF] hover:text-white font-semibold px-3.5 py-2.5 rounded-xl text-sm border border-[#28303F] flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {isLoadingAppointments ? "Atualizando..." : "Atualizar Agenda"}
                    </button>
                    <button
                      type="button"
                      onClick={handleSendDailySummary}
                      className="min-h-11 bg-[#25D366] hover:bg-[#20bd5a] text-black font-bold px-4 py-2.5 rounded-xl text-sm flex items-center gap-2 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      Enviar Resumo no WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOwnerLogout()}
                      className="min-h-11 bg-[#1F2430] hover:bg-[#28303F] text-white font-semibold px-3.5 py-2.5 rounded-xl text-sm border border-[#28303F] cursor-pointer"
                    >
                      Sair{ownerAuthMode === "login" && ownerEmail ? ` (${ownerEmail})` : ""}
                    </button>
                  </div>
                </div>

                {getMissingRequiredConfigFields().length > 0 && (
                  <div
                    className="p-4 rounded-xl bg-[#2A1418] border border-[#EF4444]/50 text-sm text-[#FCA5A5] space-y-2"
                    role="alert"
                  >
                    <p>
                      <strong className="text-white">
                        Aviso interno — configuração jurídica/white-label incompleta.
                      </strong>{" "}
                      Não venda nem publique como loja real até preencher os campos abaixo
                      com dados reais em <code>src/config/shopConfig.ts</code> (nunca
                      inventar). O cliente não vê placeholder, mas a identificação do
                      fornecedor e os canais obrigatórios ficam incompletos enquanto
                      faltar algum item:
                    </p>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {getMissingRequiredConfigFields().map((f) => (
                        <li key={f.configPath}>
                          {f.label} — <code>{f.configPath}</code>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {ownerAuthMode === "test" && (
                  <p className="p-4 rounded-xl bg-[#20200E] border border-[#E5A93C]/40 text-sm text-[#FCD34D]" role="status">
                    <strong>Modo demonstração:</strong> este painel mostra apenas agendamentos
                    salvos neste aparelho — a agenda completa do banco só aparece com o login
                    real do dono (e-mail/senha do Supabase). Ao sair, os dados pessoais locais
                    são apagados.
                  </p>
                )}
                {ownerError && (
                  <p className="p-3 rounded-xl bg-[#2A1418] border border-[#EF4444]/40 text-sm text-[#FCA5A5]" role="alert">
                    {ownerError}
                  </p>
                )}
                {ownerNotice && (
                  <p className="p-3 rounded-xl bg-[#064E3B]/40 border border-[#10B981]/40 text-sm text-[#A7F3D0]" role="status">
                    {ownerNotice}
                  </p>
                )}

                {/* Controle Rápido de Folgas, Sair Mais Cedo e Dias Fixos */}
                <GestaoExpedienteAdmin
                  onAtualizado={loadAvailability}
                  authMode={ownerAuthMode ?? undefined}
                />

                {/* Contadores: receita prevista sem cancelados/faltas */}
                <p className="text-xs text-[#9CA3AF] -mb-3">
                  Receita prevista abaixo exclui cancelados e faltas (eles ficam só no
                  histórico). O resumo do WhatsApp segue a mesma regra.
                </p>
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
                        cliente não aparecer — cancelados ficam no histórico, fora da taxa.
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
                    1 dia antes e 2 horas antes de cada agendamento. O envio é manual pelo botão
                    abaixo (abre a conversa com a mensagem pronta). Envio automático exige
                    servidor próprio ligado à API oficial do WhatsApp Business — não roda
                    neste site por segurança. A mensagem não promete que responder ao
                    lembrete confirme, remarque ou cancele: isso é feito pelo site
                    (telefone + código) ou direto com a loja.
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
                                window.open(r.waUrl, "_blank", "noopener,noreferrer");
                                markReminderSent(r.id);
                                setReminderTick((t) => t + 1);
                              }}
                              className="min-h-11 px-3 py-2 rounded-lg bg-[#25D366] text-black text-sm font-bold cursor-pointer"
                            >
                              Enviar no WhatsApp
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
                        aria-pressed={adminFilter === tab.id}
                        onClick={() => setAdminFilter(tab.id)}
                        className={`min-h-11 px-3 py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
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
                          <tr key={item.id} className={`hover:bg-[#1F2430]/40 transition ${item.status === "Cancelado" ? "opacity-60" : ""}`}>
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-white">{item.clientName}</div>
                              <div className="text-xs text-[#9CA3AF]">{item.clientPhone}</div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="text-white">{item.service.name}</div>
                              <div className="text-xs text-[#9CA3AF]">{item.barberName} • {item.service.duration}</div>
                            </td>
                            <td className="py-3.5 px-4 font-mono font-bold text-[#E5A93C]">
                              <span className={item.status === "Cancelado" ? "line-through" : ""}>
                                {formatBRL(item.service.price)}
                              </span>
                              {item.status === "Cancelado" && (
                                <div className="text-[11px] font-sans font-normal text-[#FCA5A5]">
                                  cancelado — fora da receita
                                </div>
                              )}
                              {item.depositAmount !== undefined && item.depositAmount > 0 ? (
                                <div className="text-[11px] font-sans font-normal text-[#9CA3AF]">
                                  Sinal {formatBRL(item.depositAmount)} —{" "}
                                  {item.depositStatus === "confirmado" || item.depositPaid
                                    ? "conferido/confirmado"
                                    : item.depositStatus === "pendente_conferencia"
                                      ? "aguardando pagamento/comprovante"
                                      : item.depositStatus === "reembolsado"
                                        ? "reembolsado"
                                        : "a conferir"}
                                </div>
                              ) : (
                                item.status !== "Cancelado" && (
                                  <div className="text-[11px] font-sans font-normal text-[#9CA3AF]">
                                    sem sinal — total no local
                                  </div>
                                )
                              )}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-white">
                              <div>
                                {item.time}–{addMinutesToTime(item.time, durationMinutes(item.service.duration))}
                              </div>
                              <div className="text-xs text-[#9CA3AF]">
                                {item.date.split("-").reverse().join("/")}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={item.status === "Cancelado"}
                                  onClick={() => void handleToggleStatus(item.id)}
                                  title={
                                    item.status === "Concluído"
                                      ? "Marcar como Agendado"
                                      : "Marcar como Concluído"
                                  }
                                  className={`min-h-11 px-3 py-2 rounded-lg text-sm font-semibold inline-flex items-center gap-1 border cursor-pointer disabled:cursor-not-allowed ${
                                    item.status === "Concluído"
                                      ? "bg-[#064E3B]/60 text-[#34D399] border-[#10B981]/40"
                                      : "bg-[#1F2430] text-[#E5A93C] border-[#28303F]"
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  {item.status}
                                </button>
                                {item.status === "Agendado" && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMarkNoShow(item.id)}
                                    title="Marcar como falta (o agendamento fica no histórico para o relatório)"
                                    className="min-h-11 px-3 py-2 rounded-lg text-sm font-semibold bg-[#1F2430] text-[#FCA5A5] border border-[#28303F] cursor-pointer"
                                  >
                                    Falta
                                  </button>
                                )}
                                {item.depositStatus === "pendente_conferencia" && (
                                  <button
                                    type="button"
                                    onClick={() => void handleConfirmDeposit(item.id)}
                                    title="Confirmar sinal após conferir o comprovante"
                                    className="min-h-11 px-3 py-2 rounded-lg text-sm font-semibold bg-[#064E3B]/60 text-[#34D399] border border-[#10B981]/40 cursor-pointer"
                                  >
                                    Conferi o sinal
                                  </button>
                                )}
                                {item.status === "Agendado" && (
                                  <button
                                    type="button"
                                    onClick={() => void handleGenerateCode(item.id)}
                                    title="Gerar novo código para o cliente remarcar/cancelar"
                                    className="min-h-11 px-3 py-2 rounded-lg text-sm font-semibold bg-[#1F2430] text-[#9CA3AF] hover:text-white border border-[#28303F] cursor-pointer"
                                  >
                                    Código
                                  </button>
                                )}
                                {item.status !== "Cancelado" && (
                                  <button
                                    type="button"
                                    onClick={() => void handleCancelAppointment(item.id)}
                                    title="Cancelar agendamento (libera o horário; registro fica no histórico)"
                                    aria-label={`Cancelar agendamento de ${item.clientName}`}
                                    className="min-h-11 min-w-11 p-2 rounded-lg bg-[#1F2430] hover:bg-[#3B151A] text-[#9CA3AF] hover:text-[#F87171] border border-[#28303F] transition cursor-pointer inline-flex items-center justify-center"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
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
      <footer className="max-w-5xl w-full mx-auto px-4 pt-10 pb-4 text-center text-xs text-[#9CA3AF] space-y-2">
        <p>
          {[
            filledConfigValue(SHOP_CONFIG.legal.legalName),
            filledConfigValue(SHOP_CONFIG.legal.document),
            `${SHOP_CONFIG.address.street}, ${SHOP_CONFIG.address.neighborhood}, ${SHOP_CONFIG.address.city}/${SHOP_CONFIG.address.state}`,
            filledConfigValue(SHOP_CONFIG.legal.zipCode)
              ? `CEP ${filledConfigValue(SHOP_CONFIG.legal.zipCode)}`
              : null,
            filledConfigValue(SHOP_CONFIG.contact.phoneDisplay),
            filledConfigValue(SHOP_CONFIG.legal.email),
          ]
            .filter(Boolean)
            .join(" • ")}
        </p>
        <p className="flex flex-wrap justify-center gap-x-4 gap-y-1">
          <button type="button" onClick={() => setLegalDoc("privacidade")} className="inline-flex min-h-11 items-center underline hover:text-white cursor-pointer">
            Política de Privacidade
          </button>
          <button type="button" onClick={() => setLegalDoc("termos")} className="inline-flex min-h-11 items-center underline hover:text-white cursor-pointer">
            Termos de Uso
          </button>
          <button type="button" onClick={() => setLegalDoc("cancelamento")} className="inline-flex min-h-11 items-center underline hover:text-white cursor-pointer">
            Sinal, cancelamento e reembolso
          </button>
        </p>
        <p>
          {SHOP_CONFIG.shopName} • Desenvolvido por{" "}
          <span className="text-[#E5A93C] font-semibold">{SHOP_CONFIG.author}</span>
        </p>
      </footer>

      <LegalDialog doc={legalDoc} onClose={() => setLegalDoc(null)} />

      {pendingCancel && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          onClick={() => setPendingCancel(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="cancel-dialog-title"
            aria-describedby="cancel-dialog-desc"
            className="w-full max-w-md rounded-2xl bg-[#161A22] border border-[#28303F] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") setPendingCancel(null);
            }}
          >
            <h2 id="cancel-dialog-title" className="text-lg font-bold text-white">
              Cancelar agendamento?
            </h2>
            <p id="cancel-dialog-desc" className="text-sm text-[#9CA3AF]">
              Cancelar o agendamento de {pendingCancel.clientName} (
              {pendingCancel.date.split("-").reverse().join("/")} às {pendingCancel.time} —{" "}
              {pendingCancel.service.name})? O horário será liberado, o registro fica no
              histórico como cancelado e sai da receita.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setPendingCancel(null)}
                className="min-h-12 py-3 rounded-xl bg-[#1F2430] border border-[#28303F] text-white font-semibold cursor-pointer"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => void confirmCancelAppointment()}
                className="min-h-12 py-3 rounded-xl bg-[#EF4444] text-white font-bold cursor-pointer"
              >
                Sim, cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Barra Fixa Mobile */}
      <nav aria-label="Navegação principal" className="fixed bottom-0 inset-x-0 z-40 bg-[#161A22]/95 backdrop-blur-md border-t border-[#28303F] px-2.5 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex justify-around sm:hidden">
        <button
          onClick={() => setActiveTab("home")}
          aria-current={activeTab === "home" ? "page" : undefined}
          className={`min-h-11 min-w-16 px-2 py-1 rounded-lg flex flex-col items-center justify-center text-xs gap-1 cursor-pointer ${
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
          className={`min-h-11 min-w-16 px-2 py-1 rounded-lg flex flex-col items-center justify-center text-xs gap-1 cursor-pointer ${
            activeTab === "agendar" ? "text-[#E5A93C]" : "text-[#9CA3AF]"
          }`}
        >
          <Calendar className="w-5 h-5" />
          Agendar
        </button>
        <button
          onClick={() => setActiveTab("remarcar")}
          aria-current={activeTab === "remarcar" ? "page" : undefined}
          className={`min-h-11 min-w-16 px-2 py-1 rounded-lg flex flex-col items-center justify-center text-xs gap-1 cursor-pointer ${
            activeTab === "remarcar" ? "text-[#E5A93C]" : "text-[#9CA3AF]"
          }`}
        >
          <Calendar className="w-5 h-5" />
          Remarcar
        </button>
        <button
          onClick={() => setActiveTab("admin")}
          aria-current={activeTab === "admin" ? "page" : undefined}
          className={`min-h-11 min-w-16 px-2 py-1 rounded-lg flex flex-col items-center justify-center text-xs gap-1 cursor-pointer ${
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