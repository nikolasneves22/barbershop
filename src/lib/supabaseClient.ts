import { createClient } from "@supabase/supabase-js";
import { isBookingBlockedWithoutBackend } from "../config/shopConfig";

// Banco da BARBEARIA (projeto Supabase separado do da lanchonete).
// Os valores vêm do .env local / variáveis da hospedagem — nunca escreva
// os valores neste arquivo. Só a chave pública (publishable/anon) pode
// ir para o navegador; chave secreta/service_role ignora o RLS.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as
  | string
  | undefined;

/**
 * Aceita somente chave pública: `sb_publishable_...` ou JWT legado com
 * papel "anon". Chave `sb_secret_...` e JWT `service_role` são recusadas
 * (o app cai no modo demo local em vez de publicar a chave no bundle).
 * Atenção: se uma chave secreta já entrou num build publicado, recusar
 * aqui não desfaz a exposição — é preciso rotacioná-la no Supabase.
 */
function isPublicKey(key: string | undefined): boolean {
  if (!key) return false;
  if (key.startsWith("sb_publishable_")) return true;
  if (key.startsWith("sb_secret_")) return false;
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(
      atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")),
    ) as { role?: string };
    return payload.role === "anon";
  } catch {
    return false;
  }
}

const publicKeyOk = isPublicKey(supabaseAnonKey);

/** URL plausível do Supabase: https (http só em localhost de dev). */
function isValidSupabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === "https:") return parsed.hostname.includes(".");
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

export const isSupabaseConfigured = Boolean(
  isValidSupabaseUrl(supabaseUrl) && publicKeyOk,
);

/**
 * Build de produção sem Supabase válido: agendamento BLOQUEADO.
 * Nunca cair para reserva local fingindo que reservou (o cliente
 * chegaria achando que tem horário e a loja não saberia de nada).
 * A demo local continua existindo só em desenvolvimento.
 */
export const isBookingBlockedInProduction = isBookingBlockedWithoutBackend({
  isProduction: import.meta.env.PROD,
  isSupabaseConfigured,
});

export const BOOKING_UNAVAILABLE_MESSAGE =
  "Agendamento online temporariamente indisponível. Fale com a barbearia no WhatsApp para reservar seu horário.";

if (!isSupabaseConfigured) {
  console.warn(
    isBookingBlockedInProduction
      ? "Supabase não configurado com chave pública válida; agendamento bloqueado em produção."
      : "Supabase não configurado com chave pública válida; modo demo local ativo (desenvolvimento).",
  );
}

// Sem configuração válida, usa endereço fictício só para o app abrir em
// modo demo local, em vez de quebrar com tela branca. Nenhuma chamada
// real funciona nesse modo.
export const supabase = createClient(
  isSupabaseConfigured ? (supabaseUrl as string) : "https://placeholder.supabase.co",
  isSupabaseConfigured ? (supabaseAnonKey as string) : "placeholder-anon-key",
);

/** Há sessão real (Supabase Auth) neste navegador? */
export async function hasRealSession(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session?.user);
}
