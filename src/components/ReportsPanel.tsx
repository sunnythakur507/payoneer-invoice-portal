"use client";

import React, { useMemo, useState } from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import { SelectDropdown } from "@/components/SelectDropdown";
import { formatPdfTotal } from "@/lib/currency";
import { downloadFinancialReportPdf } from "@/lib/reportPdf";
import {
  ClientCompany,
  CurrencyCode,
  InvoiceRecord,
  IssuerProfile,
} from "@/types/invoice";

interface ReportsPanelProps {
  profile: IssuerProfile;
  companies: ClientCompany[];
  invoices: InvoiceRecord[];
  todayYmd: string;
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
  todayYmd,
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

  const filtered = useMemo(() => {
    return invoices.filter((inv) => {
      const ym = extractYearMonth(inv);
      if (selectedYear !== "all" && ym.year !== selectedYear) return false;
      if (selectedMonth !== "all" && ym.month !== selectedMonth) return false;
      if (
        selectedCompany !== "all" &&
        inv.clientCompany.toLowerCase() !== selectedCompany.toLowerCase()
      ) {
        return false;
      }
      if (statusScope === "completed" && inv.paymentStatus !== "completed") {
        return false;
      }
      return true;
    });
  }, [invoices, selectedYear, selectedMonth, selectedCompany, statusScope]);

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
    let completedInvoices = 0;

    for (const inv of filtered) {
      totalHours += inv.totalHours;
      if (inv.paymentStatus === "completed") {
        completedInvoices += 1;
        totalInrSettled += inv.receivedInrAmount || 0;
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

      // Company breakdown
      const compRow = compMap.get(inv.clientCompany) || {
        name: inv.clientCompany,
        count: 0,
        hours: 0,
        inr: 0,
        byCurrency: new Map(),
      };
      compRow.count += 1;
      compRow.hours += inv.totalHours;
      if (inv.paymentStatus === "completed") {
        compRow.inr += inv.receivedInrAmount || 0;
      }
      compRow.byCurrency.set(
        inv.currency,
        (compRow.byCurrency.get(inv.currency) || 0) + inv.totalAmount
      );
      compMap.set(inv.clientCompany, compRow);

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
      if (inv.paymentStatus === "completed") {
        mRow.inr += inv.receivedInrAmount || 0;
      }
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
      completedInvoices,
      currencyTotals,
      companyBreakdown,
      monthlyMap,
    };
  }, [filtered]);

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
      "INR Settled",
    ];
    const rows = filtered.map((inv) =>
      [
        inv.invoiceNumber,
        inv.submittedDate,
        `"${inv.clientCompany.replaceAll('"', '""')}"`,
        `"${inv.clientCountry.replaceAll('"', '""')}"`,
        `"${inv.projectName.replaceAll('"', '""')}"`,
        inv.totalHours,
        inv.currency,
        inv.totalAmount,
        inv.paymentStatus,
        `"${inv.payoneerRef}"`,
        inv.paymentReceivedDate || "",
        inv.receivedInrAmount ?? "",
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
                totalInrSettled: report.totalInrSettled,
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
            Total INR Earned ({periodLabel})
          </p>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-950">
            ₹{report.totalInrSettled.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs text-emerald-800">
            From {report.completedInvoices} Payoneer completed invoices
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
    </div>
  );
}
