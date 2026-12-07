"use client";

import React, { useMemo, useState } from "react";
import { Download, FileSpreadsheet, RefreshCw } from "lucide-react";
import { SelectDropdown } from "@/components/SelectDropdown";
import { csvSafe, formatPdfTotal } from "@/lib/currency";
import { resolveInvoiceInr } from "@/lib/fxRates";
import { downloadFinancialReportPdf } from "@/lib/reportPdf";
import {
  ClientCompany,
  CurrencyCode,
  FxRatesSnapshot,
  InvoiceRecord,
  IssuerProfile,
} from "@/types/invoice";

interface ReportsPanelProps {
  profile: IssuerProfile;
  companies: ClientCompany[];
  invoices: InvoiceRecord[];
  fxRates?: FxRatesSnapshot | null;
  todayYmd: string;
  onRefreshFx?: () => void;
  refreshingFx?: boolean;
}

const MONTH_NAMES = [
  { num: "01", label: "January" },
  { num: "02", label: "February" },
  { num: "03", label: "March" },
  { num: "04", label: "April" },
  { num: "05", label: "May" },
  { num: "06", label: "June" },
  { num: "07", label: "July" },
  { num: "08", label: "August" },
  { num: "09", label: "September" },
  { num: "10", label: "October" },
  { num: "11", label: "November" },
  { num: "12", label: "December" },
];

function extractYearMonth(inv: InvoiceRecord): { year: string; month: string } {
  const dateSource =
    inv.paymentStatus === "completed" && inv.paymentReceivedDate
      ? inv.paymentReceivedDate
      : inv.submittedDate;
  const parts = dateSource.replaceAll("-", "/").split("/");
  return {
    year: parts[0] || "2026",
    month: (parts[1] || "01").padStart(2, "0"),
  };
}

export function ReportsPanel({
  profile,
  companies,
  invoices,
  fxRates,
  todayYmd,
  onRefreshFx,
  refreshingFx,
}: ReportsPanelProps) {
  const currentYear = todayYmd.slice(0, 4) || "2026";
  const [selectedYear, setSelectedYear] = useState<string>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<string>("all");
  const [selectedCompany, setSelectedCompany] = useState<string>("all");
  const [statusScope, setStatusScope] = useState<"all" | "completed">("all");

  const availableYears = useMemo(() => {
    const set = new Set<string>([currentYear, "2025", "2026", "2027"]);
    for (const inv of invoices) {
      set.add(extractYearMonth(inv).year);
    }
    return Array.from(set).sort().reverse();
  }, [invoices, currentYear]);

  const companyNames = useMemo(() => {
    const names = new Set<string>(companies.map((c) => c.name));
    for (const inv of invoices) {
      if (inv.clientCompany) names.add(inv.clientCompany);
    }
    return Array.from(names).sort();
  }, [companies, invoices]);

  const resolveInvoiceCompany = useMemo(() => {
    const byId = new Map(companies.map((c) => [c.id, c]));
    return (inv: InvoiceRecord) => {
      const matched =
        (inv.companyId && byId.get(inv.companyId)) ||
        companies.find(
          (c) =>
            c.name.trim().toLowerCase() === inv.clientCompany.trim().toLowerCase()
        );
      return matched
        ? { key: matched.id, name: matched.name }
        : {
            key: inv.clientCompany.trim().toLowerCase(),
            name: inv.clientCompany,
          };
    };
  }, [companies]);

  const filtered = useMemo(() => {
    return invoices.filter((inv) => {
      const ym = extractYearMonth(inv);
      if (selectedYear !== "all" && ym.year !== selectedYear) return false;
      if (selectedMonth !== "all" && ym.month !== selectedMonth) return false;
      if (selectedCompany !== "all") {
        const resolved = resolveInvoiceCompany(inv);
        if (
          inv.clientCompany.toLowerCase() !== selectedCompany.toLowerCase() &&
          resolved.name.toLowerCase() !== selectedCompany.toLowerCase()
        ) {
          return false;
        }
      }
      if (statusScope === "completed" && inv.paymentStatus !== "completed") {
        return false;
      }
      return true;
    });
  }, [
    invoices,
    selectedYear,
    selectedMonth,
    selectedCompany,
    statusScope,
    resolveInvoiceCompany,
  ]);

  const report = useMemo(() => {
    const curMap = new Map<
      CurrencyCode,
      { completed: number; pending: number; count: number }
    >();
    const compMap = new Map<
      string,
      {
        name: string;
        count: number;
        hours: number;
        inr: number;
        byCurrency: Map<CurrencyCode, number>;
      }
    >();
    const monthlyMap = new Map<
      string,
      { count: number; hours: number; inr: number; foreignSummary: Map<CurrencyCode, number> }
    >();

    let totalHours = 0;
    let totalInrSettled = 0;
    let totalInrLive = 0;
    let completedInvoices = 0;

    for (const inv of filtered) {
      totalHours += inv.totalHours;
      const fx = resolveInvoiceInr(inv, fxRates);
      totalInrLive += fx.inr;
      if (inv.paymentStatus === "completed") {
        completedInvoices += 1;
        totalInrSettled += fx.inr;
      }

      const cRow = curMap.get(inv.currency) || {
        completed: 0,
        pending: 0,
        count: 0,
      };
      cRow.count += 1;
      if (inv.paymentStatus === "completed") {
        cRow.completed += inv.totalAmount;
      } else {
        cRow.pending += inv.totalAmount;
      }
      curMap.set(inv.currency, cRow);

      // Company breakdown (matched identically to Companies tab)
      const resolvedComp = resolveInvoiceCompany(inv);
      const compRow = compMap.get(resolvedComp.key) || {
        name: resolvedComp.name,
        count: 0,
        hours: 0,
        inr: 0,
        byCurrency: new Map(),
      };
      compRow.count += 1;
      compRow.hours += inv.totalHours;
      compRow.inr += fx.inr;
      compRow.byCurrency.set(
        inv.currency,
        (compRow.byCurrency.get(inv.currency) || 0) + inv.totalAmount
      );
      compMap.set(resolvedComp.key, compRow);

      // Monthly bucket
      const { month } = extractYearMonth(inv);
      const mRow = monthlyMap.get(month) || {
        count: 0,
        hours: 0,
        inr: 0,
        foreignSummary: new Map(),
      };
      mRow.count += 1;
      mRow.hours += inv.totalHours;
      mRow.inr += fx.inr;
      mRow.foreignSummary.set(
        inv.currency,
        (mRow.foreignSummary.get(inv.currency) || 0) + inv.totalAmount
      );
      monthlyMap.set(month, mRow);
    }

    const currencyTotals = Array.from(curMap.entries()).map(([currency, v]) => ({
      currency,
      completedAmount: v.completed,
      pendingAmount: v.pending,
      invoiceCount: v.count,
    }));

    const companyBreakdown = Array.from(compMap.values()).map((c) => ({
      companyName: c.name,
      invoiceCount: c.count,
      hours: c.hours,
      inrSettled: c.inr,
      totalsByCurrency: Array.from(c.byCurrency.entries())
        .map(([cur, amt]) => formatPdfTotal(amt, cur))
        .join(" + "),
    }));

    return {
      totalHours,
      totalInrSettled,
      totalInrLive,
      completedInvoices,
      currencyTotals,
      companyBreakdown,
      monthlyMap,
    };
  }, [filtered, fxRates, resolveInvoiceCompany]);

  const lifetimeAndYearlyByCompany = useMemo(() => {
    interface YearRow {
      year: string;
      count: number;
      hours: number;
      inr: number;
      paidByCurrency: Map<CurrencyCode, number>;
      pendingByCurrency: Map<CurrencyCode, number>;
    }
    interface CompanyLedger {
      companyName: string;
      count: number;
      hours: number;
      lifetimeInr: number;
      paidByCurrency: Map<CurrencyCode, number>;
      pendingByCurrency: Map<CurrencyCode, number>;
      years: YearRow[];
    }

    const map = new Map<string, Omit<CompanyLedger, "years"> & { yearMap: Map<string, YearRow> }>();

    // Seed all known companies by id so invoices linked via companyId aggregate under the exact same company as the Companies tab
    for (const c of companies) {
      map.set(c.id, {
        companyName: c.name,
        count: 0,
        hours: 0,
        lifetimeInr: 0,
        paidByCurrency: new Map(),
        pendingByCurrency: new Map(),
        yearMap: new Map(),
      });
    }

    for (const inv of invoices) {
      if (statusScope === "completed" && inv.paymentStatus !== "completed") {
        continue;
      }
      const resolved = resolveInvoiceCompany(inv);
      const entry = map.get(resolved.key) || {
        companyName: resolved.name,
        count: 0,
        hours: 0,
        lifetimeInr: 0,
        paidByCurrency: new Map(),
        pendingByCurrency: new Map(),
        yearMap: new Map(),
      };

      const { year } = extractYearMonth(inv);
      const yr = entry.yearMap.get(year) || {
        year,
        count: 0,
        hours: 0,
        inr: 0,
        paidByCurrency: new Map(),
        pendingByCurrency: new Map(),
      };

      const fx = resolveInvoiceInr(inv, fxRates);
      entry.count += 1;
      entry.hours += inv.totalHours;
      entry.lifetimeInr += fx.inr;
      yr.count += 1;
      yr.hours += inv.totalHours;
      yr.inr += fx.inr;

      if (inv.paymentStatus === "completed") {
        entry.paidByCurrency.set(
          inv.currency,
          (entry.paidByCurrency.get(inv.currency) || 0) + inv.totalAmount
        );
        yr.paidByCurrency.set(
          inv.currency,
          (yr.paidByCurrency.get(inv.currency) || 0) + inv.totalAmount
        );
      } else {
        entry.pendingByCurrency.set(
          inv.currency,
          (entry.pendingByCurrency.get(inv.currency) || 0) + inv.totalAmount
        );
        yr.pendingByCurrency.set(
          inv.currency,
          (yr.pendingByCurrency.get(inv.currency) || 0) + inv.totalAmount
        );
      }

      entry.yearMap.set(year, yr);
      map.set(resolved.key, entry);
    }

    return Array.from(map.values())
      .map<CompanyLedger>((e) => ({
        companyName: e.companyName,
        count: e.count,
        hours: e.hours,
        lifetimeInr: e.lifetimeInr,
        paidByCurrency: e.paidByCurrency,
        pendingByCurrency: e.pendingByCurrency,
        years: Array.from(e.yearMap.values()).sort((a, b) =>
          b.year.localeCompare(a.year)
        ),
      }))
      .sort((a, b) => b.lifetimeInr - a.lifetimeInr || b.count - a.count);
  }, [invoices, companies, statusScope, fxRates, resolveInvoiceCompany]);

  const periodLabel =
    selectedYear === "all"
      ? "All Years"
      : selectedMonth === "all"
        ? `Full Year ${selectedYear}`
        : `${MONTH_NAMES.find((m) => m.num === selectedMonth)?.label || selectedMonth} ${selectedYear}`;

  const handleDownloadCsv = () => {
    const headers = [
      "Invoice #",
      "Date",
      "Company",
      "Country",
      "Project",
      "Hours",
      "Currency",
      "Amount",
      "Payment Status",
      "Payoneer Ref",
      "Received Date",
      "INR Value (Settled/Live FX)",
    ];
    const rows = filtered.map((inv) =>
      [
        inv.invoiceNumber,
        csvSafe(inv.submittedDate),
        csvSafe(inv.clientCompany),
        csvSafe(inv.clientCountry),
        csvSafe(inv.projectName),
        inv.totalHours,
        inv.currency,
        inv.totalAmount,
        inv.paymentStatus,
        csvSafe(inv.payoneerRef),
        csvSafe(inv.paymentReceivedDate || ""),
        resolveInvoiceInr(inv, fxRates).inr,
      ].join(",")
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `report-${periodLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Annual &amp; Monthly Earnings &amp; INR Reports
          </h2>
          <p className="text-xs text-slate-600">
            Check exact yearly/monthly Payoneer settlements, total INR earned,
            and company-wise totals for tax &amp; accounting.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {onRefreshFx ? (
            <button
              type="button"
              disabled={refreshingFx}
              onClick={onRefreshFx}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshingFx ? "animate-spin" : ""}`}
              />
              <span>{refreshingFx ? "Refreshing FX..." : "Live FX Rates"}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() =>
              downloadFinancialReportPdf(profile, {
                periodLabel,
                companyFilterLabel:
                  selectedCompany === "all" ? "All Companies" : selectedCompany,
                currencyTotals: report.currencyTotals,
                totalHours: report.totalHours,
                totalInrSettled:
                  statusScope === "completed"
                    ? report.totalInrSettled
                    : report.totalInrLive,
                companyBreakdown: report.companyBreakdown,
                invoices: filtered,
              })
            }
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1F2A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#192272]"
          >
            <Download className="h-4 w-4" />
            <span>Export Report PDF</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4">
        <div>
          <label
            htmlFor="report-filter-year"
            className="block text-[11px] font-semibold text-slate-600"
          >
            Year
          </label>
          <SelectDropdown
            id="report-filter-year"
            value={selectedYear}
            onChange={setSelectedYear}
            className="mt-1 w-full"
            buttonClassName="bg-slate-50"
            options={[
              { value: "all", label: "All Years" },
              ...availableYears.map((y) => ({ value: y, label: y })),
            ]}
          />
        </div>

        <div>
          <label
            htmlFor="report-filter-month"
            className="block text-[11px] font-semibold text-slate-600"
          >
            Month
          </label>
          <SelectDropdown
            id="report-filter-month"
            value={selectedMonth}
            onChange={setSelectedMonth}
            className="mt-1 w-full"
            buttonClassName="bg-slate-50"
            options={[
              { value: "all", label: "Full Year (All 12 Months)" },
              ...MONTH_NAMES.map((m) => ({ value: m.num, label: m.label })),
            ]}
          />
        </div>

        <div>
          <label
            htmlFor="report-filter-company"
            className="block text-[11px] font-semibold text-slate-600"
          >
            Company
          </label>
          <SelectDropdown
            id="report-filter-company"
            value={selectedCompany}
            onChange={setSelectedCompany}
            className="mt-1 w-full"
            buttonClassName="bg-slate-50"
            options={[
              { value: "all", label: "All Companies" },
              ...companyNames.map((n) => ({ value: n, label: n })),
            ]}
          />
        </div>

        <div>
          <label
            htmlFor="report-filter-status"
            className="block text-[11px] font-semibold text-slate-600"
          >
            Include Status
          </label>
          <SelectDropdown
            id="report-filter-status"
            align="right"
            value={statusScope}
            onChange={(val) => setStatusScope(val as "all" | "completed")}
            className="mt-1 w-full"
            buttonClassName="bg-slate-50"
            options={[
              { value: "all", label: "All Invoices (Paid + Pending)" },
              { value: "completed", label: "Completed (Payoneer Paid Only)" },
            ]}
          />
        </div>
      </div>

      {/* Period KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800">
            Total INR Value ({periodLabel})
          </p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-950">
            ₹{report.totalInrLive.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs text-emerald-800">
            Settled: ₹{report.totalInrSettled.toLocaleString("en-IN")} ({report.completedInvoices} paid)
            {report.totalInrLive > report.totalInrSettled
              ? ` • +₹${(report.totalInrLive - report.totalInrSettled).toLocaleString("en-IN")} live FX pend`
              : ""}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Foreign Currency Totals ({periodLabel})
          </p>
          <div className="mt-2 space-y-1 text-xs">
            {report.currencyTotals.length === 0 ? (
              <p className="text-slate-400">No invoices in this period</p>
            ) : (
              report.currencyTotals.map((c) => (
                <div key={c.currency} className="flex justify-between font-mono">
                  <span className="font-bold text-slate-900">{c.currency}:</span>
                  <span>
                    <strong className="text-emerald-700">
                      {formatPdfTotal(c.completedAmount, c.currency)}
                    </strong>
                    {c.pendingAmount > 0
                      ? ` (+ ${formatPdfTotal(c.pendingAmount, c.currency)} pend)`
                      : ""}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Work Hours &amp; Bills
          </p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {report.totalHours} hrs
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Across {filtered.length} invoices in {periodLabel}
          </p>
        </div>
      </div>

      {/* Company Breakdown + Monthly Breakdown */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <h3 className="border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
            Company-Wise Revenue ({periodLabel})
          </h3>
          {report.companyBreakdown.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No records in selected filter.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100">
              {report.companyBreakdown.map((row) => (
                <div
                  key={row.companyName}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {row.companyName}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {row.invoiceCount} inv • {row.hours} hrs
                    </p>
                  </div>
                  <div className="text-right font-mono">
                    <p className="font-bold text-slate-900">
                      {row.totalsByCurrency}
                    </p>
                    <p className="text-[11px] text-emerald-700">
                      INR: ₹{row.inrSettled.toLocaleString("en-IN")}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <h3 className="border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
            Month-by-Month Summary ({selectedYear === "all" ? "All Years" : selectedYear})
          </h3>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {MONTH_NAMES.map((m) => {
              const bucket = report.monthlyMap.get(m.num);
              const curText = bucket
                ? Array.from(bucket.foreignSummary.entries())
                    .map(([cur, amt]) => formatPdfTotal(amt, cur))
                    .join(" + ")
                : "";
              return (
                <button
                  key={m.num}
                  type="button"
                  onClick={() =>
                    setSelectedMonth(
                      selectedMonth === m.num ? "all" : m.num
                    )
                  }
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition ${
                    selectedMonth === m.num
                      ? "border-[#1F2A8A] bg-indigo-50"
                      : bucket
                        ? "border-slate-200 bg-slate-50 hover:border-slate-300"
                        : "border-slate-100 bg-white opacity-60"
                  }`}
                >
                  <div>
                    <p className="font-semibold text-slate-900">{m.label}</p>
                    <p className="text-[10px] text-slate-500">
                      {bucket ? `${bucket.count} inv • ${bucket.hours}h` : "0 invoices"}
                    </p>
                  </div>
                  <div className="text-right font-mono">
                    <p className="font-bold text-slate-900">{curText || "-"}</p>
                    {bucket && bucket.inr > 0 ? (
                      <p className="text-[10px] text-emerald-700">
                        ₹{bucket.inr.toLocaleString("en-IN")}
                      </p>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Per-Company Lifetime & Year-by-Year Earnings Ledger */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              All Companies: Lifetime &amp; Per-Year Earnings
            </h3>
            <p className="text-[11px] text-slate-500">
              View every company&apos;s lifetime revenue and year-by-year breakdown. Click any year pill to filter the report above.
            </p>
          </div>
        </div>

        {lifetimeAndYearlyByCompany.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            No companies or invoices recorded yet.
          </p>
        ) : (
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {lifetimeAndYearlyByCompany.map((comp) => {
              const paidStr = Array.from(comp.paidByCurrency.entries())
                .map(([cur, amt]) => formatPdfTotal(amt, cur))
                .join(" + ");
              const pendStr = Array.from(comp.pendingByCurrency.entries())
                .map(([cur, amt]) => formatPdfTotal(amt, cur))
                .join(" + ");

              return (
                <div
                  key={comp.companyName}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        {comp.companyName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Lifetime: {comp.count} invoices • {comp.hours} hrs
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <p className="text-sm font-bold text-emerald-700">
                        ₹{comp.lifetimeInr.toLocaleString("en-IN")}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-800">
                        {paidStr || (pendStr ? "Paid: None" : "No bills yet")}
                        {pendStr
                          ? paidStr
                            ? ` (+${pendStr} pend)`
                            : ` • ${pendStr} pend`
                          : ""}
                      </p>
                    </div>
                  </div>

                  {comp.years.length > 0 ? (
                    <div className="flex flex-wrap gap-2 border-t border-slate-200/80 pt-2.5">
                      {comp.years.map((yr) => {
                        const yPaid = Array.from(yr.paidByCurrency.entries())
                          .map(([cur, amt]) => formatPdfTotal(amt, cur))
                          .join(" + ");
                        const yPend = Array.from(yr.pendingByCurrency.entries())
                          .map(([cur, amt]) => formatPdfTotal(amt, cur))
                          .join(" + ");
                        const isSelected =
                          selectedYear === yr.year &&
                          selectedCompany === comp.companyName;

                        return (
                          <button
                            key={yr.year}
                            type="button"
                            onClick={() => {
                              setSelectedCompany(comp.companyName);
                              setSelectedYear(yr.year);
                              setSelectedMonth("all");
                            }}
                            className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition ${
                              isSelected
                                ? "border-[#1F2A8A] bg-indigo-50 text-[#1F2A8A]"
                                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                            }`}
                          >
                            <span className="font-mono font-bold text-slate-900">
                              {yr.year}:
                            </span>{" "}
                            <span className="font-mono font-semibold">
                              {yPaid || yPend || "-"}
                            </span>
                            {yPaid && yPend ? (
                              <span className="text-amber-700"> (+{yPend})</span>
                            ) : null}{" "}
                            <span className="font-mono text-emerald-700">
                              • ₹{yr.inr.toLocaleString("en-IN")}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      No invoices billed yet for this company.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
