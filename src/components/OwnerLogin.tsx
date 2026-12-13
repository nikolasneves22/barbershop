import React, { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { SHOP_CONFIG } from "../config/shopConfig";
import { isSupabaseConfigured, supabase } from "../lib/supabaseClient";

export type OwnerAuthMode = "login" | "test";

export const TEST_LOGIN_STORAGE_KEY = "barbearia.test-login";
/** Sessão de demonstração expira em 8 horas. */
const TEST_SESSION_MS = 8 * 60 * 60 * 1000;

export function clearTestLoginSession() {
  try {
    localStorage.removeItem(TEST_LOGIN_STORAGE_KEY);
  } catch {
    // navegador sem localStorage: nada a apagar
  }
}

function hasTestLoginSession(): boolean {
  try {
    const raw = localStorage.getItem(TEST_LOGIN_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { expiresAt?: number };
    if (!parsed.expiresAt || parsed.expiresAt <= Date.now()) {
      clearTestLoginSession();
      return false;
    }
    return true;
  } catch {
    // Formato antigo ("1") não é mais aceito.
    clearTestLoginSession();
    return false;
  }
}

/**
 * Login do dono.
 * - Demonstração (config testLogin, mantida por decisão do Nikolas e
 *   trocada ao vender): abre o painel SOMENTE com dados locais/demo
 *   deste aparelho — sem sessão do Supabase, a agenda completa do
 *   banco não é baixada (RLS). Sessão demo expira em 8h.
 * - Login real: e-mail + senha via Supabase Auth; o usuário precisa
 *   estar cadastrado em `donos_loja` para enxergar a agenda (RLS).
 *   Cadastro público deve ficar desligado no Supabase Auth.
 */
export function OwnerLogin({
  onAuthenticated,
  notice,
}: {
  onAuthenticated: (email: string | null, mode: OwnerAuthMode) => void;
  /** Aviso vindo do painel (ex.: sessão bloqueada por inatividade). */
  notice?: string;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    if (SHOP_CONFIG.testLogin.enabled && hasTestLoginSession()) {
      onAuthenticated(SHOP_CONFIG.testLogin.username, "test");
      return;
    }
    if (!isSupabaseConfigured) {
      setCheckingSession(false);
      return;
    }
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setCheckingSession(false);
      if (data.session?.user) {
        onAuthenticated(data.session.user.email ?? null, "login");
      }
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        onAuthenticated(session.user.email ?? null, "login");
      }
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const user = username.trim();

    if (
      SHOP_CONFIG.testLogin.enabled &&
      user.toLowerCase() === SHOP_CONFIG.testLogin.username.toLowerCase() &&
      password === SHOP_CONFIG.testLogin.password
    ) {
      try {
        localStorage.setItem(
          TEST_LOGIN_STORAGE_KEY,
          JSON.stringify({ expiresAt: Date.now() + TEST_SESSION_MS }),
        );
      } catch {
        // sem localStorage, entra mesmo assim (sessão só nesta tela)
      }
      onAuthenticated(SHOP_CONFIG.testLogin.username, "test");
      return;
    }

    if (isSupabaseConfigured && user.includes("@")) {
      setLoading(true);
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: user,
        password,
      });
      setLoading(false);
      if (authError || !data.user) {
        setError("Usuário/e-mail ou senha incorretos. Confira e tente de novo.");
        return;
      }
      clearTestLoginSession();
      onAuthenticated(data.user.email ?? user, "login");
      return;
    }

    setError("Usuário/e-mail ou senha incorretos. Confira e tente de novo.");
  }

  if (checkingSession) {
    return (
      <div className="max-w-sm mx-auto p-6 rounded-2xl bg-[#161A22] border border-[#28303F] text-center">
        <p className="text-sm text-[#9CA3AF]" role="status">
          Verificando login…
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-sm mx-auto p-6 rounded-2xl bg-[#161A22] border border-[#28303F] text-center space-y-4">
      <div className="w-12 h-12 rounded-full bg-[#1F2430] text-[#E5A93C] flex items-center justify-center mx-auto">
        <Lock className="w-6 h-6" aria-hidden="true" />
      </div>
      <h2 className="text-xl font-bold text-white">Painel do Proprietário</h2>
      <p className="text-xs text-[#9CA3AF]">Entre com usuário e senha do dono</p>
      {notice && (
        <p className="p-3 rounded-xl bg-[#20200E] border border-[#E5A93C]/40 text-sm text-[#FCD34D] text-left" role="status">
          {notice}
        </p>
      )}

      <form onSubmit={handleLogin} className="space-y-3 text-left">
        <div>
          <label htmlFor="owner-username" className="text-xs font-semibold text-[#9CA3AF]">
            Usuário ou e-mail do dono
          </label>
          <input
            id="owner-username"
            type="text"
            autoComplete="username"
            required
            maxLength={120}
            placeholder="Seu usuário ou e-mail"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full min-w-0 min-h-12 mt-1 p-3 rounded-xl bg-[#0D0F12] border border-[#28303F] text-base text-white outline-none focus:border-[#E5A93C]"
          />
        </div>
        <div>
          <label htmlFor="owner-password" className="text-xs font-semibold text-[#9CA3AF]">
            Senha
          </label>
          <input
            id="owner-password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
            placeholder="Sua senha"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full min-w-0 min-h-12 mt-1 p-3 rounded-xl bg-[#0D0F12] border border-[#28303F] text-base text-white outline-none focus:border-[#E5A93C]"
          />
        </div>
        {error && (
          <p className="text-sm font-semibold text-red-400" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={loading}
          className="w-full min-h-12 py-3 rounded-xl bg-[#E5A93C] text-[#0D0F12] font-bold cursor-pointer disabled:opacity-60"
        >
          {loading ? "Entrando…" : "Entrar no Painel"}
        </button>
      </form>
    </div>
  );
}
