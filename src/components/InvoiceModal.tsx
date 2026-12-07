"use client";

import React, { useMemo, useState } from "react";
import { Plus, Save, Trash2, X } from "lucide-react";
import { SelectDropdown } from "@/components/SelectDropdown";
import {
  computeInvoiceTotals,
  CURRENCY_META,
  formatMoney,
  formatPdfTotal,
  toInputDate,
  toSlashDate,
} from "@/lib/currency";
import { convertToInr, getRateToInr } from "@/lib/fxRates";
import {
  ClientCompany,
  CurrencyCode,
  FxRatesSnapshot,
  InvoiceLineItem,
  InvoiceRecord,
  IssuerProfile,
  PaymentStatus,
} from "@/types/invoice";

interface InvoiceModalProps {
  issuer: IssuerProfile;
  companies: ClientCompany[];
  existing: InvoiceRecord | null;
  preselectedCompany?: ClientCompany | null;
  suggestedInvoiceNumber: number;
  defaultDateYmd: string;
  fxRates?: FxRatesSnapshot | null;
  onClose: () => void;
  onSave: (payload: {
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
  }) => Promise<void>;
}

const QUICK_COUNTRIES = ["Canada", "USA", "United Kingdom", "Australia", "India"];

export function InvoiceModal({
  issuer,
  companies,
  existing,
  preselectedCompany,
  suggestedInvoiceNumber,
  defaultDateYmd,
  fxRates,
  onClose,
  onSave,
}: InvoiceModalProps) {
  const [companyId, setCompanyId] = useState<string>(
    existing?.companyId || preselectedCompany?.id || ""
  );
  const [invoiceNumber, setInvoiceNumber] = useState<number>(
    existing?.invoiceNumber ?? suggestedInvoiceNumber
  );
  const [submittedDate, setSubmittedDate] = useState<string>(
    toInputDate(existing?.submittedDate || defaultDateYmd)
  );
  const [clientCompany, setClientCompany] = useState(
    existing?.clientCompany || preselectedCompany?.name || ""
  );
  const [clientCountry, setClientCountry] = useState(
    existing?.clientCountry || preselectedCompany?.country || "Canada"
  );
  const [payableTo, setPayableTo] = useState(
    existing?.payableTo || issuer.fullName
  );
  const [projectName, setProjectName] = useState(existing?.projectName || "");
  const [projectUrl, setProjectUrl] = useState(existing?.projectUrl || "");
  const [currency, setCurrency] = useState<CurrencyCode>(
    existing?.currency ||
      preselectedCompany?.defaultCurrency ||
      issuer.defaultCurrency ||
      "CAD"
  );
  const [items, setItems] = useState<InvoiceLineItem[]>(
    existing?.items && existing.items.length > 0
      ? existing.items
      : [
          {
            id: "row-1",
            projectTitle: "",
            description: "Pages design and development",
            hoursQty: 10,
            rate: preselectedCompany?.defaultRate || issuer.defaultHourlyRate || 30,
          },
        ]
  );

  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>(
    existing?.paymentStatus || "pending"
  );
  const [paymentMethod, setPaymentMethod] = useState(
    existing?.paymentMethod || "Payoneer"
  );
  const [payoneerRef, setPayoneerRef] = useState(existing?.payoneerRef || "");
  const [paymentReceivedDate, setPaymentReceivedDate] = useState(
    existing?.paymentReceivedDate
      ? toInputDate(existing.paymentReceivedDate)
      : toInputDate(defaultDateYmd)
  );
  const [receivedInrAmount, setReceivedInrAmount] = useState(
    existing?.receivedInrAmount ? String(existing.receivedInrAmount) : ""
  );
  const [notes, setNotes] = useState(existing?.notes || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totals = useMemo(() => computeInvoiceTotals(items), [items]);

  const handleAddItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: `row-${Date.now()}-${prev.length + 1}`,
        projectTitle: projectName || "",
        description: "",
        hoursQty: 1,
        rate: issuer.defaultHourlyRate || 30,
      },
    ]);
  };

  const handleItemChange = <K extends keyof InvoiceLineItem>(
    idx: number,
    key: K,
    value: InvoiceLineItem[K]
  ) => {
    setItems((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [key]: value } : row))
    );
  };

  const handleRemoveItem = (idx: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSelectSavedCompany = (selectedCompanyId: string) => {
    setCompanyId(selectedCompanyId);
    const found = companies.find((c) => c.id === selectedCompanyId);
    if (!found) return;
    setClientCompany(found.name);
    setClientCountry(found.country);
    setCurrency(found.defaultCurrency);
    if (!existing) {
      setItems((prev) =>
        prev.map((row) => ({ ...row, rate: found.defaultRate }))
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientCompany.trim() || !projectName.trim()) {
      setError("Company Name and Project Name are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const normalizedItems = items.map((item) => ({
        ...item,
        projectTitle: item.projectTitle.trim() || projectName.trim(),
      }));
      await onSave({
        id: existing?.id,
        companyId: companyId || null,
        invoiceNumber: Math.max(1, Number(invoiceNumber) || 1),
        submittedDate: toSlashDate(submittedDate),
        clientCompany: clientCompany.trim(),
        clientCountry: clientCountry.trim() || "Canada",
        payableTo: payableTo.trim() || issuer.fullName,
        projectName: projectName.trim(),
        projectUrl: projectUrl.trim(),
        currency,
        items: normalizedItems,
        paymentStatus,
        paymentMethod: paymentMethod.trim() || "Payoneer",
        payoneerRef: payoneerRef.trim(),
        paymentReceivedDate:
          paymentStatus === "completed" ? toSlashDate(paymentReceivedDate) : null,
        receivedInrAmount:
          receivedInrAmount.trim() !== ""
            ? Math.max(0, Number(receivedInrAmount) || 0)
            : null,
        notes: notes.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save invoice.");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-5">
      <div className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {existing
                ? `Edit Invoice #${existing.invoiceNumber}`
                : `Create Invoice #${suggestedInvoiceNumber}`}
            </h2>
            <p className="text-xs text-slate-500">
              Saved directly to Neon Postgres • Instant PDF generation
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-5 sm:p-6">
          {/* Top Metadata */}
          <div className="grid gap-3.5 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Invoice # *
              </label>
              <input
                type="number"
                min={1}
                required
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(Number(e.target.value) || 1)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Submitted Date *
              </label>
              <input
                type="date"
                required
                value={submittedDate}
                onChange={(e) => setSubmittedDate(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Billing Currency *
              </label>
              <SelectDropdown
                ariaLabel="Billing Currency"
                align="right"
                value={currency}
                onChange={(val) => setCurrency(val as CurrencyCode)}
                className="mt-1 w-full"
                buttonClassName="min-h-[42px] border-slate-300 text-sm"
                options={(Object.keys(CURRENCY_META) as CurrencyCode[]).map(
                  (code) => ({
                    value: code,
                    label: CURRENCY_META[code].label,
                  })
                )}
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            {companies.length > 0 ? (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Select Saved Client Company (Auto-fills Country, Currency &amp; Rate)
                </label>
                <SelectDropdown
                  ariaLabel="Select Saved Client Company"
                  value={companyId}
                  onChange={handleSelectSavedCompany}
                  className="mt-1 w-full"
                  buttonClassName="min-h-[42px] border-slate-300 bg-slate-50 text-sm"
                  options={[
                    {
                      value: "",
                      label: "-- Enter New / Custom Company Below --",
                    },
                    ...companies.map((c) => ({
                      value: c.id,
                      label: `${c.name} (${c.country} • ${c.defaultCurrency} @ $${c.defaultRate}/hr)`,
                    })),
                  ]}
                />
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Company / Client Name (Invoice for) *
              </label>
              <input
                required
                value={clientCompany}
                onChange={(e) => setClientCompany(e.target.value)}
                placeholder="e.g. Sorted Media"
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Country *
              </label>
              <input
                required
                value={clientCountry}
                onChange={(e) => setClientCountry(e.target.value)}
                placeholder="e.g. Canada"
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {QUICK_COUNTRIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setClientCountry(c)}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      clientCountry === c
                        ? "bg-[#1F2A8A] text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Project Name *
              </label>
              <input
                required
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="e.g. CNPEA Project"
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Project URL
              </label>
              <input
                value={projectUrl}
                onChange={(e) => setProjectUrl(e.target.value)}
                placeholder="https://cnpea.wpengine.com/"
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">
                Payable To
              </label>
              <input
                value={payableTo}
                onChange={(e) => setPayableTo(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Billable Hours / Line Items */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Billable Hours &amp; Work Items ({currency})
              </h3>
              <button
                type="button"
                onClick={handleAddItem}
                className="inline-flex items-center gap-1 rounded-md bg-[#1F2A8A] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#192272]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Row</span>
              </button>
            </div>

            <div className="space-y-3">
              {items.map((item, idx) => {
                const lineTotal =
                  (Number(item.hoursQty) || 0) * (Number(item.rate) || 0);
                return (
                  <div
                    key={item.id}
                    className="grid gap-2.5 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-slate-500">
                        Project / Label
                      </label>
                      <input
                        value={item.projectTitle}
                        onChange={(e) =>
                          handleItemChange(idx, "projectTitle", e.target.value)
                        }
                        placeholder={projectName || "Project"}
                        className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-slate-500">
                        Work Description *
                      </label>
                      <input
                        required
                        value={item.description}
                        onChange={(e) =>
                          handleItemChange(idx, "description", e.target.value)
                        }
                        placeholder="Pages design and development"
                        className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:col-span-5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500">
                          Hours/Qty
                        </label>
                        <input
                          type="number"
                          step="0.25"
                          min={0}
                          required
                          value={item.hoursQty}
                          onChange={(e) =>
                            handleItemChange(
                              idx,
                              "hoursQty",
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                          className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500">
                          Rate ({CURRENCY_META[currency].linePrefix})
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          required
                          value={item.rate}
                          onChange={(e) =>
                            handleItemChange(
                              idx,
                              "rate",
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                          className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs font-bold"
                        />
                      </div>
                      <div className="flex flex-col justify-between">
                        <span className="text-[11px] font-semibold text-slate-500">
                          Total
                        </span>
                        <div className="flex items-center justify-between gap-1 py-1.5">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {formatMoney(lineTotal, currency)}
                          </span>
                          {items.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              aria-label="Remove item"
                              className="rounded p-1 text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs font-bold">
              <span className="text-slate-600">
                Total Spent Hours: <span className="font-mono text-slate-900">{totals.totalHours} hrs</span>
              </span>
              <div className="text-right">
                <span className="text-sm text-[#1F2A8A]">
                  Total Due:{" "}
                  <span className="font-mono">
                    {formatPdfTotal(totals.totalAmount, currency)}
                  </span>
                </span>
                {currency !== "INR" ? (
                  <p className="text-[11px] font-semibold text-emerald-700">
                    Live FX: ≈ ₹
                    {convertToInr(totals.totalAmount, currency, fxRates).toLocaleString(
                      "en-IN"
                    )}{" "}
                    (1 {currency} = ₹{getRateToInr(currency, fxRates).toFixed(2)})
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          {/* Payoneer Payment Status Section */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Payoneer Payment Status &amp; Payout Details
            </h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">
                  Payment Status
                </label>
                <SelectDropdown
                  ariaLabel="Payment Status"
                  value={paymentStatus}
                  onChange={(val) => {
                    const nextStatus = val as PaymentStatus;
                    setPaymentStatus(nextStatus);
                    if (
                      nextStatus === "completed" &&
                      !receivedInrAmount.trim() &&
                      totals.totalAmount > 0
                    ) {
                      setReceivedInrAmount(
                        String(convertToInr(totals.totalAmount, currency, fxRates))
                      );
                    }
                  }}
                  className="mt-1 w-full"
                  buttonClassName="border-slate-300"
                  options={[
                    { value: "pending", label: "Pending Payment" },
                    {
                      value: "payoneer_processing",
                      label: "Payoneer Processing",
                    },
                    {
                      value: "completed",
                      label: "Completed (Payoneer Received)",
                    },
                  ]}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">
                  Payment Gateway
                </label>
                <input
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">
                  Payoneer Transaction / Ref ID
                </label>
                <input
                  value={payoneerRef}
                  onChange={(e) => setPayoneerRef(e.target.value)}
                  placeholder="Optional Payoneer Ref #"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs"
                />
              </div>
            </div>

            {paymentStatus === "completed" ? (
              <div className="grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Payoneer Received Date
                  </label>
                  <input
                    type="date"
                    value={paymentReceivedDate}
                    onChange={(e) => setPaymentReceivedDate(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Settled Amount in INR (₹)
                    </label>
                    {currency !== "INR" ? (
                      <button
                        type="button"
                        onClick={() =>
                          setReceivedInrAmount(
                            String(
                              convertToInr(totals.totalAmount, currency, fxRates)
                            )
                          )
                        }
                        className="text-[10px] font-semibold text-[#1F2A8A] underline"
                      >
                        Fill ≈ ₹
                        {convertToInr(totals.totalAmount, currency, fxRates).toLocaleString(
                          "en-IN"
                        )}
                      </button>
                    ) : null}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={receivedInrAmount}
                    onChange={(e) => setReceivedInrAmount(e.target.value)}
                    placeholder={`Auto ≈ ${convertToInr(totals.totalAmount, currency, fxRates)}`}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs"
                  />
                </div>
              </div>
            ) : null}

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">
                Internal Notes
              </label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional milestone or Payoneer note..."
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
          </div>

          {error ? (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#1F2A8A] px-5 py-2 text-xs font-semibold text-white hover:bg-[#192272] disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              <span>
                {saving
                  ? "Saving to Neon..."
                  : existing
                    ? "Update Invoice"
                    : "Save Invoice Record"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
