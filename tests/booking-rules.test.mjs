// Regras puras do agendamento (sem rede/banco): funcionamento, grade por
// duração, sinal opcional e bloqueio em produção sem Supabase válido.
// Rodar: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SHOP_CONFIG,
  depositPlan,
  generateSlotsForDate,
  isBookingBlockedWithoutBackend,
  isSlotWithinOpeningHours,
  nextOpenDateISO,
  scheduleLabel,
} from "../src/config/shopConfig.ts";

// 2026-12-13 = domingo; 2026-12-14 = segunda-feira.
const SUNDAY = "2026-12-13";
const MONDAY = "2026-12-14";

test("domingo fechado por padrão e configurável", () => {
  assert.deepEqual(generateSlotsForDate(SUNDAY, 40), []);
  assert.equal(nextOpenDateISO(SUNDAY), MONDAY);
  assert.match(scheduleLabel(), /dom fechado/);
  assert.ok(!SHOP_CONFIG.schedule.openWeekdays.includes(0));
});

test("último horário não estoura o fechamento por duração", () => {
  // Fechamento 20:20, último início da grade 19:40.
  const combo = generateSlotsForDate(MONDAY, 60);
  assert.equal(combo[combo.length - 1], "19:00"); // 19:40+60min = 20:40 > 20:20
  const corte = generateSlotsForDate(MONDAY, 40);
  assert.equal(corte[corte.length - 1], "19:40"); // termina 20:20, cabe
  assert.equal(isSlotWithinOpeningHours(MONDAY, "19:40", 60), false);
  assert.equal(isSlotWithinOpeningHours(MONDAY, "19:40", 40), true);
  assert.equal(isSlotWithinOpeningHours(SUNDAY, "10:20", 40), false);
});

test("sinal opcional: PIX depois de reservar ou total cheio no local", () => {
  assert.deepEqual(depositPlan(70, "pix_after_booking"), {
    total: 70,
    deposit: 14,
    dueAtShop: 56,
  });
  assert.deepEqual(depositPlan(70, "pay_at_shop"), {
    total: 70,
    deposit: 0,
    dueAtShop: 70,
  });
});

test("produção sem Supabase válido bloqueia; dev/demo não", () => {
  assert.equal(
    isBookingBlockedWithoutBackend({ isProduction: true, isSupabaseConfigured: false }),
    true,
  );
  assert.equal(
    isBookingBlockedWithoutBackend({ isProduction: true, isSupabaseConfigured: true }),
    false,
  );
  assert.equal(
    isBookingBlockedWithoutBackend({ isProduction: false, isSupabaseConfigured: false }),
    false,
  );
});

test("grafia Nik e nenhum placeholder legal para o cliente", () => {
  assert.ok(SHOP_CONFIG.barbers.some((b) => b.name === "Nik do Corte"));
  for (const value of Object.values(SHOP_CONFIG.legal)) {
    if (typeof value === "string") assert.ok(!value.includes("[PREENCHER"));
  }
  assert.equal(SHOP_CONFIG.testLogin.enabled, true); // demo login mantido
});

test("painel mobile de bloqueio é testável e sem window.confirm", () => {
  const gestao = readFileSync(
    new URL("../src/components/GestaoExpedienteAdmin.tsx", import.meta.url),
    "utf8",
  );
  for (const id of ["bloqueio-form", "bloqueio-tipo", "bloqueio-data", "bloqueio-salvar"]) {
    assert.match(gestao, new RegExp(`data-testid="${id}"`));
  }
  assert.match(gestao, /min-h-12/);
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.ok(!app.includes("window.confirm"));
  assert.match(app, /data-testid="confirmar-agendamento"/);
  assert.match(app, /env\(safe-area-inset-bottom\)/);
});
