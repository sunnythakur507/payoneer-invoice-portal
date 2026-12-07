"use client";

import React, { useMemo, useState } from "react";
import {
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { CompaniesPanel } from "@/components/CompaniesPanel";
import { InvoiceModal } from "@/components/InvoiceModal";
import { InvoicePreviewCard } from "@/components/InvoicePreviewCard";
import { PayoneerProofModal } from "@/components/PayoneerProofModal";
import { ReportsPanel } from "@/components/ReportsPanel";
import { SecurityAndSettingsPanel } from "@/components/SecurityAndSettingsPanel";
import { SelectDropdown } from "@/components/SelectDropdown";
import {
  csvSafe,
  formatNumberDisplay,
  formatPdfTotal,
  PAYMENT_STATUS_META,
} from "@/lib/currency";
import { resolveInvoiceInr } from "@/lib/fxRates";
import { downloadInvoicePdf } from "@/lib/invoicePdf";
import {
  AdminUserPublic,
  BootstrapPayload,
  ClientCompany,
  CurrencyCode,
  FxRatesSnapshot,
  InvoiceLineItem,
  InvoiceRecord,
  IssuerProfile,
  PasskeyDevicePublic,
  PaymentStatus,
  WorkspaceSummary,
} from "@/types/invoice";

interface InvoiceDashboardProps {
  initialData: BootstrapPayload;
  todayYmd: string;
  onLogout: () => Promise<void>;
  onLogoutAllDevices: () => Promise<void>;
}

type DashboardTab = "invoices" | "companies" | "reports" | "security";

export function InvoiceDashboard({
  initialData,
  todayYmd,
  onLogout,
  onLogoutAllDevices,
}: InvoiceDashboardProps) {
  const [user, setUser] = useState<AdminUserPublic>(initialData.user);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceSummary>(
    initialData.activeWorkspace
  );
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>(
    initialData.workspaces
  );
  const [profile, setProfile] = useState<IssuerProfile>(initialData.profile);
  const [companies, setCompanies] = useState<ClientCompany[]>(
    initialData.companies
  );
  const [invoices, setInvoices] = useState<InvoiceRecord[]>(
    initialData.invoices
  );
  const [passkeys, setPasskeys] = useState<PasskeyDevicePublic[]>(
    initialData.passkeys || []
  );
  const [fxRates, setFxRates] = useState<FxRatesSnapshot>(initialData.fxRates);
  const [refreshingFx, setRefreshingFx] = useState(false);

  const [activeTab, setActiveTab] = useState<DashboardTab>("invoices");
  const [selectedId, setSelectedId] = useState<string>(
    initialData.invoices[0]?.id || ""
  );

  const [statusFilter, setStatusFilter] = useState<PaymentStatus | "all">(
    "all"
  );
  const [currencyFilter, setCurrencyFilter] = useState<CurrencyCode | "all">(
    "all"
  );
  const [companyFilter, setCompanyFilter] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState("");

  const [editingModalInvoice, setEditingModalInvoice] =
    useState<InvoiceRecord | null>(null);
  const [preselectedCompany, setPreselectedCompany] =
    useState<ClientCompany | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [payoneerTarget, setPayoneerTarget] = useState<InvoiceRecord | null>(
    null
  );
  const [loggingOut, setLoggingOut] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  const suggestedInvoiceNumber = useMemo(() => {
    let max = 0;
    for (const inv of invoices) {
      if (inv.invoiceNumber > max) max = inv.invoiceNumber;
    }
    return max + 1;
  }, [invoices]);

  const companyNames = useMemo(() => {
    const set = new Set<string>(companies.map((c) => c.name));
    for (const inv of invoices) {
      if (inv.clientCompany) set.add(inv.clientCompany);
    }
    return Array.from(set).sort();
  }, [companies, invoices]);

  const filteredInvoices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== "all" && inv.paymentStatus !== statusFilter) {
        return false;
      }
      if (currencyFilter !== "all" && inv.currency !== currencyFilter) {
        return false;
      }
      if (
        companyFilter !== "all" &&
        inv.clientCompany.toLowerCase() !== companyFilter.toLowerCase()
      ) {
        return false;
      }
      if (!q) return true;
      return (
        inv.clientCompany.toLowerCase().includes(q) ||
        inv.projectName.toLowerCase().includes(q) ||
        inv.clientCountry.toLowerCase().includes(q) ||
        inv.projectUrl.toLowerCase().includes(q) ||
        String(inv.invoiceNumber).includes(q) ||
        inv.payoneerRef.toLowerCase().includes(q)
      );
    });
  }, [invoices, statusFilter, currencyFilter, companyFilter, searchTerm]);

  const activeInvoice = useMemo(
    () =>
      invoices.find((i) => i.id === selectedId) ||
      filteredInvoices[0] ||
      invoices[0] ||
      null,
    [invoices, selectedId, filteredInvoices]
  );

  const summary = useMemo(() => {
    let usdCompleted = 0;
    let usdPending = 0;
    let cadCompleted = 0;
    let cadPending = 0;
    let totalHours = 0;
    let completedHours = 0;
    let completedCount = 0;
    let pendingCount = 0;
    let inrSettled = 0;
    let inrLiveTotal = 0;

    for (const inv of invoices) {
      totalHours += inv.totalHours;
      const fx = resolveInvoiceInr(inv, fxRates);
      inrLiveTotal += fx.inr;
      if (inv.paymentStatus === "completed") {
        completedCount += 1;
        completedHours += inv.totalHours;
        if (inv.currency === "USD") usdCompleted += inv.totalAmount;
        if (inv.currency === "CAD") cadCompleted += inv.totalAmount;
        inrSettled += fx.inr;
      } else {
        pendingCount += 1;
        if (inv.currency === "USD") usdPending += inv.totalAmount;
        if (inv.currency === "CAD") cadPending += inv.totalAmount;
      }
    }

    return {
      usdCompleted,
      usdPending,
      cadCompleted,
      cadPending,
      totalHours,
      completedHours,
      completedCount,
      pendingCount,
      inrSettled,
      inrLiveTotal,
    };
  }, [invoices, fxRates]);

  const handleRefreshFxRates = async () => {
    setRefreshingFx(true);
    try {
      const res = await fetch("/api/fx?refresh=1", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { fxRates?: FxRatesSnapshot };
        if (json.fxRates) {
          setFxRates(json.fxRates);
          showToast("✓ Live INR exchange rates updated");
        }
      }
    } finally {
      setRefreshingFx(false);
    }
  };

  const handleSaveInvoice = async (payload: {
    id?: string;
    companyId?: string | null;
    invoiceNumber: number;
    submittedDate: string;
    clientCompany: string;
    clientCountry: string;
    payableTo: string;
    projectName: string;
    projectUrl: string;
    currency: CurrencyCode;
    items: InvoiceLineItem[];
    paymentStatus: PaymentStatus;
    paymentMethod: string;
    payoneerRef: string;
    paymentReceivedDate: string | null;
    receivedInrAmount: number | null;
    notes: string;
  }) => {
    const isEdit = Boolean(payload.id);
    const res = await fetch("/api/invoices", {
      method: isEdit ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as {
      invoice?: InvoiceRecord;
      invoices?: InvoiceRecord[];
      companies?: ClientCompany[];
      error?: string;
    };
    if (!res.ok || !json.invoices) {
      throw new Error(json.error || "Failed to save invoice.");
    }
    setInvoices(json.invoices);
    if (json.companies) setCompanies(json.companies);
    if (json.invoice?.id) {
      setSelectedId(json.invoice.id);
    } else if (payload.id) {
      setSelectedId(payload.id);
    }
    setCreateModalOpen(false);
    setEditingModalInvoice(null);
    setPreselectedCompany(null);
    setActiveTab("invoices");
    showToast(
      isEdit
        ? `✓ Invoice #${payload.invoiceNumber} updated in Neon DB`
        : `✓ Invoice #${payload.invoiceNumber} created in Neon DB`
    );
  };

  const handleReopenPending = async (inv: InvoiceRecord) => {
    const res = await fetch("/api/invoices", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark_pending", id: inv.id }),
    });
    const json = (await res.json()) as { invoices?: InvoiceRecord[] };
    if (res.ok && json.invoices) {
      setInvoices(json.invoices);
      showToast(`Invoice #${inv.invoiceNumber} moved back to Pending`);
    }
  };

  const handleDeleteInvoice = async (inv: InvoiceRecord) => {
    const res = await fetch(`/api/invoices?id=${encodeURIComponent(inv.id)}`, {
      method: "DELETE",
    });
    const json = (await res.json()) as { invoices?: InvoiceRecord[] };
    if (res.ok && json.invoices) {
      setInvoices(json.invoices);
      if (selectedId === inv.id) {
        setSelectedId(json.invoices[0]?.id || "");
      }
      showToast(`✓ Invoice #${inv.invoiceNumber} deleted`);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      "Invoice #",
      "Submitted Date",
      "Company",
      "Country",
      "Project Name",
      "Project URL",
      "Hours",
      "Currency",
      "Total Amount",
      "Status",
      "Verification",
      "Payoneer Ref",
      "Received Date",
      "INR Value (Settled/Live FX)",
    ];
    const rows = invoices.map((inv) =>
      [
        inv.invoiceNumber,
        csvSafe(inv.submittedDate),
        csvSafe(inv.clientCompany),
        csvSafe(inv.clientCountry),
        csvSafe(inv.projectName),
        csvSafe(inv.projectUrl),
        inv.totalHours,
        inv.currency,
        inv.totalAmount,
        inv.paymentStatus,
        inv.verificationMethod,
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
    a.download = `invoices-${activeWorkspace.slug}-${todayYmd.replaceAll("/", "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-20 text-slate-900 lg:pb-8">
      {/* Top Executive Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1F2A8A] font-mono text-xs font-bold text-white">
              IN
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                  {profile.fullName}
                </h1>
                {activeWorkspace.isDemo ? (
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                    DEMO MODE
                  </span>
                ) : (
                  <span className="hidden rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 sm:inline-block">
                    Neon DB
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-slate-500">
                @{user.username} • {invoices.length} bills
              </p>
            </div>
          </div>

          {/* Desktop Navigation Tabs */}
          <nav className="hidden items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 lg:flex">
            {(
              [
                { id: "invoices", label: "Invoices", icon: FileText },
                { id: "companies", label: "Companies", icon: Building2 },
                { id: "reports", label: "Year & Month Reports", icon: BarChart3 },
                { id: "security", label: "2FA, Payoneer & Setup", icon: ShieldCheck },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "bg-[#1F2A8A] text-white"
                      : "text-slate-600 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Actions */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPreselectedCompany(null);
                setCreateModalOpen(true);
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#1F2A8A] px-3 py-2 text-xs font-semibold text-white hover:bg-[#192272]"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">New Invoice</span>
              <span className="sm:hidden">New</span>
            </button>

            <button
              type="button"
              disabled={loggingOut}
              onClick={() => {
                setLoggingOut(true);
                void onLogout().finally(() => setLoggingOut(false));
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
              aria-label="Logout"
            >
              {loggingOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {loggingOut ? "Signing out..." : "Logout"}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-3 py-5 sm:px-6 sm:py-6">
        {/* 2FA Recommendation Banner (if neither TOTP 2FA nor Strict Hardware Passkey lock is active) */}
        {!user.totpEnabled &&
        !(user.requirePasskeyAfterPassword && passkeys.length > 0) &&
        activeTab !== "security" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-amber-950">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>Security Notice:</strong> Google Authenticator 2FA is not
                active yet. Enable 2FA so nobody can log in with only a password.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("security")}
              className="rounded-lg bg-amber-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-950"
            >
              Setup 2FA Now →
            </button>
          </div>
        ) : null}

        {activeTab === "companies" ? (
          <CompaniesPanel
            companies={companies}
            invoices={invoices}
            fxRates={fxRates}
            onRefreshCompanies={(next, msg) => {
              setCompanies(next);
              showToast(msg);
            }}
            onCreateInvoiceForCompany={(comp) => {
              setPreselectedCompany(comp);
              setCreateModalOpen(true);
            }}
          />
        ) : activeTab === "reports" ? (
          <ReportsPanel
            profile={profile}
            companies={companies}
            invoices={invoices}
            fxRates={fxRates}
            todayYmd={todayYmd}
            onRefreshFx={() => void handleRefreshFxRates()}
            refreshingFx={refreshingFx}
          />
        ) : activeTab === "security" ? (
          <SecurityAndSettingsPanel
            user={user}
            activeWorkspace={activeWorkspace}
            workspaces={workspaces}
            profile={profile}
            passkeys={passkeys}
            onLogoutAllDevices={onLogoutAllDevices}
            onProfileSaved={(next, msg) => {
              setProfile(next);
              showToast(msg);
            }}
            on2faChanged={(enabled, msg) => {
              setUser((prev) => ({ ...prev, totpEnabled: enabled }));
              showToast(msg);
            }}
            onPasskeysUpdated={(nextKeys, policy, msg) => {
              setPasskeys(nextKeys);
              setUser((prev) => ({
                ...prev,
                requirePasskeyAfterPassword: policy.requirePasskeyAfterPassword,
                passkeyBypassesTotp: policy.passkeyBypassesTotp,
              }));
              showToast(msg);
            }}
            onWorkspaceReplaced={(payload, msg) => {
              if (payload.activeWorkspace) setActiveWorkspace(payload.activeWorkspace);
              if (payload.workspaces) setWorkspaces(payload.workspaces);
              if (payload.profile) setProfile(payload.profile);
              if (payload.companies) setCompanies(payload.companies);
              if (payload.invoices) {
                setInvoices(payload.invoices);
                setSelectedId(payload.invoices[0]?.id || "");
              }
              showToast(msg);
            }}
          />
        ) : (
          <>
            {/* Multi-Currency KPI Strip */}
            <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">
                  CAD Received
                </p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900 sm:text-2xl">
                  {formatNumberDisplay(summary.cadCompleted, "CAD")}
                </p>
                <p className="mt-0.5 text-[11px] text-amber-700">
                  Pend: {formatNumberDisplay(summary.cadPending, "CAD")}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">
                  USD Received
                </p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900 sm:text-2xl">
                  {formatNumberDisplay(summary.usdCompleted, "USD")}
                </p>
                <p className="mt-0.5 text-[11px] text-amber-700">
                  Pend: {formatNumberDisplay(summary.usdPending, "USD")}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">
                  Work Hours
                </p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900 sm:text-2xl">
                  {summary.totalHours}h
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {summary.completedHours}h paid • {summary.completedCount}/
                  {invoices.length}
                </p>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 sm:p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800 sm:text-[11px]">
                  INR Total (Settled + Live FX)
                </p>
                <p className="mt-1 font-mono text-lg font-bold text-emerald-950 sm:text-2xl">
                  ₹{summary.inrLiveTotal.toLocaleString("en-IN")}
                </p>
                <p className="mt-0.5 text-[11px] text-emerald-800">
                  Paid: ₹{summary.inrSettled.toLocaleString("en-IN")} •{" "}
                  {summary.pendingCount} pend
                </p>
              </div>
            </section>

            {/* Live Currency Exchange Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-[11px] text-slate-600">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-bold text-slate-800">
                  Live FX → INR ({fxRates.source === "live" ? "Live" : "Offline Est"}):
                </span>
                <span className="font-mono">
                  1 USD = <strong>₹{fxRates.toInr.USD.toFixed(2)}</strong>
                </span>
                <span className="font-mono">
                  1 CAD = <strong>₹{fxRates.toInr.CAD.toFixed(2)}</strong>
                </span>
                <span className="font-mono">
                  1 GBP = <strong>₹{fxRates.toInr.GBP.toFixed(2)}</strong>
                </span>
                <span className="font-mono">
                  1 EUR = <strong>₹{fxRates.toInr.EUR.toFixed(2)}</strong>
                </span>
              </div>
              <button
                type="button"
                disabled={refreshingFx}
                onClick={() => void handleRefreshFxRates()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3 w-3 ${refreshingFx ? "animate-spin" : ""}`}
                />
                <span>{refreshingFx ? "Updating..." : "Refresh Rates"}</span>
              </button>
            </div>

            {/* Main Workspace Split */}
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Search company, project, #, or Payoneer ID..."
                        className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-xs text-slate-900 focus:border-[#1F2A8A] focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:flex">
                      <SelectDropdown
                        ariaLabel="Filter by company"
                        value={companyFilter}
                        onChange={setCompanyFilter}
                        className="sm:min-w-[140px]"
                        buttonClassName="min-h-[42px]"
                        options={[
                          { value: "all", label: "All Companies" },
                          ...companyNames.map((n) => ({ value: n, label: n })),
                        ]}
                      />
                      <SelectDropdown
                        ariaLabel="Filter by currency"
                        align="right"
                        value={currencyFilter}
                        onChange={(val) =>
                          setCurrencyFilter(val as CurrencyCode | "all")
                        }
                        className="sm:min-w-[125px]"
                        buttonClassName="min-h-[42px]"
                        options={[
                          { value: "all", label: "All Currency" },
                          { value: "CAD", label: "CAD" },
                          { value: "USD", label: "USD" },
                          { value: "INR", label: "INR" },
                          { value: "GBP", label: "GBP" },
                          { value: "EUR", label: "EUR" },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: "all", label: `All (${invoices.length})` },
                          { id: "pending", label: "Pending" },
                          { id: "payoneer_processing", label: "Processing" },
                          { id: "completed", label: "Completed" },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setStatusFilter(tab.id)}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                            statusFilter === tab.id
                              ? "bg-[#1F2A8A] text-white"
                              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={handleExportCsv}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>

                {/* Invoices List */}
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {filteredInvoices.length === 0 ? (
                    <div className="p-10 text-center text-xs text-slate-500">
                      No invoices match your filter. Click <strong>New Invoice</strong>{" "}
                      to create one.
                    </div>
                  ) : (
                    <>
                      {/* Mobile Cards */}
                      <div className="divide-y divide-slate-100 md:hidden">
                        {filteredInvoices.map((inv) => {
                          const active = activeInvoice?.id === inv.id;
                          const meta = PAYMENT_STATUS_META[inv.paymentStatus];
                          return (
                            <div
                              key={inv.id}
                              onClick={() => setSelectedId(inv.id)}
                              className={`space-y-2.5 p-4 ${
                                active ? "bg-indigo-50/50" : "bg-white"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <span className="font-mono text-xs font-bold text-[#1F2A8A]">
                                    #{inv.invoiceNumber}
                                  </span>
                                  <span className="ml-2 text-xs text-slate-500">
                                    {inv.submittedDate}
                                  </span>
                                  <p className="mt-0.5 text-sm font-bold text-slate-900">
                                    {inv.clientCompany} ({inv.clientCountry})
                                  </p>
                                  <p className="text-xs text-slate-600">
                                    {inv.projectName} • {inv.totalHours} hrs
                                  </p>
                                </div>
                                <div className="text-right">
                                  <p className="font-mono text-sm font-bold text-slate-900">
                                    {formatPdfTotal(inv.totalAmount, inv.currency)}
                                  </p>
                                  {inv.currency !== "INR" ? (
                                    <p className="font-mono text-[10px] text-emerald-700">
                                      {(() => {
                                        const fx = resolveInvoiceInr(inv, fxRates);
                                        return fx.isActualSettled
                                          ? `₹${fx.inr.toLocaleString("en-IN")}`
                                          : `≈ ₹${fx.inr.toLocaleString("en-IN")}`;
                                      })()}
                                    </p>
                                  ) : null}
                                  <span
                                    className={`mt-1 inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                                  >
                                    {meta.label}
                                  </span>
                                </div>
                              </div>

                              <div
                                className="flex flex-wrap gap-2 pt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => downloadInvoicePdf(inv, profile)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded bg-[#1F2A8A] px-2.5 py-1.5 text-[11px] font-semibold text-white"
                                >
                                  <Download className="h-3 w-3" />
                                  PDF
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingModalInvoice(inv)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700"
                                >
                                  <Pencil className="h-3 w-3" />
                                  Edit
                                </button>
                                {inv.paymentStatus !== "completed" ? (
                                  <button
                                    type="button"
                                    onClick={() => setPayoneerTarget(inv)}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded bg-emerald-700 px-2.5 py-1.5 text-[11px] font-semibold text-white"
                                  >
                                    <CheckCircle2 className="h-3 w-3" />
                                    Verify Proof
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setPayoneerTarget(inv)}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800"
                                  >
                                    Proof / Edit
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteInvoice(inv)}
                                  aria-label="Delete invoice"
                                  className="ml-auto rounded border border-rose-200 bg-rose-50 p-2 text-rose-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Desktop Table */}
                      <div className="hidden overflow-x-auto md:block">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                            <tr>
                              <th className="px-4 py-3"># / Date</th>
                              <th className="px-4 py-3">Company &amp; Project</th>
                              <th className="px-4 py-3 text-right">Hours</th>
                              <th className="px-4 py-3 text-right">Amount</th>
                              <th className="px-4 py-3">Payoneer Status</th>
                              <th className="px-4 py-3 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredInvoices.map((inv) => {
                              const active = activeInvoice?.id === inv.id;
                              const meta = PAYMENT_STATUS_META[inv.paymentStatus];
                              return (
                                <tr
                                  key={inv.id}
                                  onClick={() => setSelectedId(inv.id)}
                                  className={`cursor-pointer transition ${
                                    active
                                      ? "bg-indigo-50/60"
                                      : "hover:bg-slate-50"
                                  }`}
                                >
                                  <td className="px-4 py-3">
                                    <p className="font-mono font-bold text-[#1F2A8A]">
                                      #{inv.invoiceNumber}
                                    </p>
                                    <p className="text-[11px] text-slate-500">
                                      {inv.submittedDate}
                                    </p>
                                  </td>
                                  <td className="px-4 py-3">
                                    <p className="font-semibold text-slate-900">
                                      {inv.clientCompany}{" "}
                                      <span className="font-normal text-slate-500">
                                        ({inv.clientCountry})
                                      </span>
                                    </p>
                                    <p className="text-[11px] text-slate-600">
                                      {inv.projectName}
                                    </p>
                                  </td>
                                  <td className="px-4 py-3 text-right font-mono font-semibold text-slate-700">
                                    {inv.totalHours}h
                                  </td>
                                  <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                                    {formatPdfTotal(inv.totalAmount, inv.currency)}
                                    {inv.currency !== "INR" ? (
                                      <p className="text-[10px] font-medium text-emerald-700">
                                        {(() => {
                                          const fx = resolveInvoiceInr(inv, fxRates);
                                          return fx.isActualSettled
                                            ? `₹${fx.inr.toLocaleString("en-IN")}`
                                            : `≈ ₹${fx.inr.toLocaleString("en-IN")}`;
                                        })()}
                                      </p>
                                    ) : null}
                                  </td>
                                  <td className="px-4 py-3">
                                    <span
                                      className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                                    >
                                      {meta.label}
                                    </span>
                                  </td>
                                  <td
                                    className="px-4 py-3"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div className="flex items-center justify-end gap-1.5">
                                      <button
                                        type="button"
                                        title="Download PDF"
                                        onClick={() =>
                                          downloadInvoicePdf(inv, profile)
                                        }
                                        className="rounded border border-slate-200 bg-white p-1.5 text-[#1F2A8A] hover:bg-slate-50"
                                      >
                                        <Download className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        title="Edit Invoice"
                                        onClick={() => setEditingModalInvoice(inv)}
                                        className="rounded border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
                                      >
                                        <Pencil className="h-3.5 w-3.5" />
                                      </button>
                                      {inv.paymentStatus !== "completed" ? (
                                        <button
                                          type="button"
                                          title="Upload Payoneer Proof & Verify"
                                          onClick={() => setPayoneerTarget(inv)}
                                          className="rounded bg-emerald-700 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                                        >
                                          Verify
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          title="Reopen as Pending"
                                          onClick={() =>
                                            void handleReopenPending(inv)
                                          }
                                          className="rounded border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50"
                                        >
                                          <Clock className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        title="Delete Invoice"
                                        onClick={() =>
                                          void handleDeleteInvoice(inv)
                                        }
                                        className="rounded border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Right: Exact PDF Live Preview */}
              <div className="lg:col-span-5">
                {activeInvoice ? (
                  <div className="lg:sticky lg:top-20">
                    <InvoicePreviewCard
                      invoice={activeInvoice}
                      issuer={profile}
                      fxRates={fxRates}
                      onEdit={(inv) => setEditingModalInvoice(inv)}
                      onMarkPayoneer={(inv) => setPayoneerTarget(inv)}
                    />
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
                    Select or create an invoice to preview and export PDF.
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>

      {/* Mobile-First Bottom App Navigation */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md lg:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="grid h-16 grid-cols-4 items-center text-[10px] font-semibold">
          {(
            [
              { id: "invoices", label: "Invoices", icon: FileText },
              { id: "companies", label: "Companies", icon: Building2 },
              { id: "reports", label: "Reports", icon: BarChart3 },
              { id: "security", label: "2FA & Setup", icon: ShieldCheck },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex h-full flex-col items-center justify-center gap-1 ${
                  active ? "text-[#1F2A8A]" : "text-slate-500"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast */}
      {toast ? (
        <div className="fixed right-4 bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-xs font-semibold text-white shadow-xl sm:left-auto sm:right-5 lg:bottom-5">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{toast}</span>
        </div>
      ) : null}

      {/* Create / Edit Invoice Modal */}
      {createModalOpen || editingModalInvoice ? (
        <InvoiceModal
          issuer={profile}
          companies={companies}
          existing={editingModalInvoice}
          preselectedCompany={preselectedCompany}
          suggestedInvoiceNumber={suggestedInvoiceNumber}
          defaultDateYmd={todayYmd}
          fxRates={fxRates}
          onClose={() => {
            setCreateModalOpen(false);
            setEditingModalInvoice(null);
            setPreselectedCompany(null);
          }}
          onSave={handleSaveInvoice}
        />
      ) : null}

      {/* Payoneer Screenshot OCR & Manual Verify Modal */}
      {payoneerTarget ? (
        <PayoneerProofModal
          invoice={payoneerTarget}
          todayYmd={todayYmd}
          fxRates={fxRates}
          onClose={() => setPayoneerTarget(null)}
          onCompleted={(nextInvoices, msg) => {
            setInvoices(nextInvoices);
            setPayoneerTarget(null);
            showToast(msg);
          }}
        />
      ) : null}
    </div>
  );
}
