/**
 * Textos jurídicos do produto (modelo — revisão por advogado recomendada).
 * Todos os dados do fornecedor vêm de SHOP_CONFIG (legal/address/contact):
 * preencher por cliente antes de vender. Campo obrigatório ainda vazio
 * NUNCA aparece ao cliente (nem placeholder): quem cobra o preenchimento
 * é o aviso interno do painel demo/admin.
 */
import { useEffect, useRef, type ReactNode } from "react";
import {
  SHOP_CONFIG,
  filledConfigValue,
  formatBRL,
  calcDeposit,
  legalDocumentDateLabel,
  scheduleLabel,
} from "../config/shopConfig";

export type LegalDoc = "privacidade" | "termos" | "cancelamento";

export const LEGAL_DOC_TITLES: Record<LegalDoc, string> = {
  privacidade: "Política de Privacidade",
  termos: "Termos de Uso",
  cancelamento: "Sinal, Cancelamento e Reembolso",
};

/** Campo ainda não preenchido no config não vai para a tela do cliente. */
function filled(value: string): string | null {
  return filledConfigValue(value);
}

function supplierLine(): string {
  const c = SHOP_CONFIG;
  const name = filled(c.legal.legalName) ?? c.shopName;
  const doc = filled(c.legal.document);
  const zip = filled(c.legal.zipCode);
  const email = filled(c.legal.email);
  const address = [
    filled(c.address.street),
    filled(c.address.neighborhood),
    filled(c.address.city) && filled(c.address.state)
      ? `${c.address.city}/${c.address.state}`
      : filled(c.address.city) ?? filled(c.address.state),
    zip ? `CEP ${zip}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const contact = [filled(c.contact.phoneDisplay), email].filter(Boolean).join(" • ");
  return [doc ? `${name} (${doc})` : name, address, contact ? `Contato: ${contact}` : null]
    .filter(Boolean)
    .join(". ") + ".";
}

/** Canal SAC publicado: o confirmado no config ou, na falta, o telefone da loja. */
function supportContact(): string {
  return filled(SHOP_CONFIG.legal.supportContact) ?? SHOP_CONFIG.contact.phoneDisplay;
}

function supportLine(): string {
  const hours = filled(SHOP_CONFIG.legal.supportHours);
  return hours ? `${supportContact()} (${hours})` : supportContact();
}

/** Canal LGPD publicado: o confirmado no config ou, na falta, o telefone da loja. */
function privacyContact(): string {
  return filled(SHOP_CONFIG.legal.privacyContact) ?? SHOP_CONFIG.contact.phoneDisplay;
}

function VersionLine() {
  const version = filled(SHOP_CONFIG.legal.documentVersion);
  const date = legalDocumentDateLabel();
  if (!version && !date) return null;
  return (
    <p className="text-xs text-[#9CA3AF]">
      Versão {version ?? "—"}
      {date ? ` • atualizada em ${date}` : ""} • {SHOP_CONFIG.shopName}
    </p>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <p>
      <strong className="text-white">{title}:</strong> {children}
    </p>
  );
}

export function PrivacyText() {
  const c = SHOP_CONFIG;
  const officer = filled(c.legal.privacyOfficerName);
  return (
    <div className="space-y-3 text-sm text-[#D1D5DB]">
      <VersionLine />
      <Section title="Quem trata seus dados (controlador)">
        {supplierLine()} O sistema de agendamento é fornecido por {c.legal.systemProvider},
        que trata os dados em nome e sob as instruções da barbearia apenas para operar a
        agenda (operador).{" "}
        {officer
          ? `Encarregado de dados: ${officer}. `
          : ""}
        Canal para assuntos de privacidade e direitos LGPD: {privacyContact()}.
      </Section>
      <Section title="Dados coletados">
        nome, WhatsApp/telefone, serviço, profissional, data/hora, forma de pagamento do
        restante, valor e situação do sinal (aguardando conferência, confirmado ou
        reembolsado), código de gestão do agendamento (guardado no banco só em forma
        codificada/hash), histórico de agendamentos, remarcações e cancelamentos, e
        registros técnicos de acesso e segurança gerados pelos provedores (como endereço
        IP, data/hora e tipo de navegador/aparelho). Se você enviar comprovante ou
        mensagem pelo WhatsApp, tratamos também o conteúdo dessa conversa para conferir o
        pagamento e atender você. Não coletamos nem guardamos número de cartão neste site;
        pagamento com cartão acontece na maquininha da barbearia.
      </Section>
      <Section title="Finalidades e bases legais (LGPD, art. 7º)">
        (i) reservar, confirmar, remarcar e cancelar seu horário, conferir o sinal e
        prestar o serviço contratado — execução de contrato e procedimentos preliminares
        a seu pedido (art. 7º, V); (ii) enviar confirmação e lembrete do agendamento pelo
        WhatsApp informado — execução do contrato (art. 7º, V), sem que isso autorize
        propaganda; (iii) emitir e guardar registros fiscais, contábeis e de defesa do
        consumidor e atender autoridades — obrigação legal ou regulatória (art. 7º, II) e
        exercício regular de direitos (art. 7º, VI); (iv) prevenir fraude, abuso,
        agendamentos falsos e incidentes de segurança — legítimo interesse (art. 7º, IX),
        limitado ao necessário e respeitado seu direito de oposição quando aplicável;
        (v) propaganda e mensagens promocionais — somente com seu consentimento separado
        (art. 7º, I), revogável a qualquer momento pelo canal {privacyContact()}; marcar
        a confirmação de leitura no agendamento não é consentimento para propaganda.
      </Section>
      <Section title="Cookies e armazenamento no aparelho">
        não usamos cookies de publicidade, rastreamento ou análise de audiência neste
        site. Usamos apenas tecnologias estritamente necessárias ao funcionamento: o
        navegador pode guardar, no seu aparelho, a sessão de login do dono (painel), o
        limite de tentativas de remarcar/cancelar (sessionStorage), registros de
        lembretes marcados como enviados e dados de demonstração quando o painel é
        acessado em modo demo (localStorage), além do cache de arquivos do aplicativo
        instalável (service worker/PWA). Como não há cookies opcionais, não pedimos
        consentimento para eles; se um dia forem adotados, esta política e a sua escolha
        serão atualizadas antes do uso. Você pode limpar esses dados nas configurações do
        navegador — isso pode encerrar sessões e apagar registros locais de demonstração.
      </Section>
      <Section title="Compartilhamento">
        provedores de hospedagem e banco de dados (Vercel/Supabase), WhatsApp/Meta quando
        você recebe ou envia mensagem à barbearia, instituição de pagamento do PIX e
        adquirente do cartão quando você paga, e autoridades públicas quando a lei exigir.
        Alguns provedores podem processar dados fora do Brasil, com as salvaguardas e
        garantias exigidas pela LGPD para transferência internacional. Não vendemos seus
        dados nem os cedemos para propaganda de terceiros.
      </Section>
      <Section title="Por quanto tempo">
        mantemos os dados da agenda por até {c.legal.retentionMonths} meses após o
        atendimento (ou do cancelamento/falta), para atendimento, histórico e obrigações
        legais; depois eliminamos ou anonimizamos, salvo guarda exigida por lei (por
        exemplo, registros fiscais e de pagamento, pelos prazos legais próprios) ou
        necessária para exercício de direitos. Registros técnicos de segurança seguem os
        prazos dos provedores e da lei. Dados guardados só no aparelho (demonstração,
        lembretes marcados) ficam até serem apagados no navegador ou ao sair do painel.
      </Section>
      <Section title="Seus direitos (LGPD, art. 18)">
        você pode pedir, gratuitamente, pelo canal {privacyContact()}: confirmação da
        existência de tratamento; acesso aos dados; correção de dados incompletos,
        inexatos ou desatualizados; anonimização, bloqueio ou eliminação de dados
        desnecessários, excessivos ou tratados em desconformidade com a LGPD;
        portabilidade, observados os segredos comercial e industrial; eliminação dos
        dados tratados com consentimento, ressalvadas as hipóteses legais de guarda;
        informação sobre com quem compartilhamos seus dados; informação sobre a
        possibilidade de não consentir e as consequências; revogação do consentimento; e
        oposição a tratamento baseado em legítimo interesse, quando aplicável. Não usamos
        perfilamento nem decisão exclusivamente automatizada para negar atendimento — a
        disponibilidade de horários segue apenas a agenda e o expediente. Você também pode
        peticionar à Autoridade Nacional de Proteção de Dados (ANPD) e aos órgãos de
        defesa do consumidor.
      </Section>
      <Section title="Como exercer seus direitos">
        envie o pedido pelo canal {privacyContact()}, identificando-se de forma
        proporcional ao pedido (podemos confirmar sua identidade para não entregar seus
        dados a outra pessoa). A confirmação de existência e o acesso são fornecidos em
        formato simplificado de imediato ou, quando você pedir declaração completa, em até
        15 dias contados do requerimento, conforme a LGPD; os demais pedidos são atendidos
        nos prazos legais ou, sem prazo específico, em prazo razoável, com explicação se
        algum dado precisar ser mantido por obrigação legal.
      </Section>
      <Section title="Segurança">
        acesso ao painel restrito aos responsáveis pela loja, regras de acesso no banco de
        dados para que visitantes vejam apenas horários ocupados (sem nome/telefone de
        outros clientes) e medidas técnicas e administrativas de proteção.{" "}
        {c.testLogin.enabled
          ? "Enquanto um acesso de demonstração estiver ativo, não afirmamos que todas as credenciais do painel sejam individuais: esse acesso de demonstração enxerga somente dados deste aparelho, não libera a agenda completa do banco, e deve ser trocado ou desligado antes da operação definitiva, quando cada responsável passa a usar credencial própria. "
          : "Na operação definitiva, cada responsável pelo painel usa credencial própria. "}
        Nenhum sistema é 100% seguro; em incidente de segurança relevante, comunicaremos
        os afetados e a ANPD conforme a lei.
      </Section>
      <Section title="Menores">
        agendamento para menor de idade deve ser feito ou autorizado pelo responsável, no
        melhor interesse do menor. Se identificarmos dados de menor coletados sem essa
        autorização, poderemos cancelar o agendamento e eliminar os dados, ressalvada a
        guarda legal.
      </Section>
      <Section title="Atendimento e mudanças desta política">
        dúvidas sobre privacidade: {privacyContact()}. Atendimento geral/SAC:{" "}
        {supportLine()}, com resposta em até {c.bookingRules.supportResponseDays} dias
        corridos. Mudanças relevantes desta política geram nova versão com data, exibida
        nesta página antes de valer para novos agendamentos, sem reduzir direitos já
        adquiridos.
      </Section>
    </div>
  );
}

export function TermsText() {
  const c = SHOP_CONFIG;
  const exampleDeposit = calcDeposit(c.services[0]?.price ?? 0);
  return (
    <div className="space-y-3 text-sm text-[#D1D5DB]">
      <VersionLine />
      <Section title="Fornecedor">
        {supplierLine()} Atendimento/SAC: {supportLine()}, com confirmação de recebimento
        da demanda e resposta em até {c.bookingRules.supportResponseDays} dias corridos.
      </Section>
      <Section title="Serviço e preço">
        agendamento online de serviços da {c.shopName}, nos preços, durações e condições
        exibidos antes da confirmação — o valor total do serviço é o exibido, sem taxa
        escondida do site. A grade de horários ofertada é {scheduleLabel()}, sujeita a
        bloqueios de expediente, folgas e horários já ocupados exibidos na tela. Promoção
        só vale nas condições e no período anunciados. Erro evidente de preço ou de
        sistema será comunicado a você, com opção de manter a reserva nas condições
        corretas ou cancelar com devolução integral do que tiver pago.
      </Section>
      <Section title="Reserva e código">
        ao concluir, você recebe um código do agendamento. Guarde esse código: com ele e o
        telefone completo você remarca ou cancela pelo site. Não compartilhe o código —
        quem o tiver, junto com seu telefone, pode alterar sua reserva. Informe nome e
        WhatsApp verdadeiros; agendamentos falsos, duplicados ou abusivos podem ser
        cancelados pela loja, com devolução de valores pagos quando cabível.
      </Section>
      <Section title="Sinal (PIX)">
        quando você escolhe pagar o sinal, ele é de{" "}
        {c.deposit.mode === "percent" ? `${c.deposit.percent}%` : formatBRL(c.deposit.fixedAmount)}{" "}
        do serviço (ex.: {formatBRL(exampleDeposit)}), abatido do valor final; o restante
        é pago na barbearia pela forma escolhida. Pague somente para a chave PIX exibida na
        tela, em nome de {c.pix.beneficiaryName}, no valor exato, e guarde o comprovante. O
        horário fica reservado aguardando a conferência do sinal pela loja em até{" "}
        {c.bookingRules.depositReviewHours}h úteis — a confirmação do sinal acontece só após a conferência do comprovante pela loja. Se você escolher pagar no local, nenhum sinal é cobrado
        antecipadamente pelo site e o valor total do serviço é pago na barbearia.
      </Section>
      <Section title="PIX duplicado, a maior ou com erro">
        se pagar o sinal em duplicidade, acima do valor devido ou para a reserva errada,
        avise pelo SAC {supportLine()} e envie o comprovante: identificado o pagamento, o
        valor excedente/duplicado é devolvido integralmente, sem exigir nova compra, em
        até {c.bookingRules.refundBusinessDays} dias úteis contados da identificação, pelo
        mesmo meio de origem quando possível (devolução PIX para a conta/chave de origem).
        Pagamento enviado a chave diferente da exibida na tela não é recebido pela loja;
        nesse caso, procure também o seu banco e o recebedor — ajudaremos com as
        informações da reserva.
      </Section>
      <Section title="Cancelar, remarcar, atraso e falta">
        cancelar ou remarcar sem custo até {c.bookingRules.cancelDeadlineHours}h antes do
        horário, pelo site (telefone completo + código) ou pelo SAC {supportLine()}; nesse
        caso, o sinal pago é devolvido integralmente ou abatido numa nova data, à sua
        escolha. Depois desse prazo, ou em falta sem aviso, o sinal efetivamente pago
        poderá ser retido, porque o horário ficou reservado para você — a retenção é
        limitada ao valor do sinal e nenhum valor adicional é cobrado automaticamente pelo
        site. Tolerância de atraso de {c.bookingRules.lateToleranceMinutes} minutos; após
        isso, a loja pode remarcar conforme a disponibilidade, aplicando-se a regra de
        falta quando o atendimento não puder ser feito.
      </Section>
      <Section title="Arrependimento (CDC, art. 49)">
        por ser contratação fora do estabelecimento comercial, você pode desistir em até 7
        dias contados da contratação online, comunicando pelo SAC {supportLine()} ou pelo
        site, com devolução integral e imediata dos valores pagos (inclusive o sinal),
        sem retenção — desde que o serviço ainda não tenha sido prestado. Nenhuma regra
        destes termos limita esse direito nem outros direitos previstos em lei; exercido o
        arrependimento após a prestação do serviço, ele não desfaz o serviço já consumido.
      </Section>
      <Section title="Se a loja cancelar">
        se a barbearia cancelar ou não puder atender (inclusive por motivo de força
        maior), você escolhe remarcar ou receber o reembolso integral do sinal em até{" "}
        {c.bookingRules.refundBusinessDays} dias úteis, pelo mesmo meio de pagamento
        quando possível.
      </Section>
      <Section title="Como o reembolso é feito">
        aprovado o reembolso e identificado o pagamento, a loja o realiza em até{" "}
        {c.bookingRules.refundBusinessDays} dias úteis, pelo mesmo meio de origem quando
        possível: PIX devolvido para a conta/chave de origem; cartão estornado junto à
        adquirente (o lançamento na fatura, após o envio do estorno pela loja, depende do
        banco/emissor); dinheiro ou outro meio somente com a sua concordância, sempre pelo
        valor integral devido e com comprovante. Para evitar fraude, não reembolsamos para
        conta de terceiro sem verificação de identidade e do pagamento.
      </Section>
      <Section title="Privacidade e lembretes">
        seus dados são tratados conforme a Política de Privacidade desta página.
        Confirmação e lembrete do agendamento podem ser enviados ao WhatsApp informado;
        propaganda só com autorização separada. Responder ou não a um lembrete não
        confirma nem cancela sozinho o agendamento: para remarcar ou cancelar, use o site
        (telefone + código) ou o SAC {supportLine()}.
      </Section>
      <Section title="Direitos e mudanças destes termos">
        nada nestes termos afasta direitos do Código de Defesa do Consumidor ou da LGPD,
        nem o acesso a Procon, consumidor.gov.br e ao Judiciário. Mudanças geram nova
        versão com data, exibida nesta página e válida para agendamentos feitos depois
        dela; sua reserva segue as condições exibidas na contratação, ressalvados os
        direitos previstos em lei.
      </Section>
    </div>
  );
}

export function CancellationText() {
  const c = SHOP_CONFIG;
  return (
    <div className="space-y-3 text-sm text-[#D1D5DB]">
      <VersionLine />
      <Section title="Cancelar/remarcar sem custo">
        até {c.bookingRules.cancelDeadlineHours}h antes do horário, pelo site com telefone
        completo + código do agendamento, ou pelo SAC {supportLine()}. Nesse caso, o sinal
        pago é devolvido integralmente ou abatido numa nova data, à sua escolha.
      </Section>
      <Section title="Arrependimento (CDC, art. 49)">
        na contratação online, você pode desistir em até 7 dias contados da contratação,
        com devolução integral dos valores pagos e sem retenção, desde que o serviço ainda
        não tenha sido prestado — mesmo que faltem menos de{" "}
        {c.bookingRules.cancelDeadlineHours}h para o horário. Comunique pelo site ou pelo
        SAC {supportLine()}.
      </Section>
      <Section title="Depois do prazo ou falta sem aviso">
        fora das hipóteses acima, o sinal efetivamente pago poderá ser retido, porque o
        horário ficou reservado para você e não pôde ser ocupado por outro cliente. A
        retenção é limitada ao valor do sinal; nenhum valor adicional é cobrado
        automaticamente pelo site. Atraso além de {c.bookingRules.lateToleranceMinutes}{" "}
        minutos pode ser tratado como falta se o atendimento não puder ser feito.
      </Section>
      <Section title="Se a loja cancelar">
        você escolhe remarcar ou receber o reembolso integral do sinal em até{" "}
        {c.bookingRules.refundBusinessDays} dias úteis, pelo mesmo meio de pagamento
        quando possível.
      </Section>
      <Section title="Prazo e meio do reembolso">
        aprovado o reembolso e identificado o pagamento, a loja o realiza em até{" "}
        {c.bookingRules.refundBusinessDays} dias úteis, pelo mesmo meio de origem quando
        possível: PIX para a conta/chave de origem; cartão por estorno junto à adquirente
        (lançamento na fatura depende do banco/emissor após o envio); dinheiro ou outro
        meio só com a sua concordância, pelo valor integral e com comprovante. Não
        reembolsamos para terceiro sem verificação de identidade e do pagamento.
      </Section>
      <Section title="PIX duplicado ou valor a maior">
        pagou o sinal duas vezes ou acima do devido? Avise pelo SAC {supportLine()} com o
        comprovante: identificado o pagamento, o excedente é devolvido integralmente em
        até {c.bookingRules.refundBusinessDays} dias úteis, pelo mesmo meio de origem
        quando possível, sem exigir nova compra.
      </Section>
      <Section title="Sinal aguardando conferência">
        pague somente para a chave PIX exibida na tela, em nome de{" "}
        {c.pix.beneficiaryName}, no valor exato do sinal, e guarde o comprovante. A
        confirmação acontece após a conferência da loja (até{" "}
        {c.bookingRules.depositReviewHours}h úteis). Se o pagamento não for identificado, a
        loja pode liberar o horário após tentar contato pelo WhatsApp informado — se você
        pagou, envie o comprovante pelo SAC {supportLine()} para conferência e, se for o
        caso, devolução.
      </Section>
      <Section title="Restante e SAC">
        o valor restante do serviço é pago na barbearia (dinheiro, cartão ou PIX), conforme
        a forma escolhida. Dúvidas, cancelamento e reembolso: SAC {supportLine()}, com
        resposta em até {c.bookingRules.supportResponseDays} dias corridos.
      </Section>
    </div>
  );
}

export function LegalDialog({
  doc,
  onClose,
}: {
  doc: LegalDoc | null;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!doc) return;
    // Foco entra no diálogo, fica preso nele (Tab) e volta para quem abriu.
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [doc, onClose]);

  if (!doc) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))]"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-dialog-title"
        className="w-full max-w-lg max-h-[85dvh] overflow-y-auto overscroll-contain rounded-2xl bg-[#161A22] border border-[#28303F] p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="legal-dialog-title" className="text-lg font-bold text-white">{LEGAL_DOC_TITLES[doc]}</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-h-11 px-4 rounded-lg bg-[#1F2430] border border-[#28303F] text-white text-sm font-semibold cursor-pointer shrink-0"
          >
            Fechar
          </button>
        </div>
        {doc === "privacidade" && <PrivacyText />}
        {doc === "termos" && <TermsText />}
        {doc === "cancelamento" && <CancellationText />}
        <p className="text-xs text-[#9CA3AF]">
          {SHOP_CONFIG.shopName} • {supplierLine()}
        </p>
      </div>
    </div>
  );
}
