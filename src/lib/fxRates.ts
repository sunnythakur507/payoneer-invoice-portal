import {
  CurrencyCode,
  FxRatesSnapshot,
  InvoiceRecord,
} from "@/types/invoice";

const FX_CACHE_TTL_MS = 1000 * 60 * 60 * 3; // 3 hours

// Baseline fallback rates (used only if both live APIs fail or time out)
export const FALLBACK_RATES_TO_INR: Record<CurrencyCode, number> = {
  INR: 1,
  USD: 93.15,
  CAD: 65.26,
  GBP: 120.63,
  EUR: 100.58,
};

const fxGlobal = globalThis as unknown as {
  __payoneerFxCache?: { snapshot: FxRatesSnapshot; expiresAt: number };
};

function sanitizeRateMap(
  rates: Record<string, number> | undefined
): Record<CurrencyCode, number> | null {
  if (!rates) return null;
  const toInr = (code: CurrencyCode, fallback: number): number => {
    if (code === "INR") return 1;
    const inverse = rates[code];
    if (typeof inverse === "number" && inverse > 0) {
      return Number((1 / inverse).toFixed(4));
    }
    return fallback;
  };
  const usd = toInr("USD", 0);
  const cad = toInr("CAD", 0);
  if (!usd || !cad) return null;

  return {
    INR: 1,
    USD: usd,
    CAD: cad,
    GBP: toInr("GBP", FALLBACK_RATES_TO_INR.GBP),
    EUR: toInr("EUR", FALLBACK_RATES_TO_INR.EUR),
  };
}

async function fetchJsonWithTimeout(url: string, ms = 2500): Promise<unknown> {
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(ms),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function getLiveFxRates(options?: {
  forceRefresh?: boolean;
}): Promise<FxRatesSnapshot> {
  const cached = fxGlobal.__payoneerFxCache;
  if (
    !options?.forceRefresh &&
    cached &&
    cached.expiresAt > Date.now()
  ) {
    return cached.snapshot;
  }

  // Primary free FX feed
  try {
    const data = (await fetchJsonWithTimeout(
      "https://open.er-api.com/v6/latest/INR"
    )) as { rates?: Record<string, number> };
    const parsed = sanitizeRateMap(data.rates);
    if (parsed) {
      const snapshot: FxRatesSnapshot = {
        toInr: parsed,
        source: "live",
        updatedAt: new Date().toISOString(),
      };
      fxGlobal.__payoneerFxCache = {
        snapshot,
        expiresAt: Date.now() + FX_CACHE_TTL_MS,
      };
      return snapshot;
    }
  } catch {
    // Fall through to secondary live feed
  }

  // Secondary live FX feed (ECB / Frankfurter)
  try {
    const data = (await fetchJsonWithTimeout(
      "https://api.frankfurter.dev/v1/latest?base=INR"
    )) as { rates?: Record<string, number> };
    const parsed = sanitizeRateMap(data.rates);
    if (parsed) {
      const snapshot: FxRatesSnapshot = {
        toInr: parsed,
        source: "live",
        updatedAt: new Date().toISOString(),
      };
      fxGlobal.__payoneerFxCache = {
        snapshot,
        expiresAt: Date.now() + FX_CACHE_TTL_MS,
      };
      return snapshot;
    }
  } catch {
    // Fall back gracefully
  }

  if (cached) return cached.snapshot;

  return {
    toInr: { ...FALLBACK_RATES_TO_INR },
    source: "fallback",
    updatedAt: new Date().toISOString(),
  };
}

export function getRateToInr(
  currency: CurrencyCode,
  fxRates?: FxRatesSnapshot | null
): number {
  const table = fxRates?.toInr || FALLBACK_RATES_TO_INR;
  return table[currency] ?? FALLBACK_RATES_TO_INR[currency] ?? 1;
}

export function convertToInr(
  amount: number,
  currency: CurrencyCode,
  fxRates?: FxRatesSnapshot | null
): number {
  if (!amount || amount <= 0) return 0;
  if (currency === "INR") return Math.round(amount);
  return Math.round(amount * getRateToInr(currency, fxRates));
}

export function resolveInvoiceInr(
  invoice: Pick<
    InvoiceRecord,
    "receivedInrAmount" | "totalAmount" | "currency" | "paymentStatus"
  >,
  fxRates?: FxRatesSnapshot | null
): { inr: number; isActualSettled: boolean } {
  if (
    invoice.paymentStatus === "completed" &&
    invoice.receivedInrAmount &&
    invoice.receivedInrAmount > 0
  ) {
    return { inr: Math.round(invoice.receivedInrAmount), isActualSettled: true };
  }
  return {
    inr: convertToInr(invoice.totalAmount, invoice.currency, fxRates),
    isActualSettled: false,
  };
}
