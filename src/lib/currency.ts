import { CurrencyCode, InvoiceLineItem, PaymentStatus } from "@/types/invoice";

export const CURRENCY_META: Record<
  CurrencyCode,
  {
    code: CurrencyCode;
    label: string;
    linePrefix: string;
    totalPrefix: string;
  }
> = {
  CAD: {
    code: "CAD",
    label: "CAD (Canadian Dollar — CA$)",
    linePrefix: "$",
    totalPrefix: "CA$ ",
  },
  USD: {
    code: "USD",
    label: "USD (US Dollar — $)",
    linePrefix: "$",
    totalPrefix: "US$ ",
  },
  INR: {
    code: "INR",
    label: "INR (Indian Rupee — ₹)",
    linePrefix: "₹",
    totalPrefix: "INR ",
  },
  GBP: {
    code: "GBP",
    label: "GBP (British Pound — £)",
    linePrefix: "£",
    totalPrefix: "GBP £",
  },
  EUR: {
    code: "EUR",
    label: "EUR (Euro — €)",
    linePrefix: "€",
    totalPrefix: "EUR €",
  },
};

export const PAYMENT_STATUS_META: Record<
  PaymentStatus,
  {
    label: string;
    badgeClass: string;
  }
> = {
  pending: {
    label: "Pending Payment",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
  payoneer_processing: {
    label: "Payoneer Processing",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-800",
  },
  completed: {
    label: "Completed (Payoneer)",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
};

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const meta = CURRENCY_META[currency] || CURRENCY_META.USD;
  const formatted = Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${meta.linePrefix}${formatted}`;
}

export function formatPdfTotal(amount: number, currency: CurrencyCode): string {
  const meta = CURRENCY_META[currency] || CURRENCY_META.USD;
  const formatted = Number(amount || 0).toFixed(2);
  // Matches sample style ("CA$ 1050.00" / "US$ 1050.00") while clean for large totals
  const num = Number(amount || 0);
  if (num >= 10000) {
    return `${meta.totalPrefix}${num.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `${meta.totalPrefix}${formatted}`;
}

export function formatNumberDisplay(value: number, currency: CurrencyCode): string {
  const meta = CURRENCY_META[currency] || CURRENCY_META.USD;
  return `${meta.totalPrefix}${Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPdfLineCurrency(amount: number, currency: CurrencyCode): string {
  const meta = CURRENCY_META[currency] || CURRENCY_META.USD;
  const prefix = meta.linePrefix === "₹" ? "Rs. " : meta.linePrefix;
  return `${prefix}${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function computeInvoiceTotals(items: InvoiceLineItem[]): {
  totalHours: number;
  totalAmount: number;
} {
  let totalHours = 0;
  let totalAmount = 0;
  for (const item of items) {
    const hrs = Math.max(0, Number(item.hoursQty) || 0);
    const rate = Math.max(0, Number(item.rate) || 0);
    totalHours += hrs;
    totalAmount += hrs * rate;
  }
  return {
    totalHours: Math.round(totalHours * 100) / 100,
    totalAmount: Math.round(totalAmount * 100) / 100,
  };
}

export function toInputDate(slashDate: string): string {
  return slashDate.replaceAll("/", "-");
}

export function toSlashDate(dashDate: string): string {
  return dashDate.replaceAll("-", "/");
}

/** Escapes CSV spreadsheet formula triggers (=, +, -, @, tab, cr) and quotes safely. */
export function csvSafe(raw: string | number | null | undefined): string {
  const str = String(raw ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replaceAll('"', '""')}"`;
}
