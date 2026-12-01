import React, { useState } from "react";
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
  User,
  CreditCard,
  ShieldCheck,
} from "lucide-react";
import {
  SHOP_CONFIG,
  formatBRL,
  getActivePaymentMethods,
  buildWhatsappUrl,
} from "./config/shopConfig";
import type {
  ServiceItem,
  BarberItem,
  PaymentMethodId,
} from "./config/shopConfig";

interface Appointment {
  id: string;
  clientName: string;
  clientPhone: string;
  service: ServiceItem;
  barberName: string;
  date: string;
  time: string;
  paymentMethod: string;
  status: "Agendado" | "Concluído";
}
const AVAILABLE_TIMES = [
  "09:00", "10:00", "11:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00",
];

export function App() {
  const [activeTab, setActiveTab] = useState<"home" | "agendar" | "admin">("home");

  // Estados do Agendamento
  const [selectedService, setSelectedService] = useState<ServiceItem>(SHOP_CONFIG.services[0]);
  const [selectedBarber, setSelectedBarber] = useState<string>("Qualquer Barbeiro Disponível");
  const [selectedDate, setSelectedDate] = useState<string>(
    new Date().toISOString().split("T")[0]
  );
  const [selectedTime, setSelectedTime] = useState<string>("10:00");
  const [clientName, setClientName] = useState<string>("");
  const [clientPhone, setClientPhone] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>(
    getActivePaymentMethods()[0]?.id || "pix"
  );
  const [bookingSuccess, setBookingSuccess] = useState<Appointment | null>(null);
  const [copiedPix, setCopiedPix] = useState<boolean>(false);

  // Estados do Painel Admin
  const [pinInput, setPinInput] = useState<string>("");
  const [isAdminUnlocked, setIsAdminUnlocked] = useState<boolean>(false);
  const [appointments, setAppointments] = useState<Appointment[]>([
    {
      id: "1",
      clientName: "João Silva",
      clientPhone: "(38) 99811-2233",
      service: SHOP_CONFIG.services[2],
      barberName: SHOP_CONFIG.barbers[0].name,
      date: new Date().toISOString().split("T")[0],
      time: "14:00",
      paymentMethod: "PIX (Copia e Cola)",
      status: "Agendado",
    },
  ]);

  const activePayments = getActivePaymentMethods();

  const handleCopyPix = () => {
    navigator.clipboard.writeText(SHOP_CONFIG.pix.key);
    setCopiedPix(true);
    setTimeout(() => setCopiedPix(false), 3000);
  };

  const handleConfirmBooking = (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim() || !clientPhone.trim()) {
      alert("Por favor, preencha seu nome e WhatsApp.");
      return;
    }

    const chosenPayment =
      activePayments.find((p) => p.id === paymentMethod)?.label || "Na Barbearia";

    const newAppointment: Appointment = {
      id: String(Date.now()),
      clientName,
      clientPhone,
      service: selectedService,
      barberName: selectedBarber,
      date: selectedDate,
      time: selectedTime,
      paymentMethod: chosenPayment,
      status: "Agendado",
    };

    setAppointments((prev) => [...prev, newAppointment]);
    setBookingSuccess(newAppointment);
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
    const totalRevenue = appointments.reduce((acc, item) => acc + item.service.price, 0);
    const listText = appointments
      .map(
        (a) =>
          `- ${a.time} | ${a.clientName} (${a.service.name} - ${formatBRL(a.service.price)})`
      )
      .join("\n");

    const summary =
      `*RESUMO DO DIA - ${SHOP_CONFIG.shopName.toUpperCase()}*\n\n` +
      `• *Total de Clientes:* ${appointments.length}\n` +
      `• *Faturamento Previsto:* ${formatBRL(totalRevenue)}\n\n` +
      `*Agenda:*\n${listText || "Nenhum agendamento ainda."}`;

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
    <div className="min-h-screen bg-[#0D0F12] text-[#F5F6FB] pb-24">
      {/* Cabeçalho */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-[#0D0F12]/90 border-b border-[#28303F] px-4 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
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
              className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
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
              className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
                activeTab === "agendar"
                  ? "bg-[#E5A93C] text-[#0D0F12] font-bold"
                  : "text-[#9CA3AF] hover:text-white"
              }`}
            >
              Agendar Horário
            </button>
            <button
              onClick={() => setActiveTab("admin")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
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
      <main className="max-w-4xl mx-auto px-4 pt-6">
        {/* TELA INICIAL */}
        {activeTab === "home" && (
          <div className="space-y-8">
            {/* Banner Hero */}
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
              <span className="text-xs text-[#9CA3AF]">Seg a Sáb • 09h às 20h</span>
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
                  <label className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                    3. Data e Horário
                  </label>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full p-3.5 rounded-xl bg-[#161A22] border border-[#28303F] text-white focus:border-[#E5A93C] outline-none"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    {AVAILABLE_TIMES.map((time) => (
                      <button
                        type="button"
                        key={time}
                        onClick={() => setSelectedTime(time)}
                        className={`py-2.5 rounded-lg font-mono text-sm font-semibold border transition cursor-pointer ${
                          selectedTime === time
                            ? "bg-[#E5A93C] text-[#0D0F12] border-[#E5A93C]"
                            : "bg-[#161A22] text-white border-[#28303F] hover:border-[#E5A93C]/50"
                        }`}
                      >
                        {time}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Passo 4: Dados e Pagamento */}
                <div className="space-y-3">
                  <label className="text-xs font-semibold uppercase tracking-wider text-[#E5A93C]">
                    4. Seus Dados e Pagamento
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
                  className="w-full py-4 rounded-xl bg-[#E5A93C] hover:bg-[#D99827] text-[#0D0F12] font-bold text-base transition cursor-pointer"
                >
                  Confirmar Agendamento • {formatBRL(selectedService.price)}
                </button>
              </form>
            )}
          </div>
        )}

        {/* PAINEL ADMIN DO DONO */}
        {activeTab === "admin" && (
          <div className="max-w-2xl mx-auto">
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
                  Digite o PIN de acesso (Padrão configurado: {SHOP_CONFIG.adminPin})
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
                      Resumo financeiro e agenda do dia
                    </p>
                  </div>
                  <button
                    onClick={handleSendDailySummary}
                    className="bg-[#25D366] hover:bg-[#20bd5a] text-black font-bold px-4 py-2.5 rounded-xl text-sm flex items-center gap-2 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    Enviar Resumo no WhatsApp
                  </button>
                </div>

                {/* KPIs */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl bg-[#161A22] border border-[#28303F]">
                    <span className="text-xs text-[#9CA3AF]">Clientes Agendados</span>
                    <p className="text-2xl font-bold text-white mt-1">{appointments.length}</p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#161A22] border border-[#28303F]">
                    <span className="text-xs text-[#9CA3AF]">Faturamento Previsto</span>
                    <p className="text-2xl font-mono font-bold text-[#E5A93C] mt-1">
                      {formatBRL(
                        appointments.reduce((sum, item) => sum + item.service.price, 0)
                      )}
                    </p>
                  </div>
                </div>

                {/* Lista de Agendamentos */}
                <div className="space-y-3">
                  <h3 className="font-semibold text-white">Agenda de Clientes</h3>
                  {appointments.map((item) => (
                    <div
                      key={item.id}
                      className="p-4 rounded-xl bg-[#161A22] border border-[#28303F] flex items-center justify-between"
                    >
                      <div>
                        <p className="font-bold text-white flex items-center gap-2">
                          <User className="w-4 h-4 text-[#E5A93C]" />
                          {item.clientName}
                        </p>
                        <p className="text-xs text-[#9CA3AF] mt-1">
                          {item.service.name} • {item.barberName} • {item.time}
                        </p>
                        <p className="text-xs text-[#E5A93C] mt-0.5">{item.paymentMethod}</p>
                      </div>
                      <span className="font-mono font-bold text-white">
                        {formatBRL(item.service.price)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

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