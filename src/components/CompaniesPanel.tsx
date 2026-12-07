"use client";

import React, { useMemo, useState } from "react";
import { Building2, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { SelectDropdown } from "@/components/SelectDropdown";
import { CURRENCY_META, formatPdfTotal } from "@/lib/currency";
import { resolveInvoiceInr } from "@/lib/fxRates";
import {
  ClientCompany,
  CurrencyCode,
  FxRatesSnapshot,
  InvoiceRecord,
} from "@/types/invoice";

interface CompaniesPanelProps {
  companies: ClientCompany[];
  invoices: InvoiceRecord[];
  fxRates?: FxRatesSnapshot | null;
  onRefreshCompanies: (companies: ClientCompany[], msg: string) => void;
  onCreateInvoiceForCompany: (company: ClientCompany) => void;
}

export function CompaniesPanel({
  companies,
  invoices,
  fxRates,
  onRefreshCompanies,
  onCreateInvoiceForCompany,
}: CompaniesPanelProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ClientCompany | null>(null);

  const [name, setName] = useState("");
  const [country, setCountry] = useState("Canada");
  const [defaultCurrency, setDefaultCurrency] = useState<CurrencyCode>("CAD");
  const [defaultRate, setDefaultRate] = useState(30);
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [billingAddress, setBillingAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const statsByCompany = useMemo(() => {
    interface YearStats {
      year: string;
      count: number;
      hours: number;
      completedByCurrency: Record<string, number>;
      pendingByCurrency: Record<string, number>;
      inrSettled: number;
      inrLiveTotal: number;
    }

    const map = new Map<
      string,
      {
        count: number;
        hours: number;
        completedByCurrency: Record<string, number>;
        pendingByCurrency: Record<string, number>;
        inrSettled: number;
        inrLiveTotal: number;
        yearly: YearStats[];
      }
    >();

    const yearMaps = new Map<string, Map<string, YearStats>>();

    for (const inv of invoices) {
      const key =
        inv.companyId ||
        companies.find(
          (c) => c.name.toLowerCase() === inv.clientCompany.toLowerCase()
        )?.id ||
        inv.clientCompany.toLowerCase();

      const bucket = map.get(key) || {
        count: 0,
        hours: 0,
        completedByCurrency: {},
        pendingByCurrency: {},
        inrSettled: 0,
        inrLiveTotal: 0,
        yearly: [],
      };

      const yMap = yearMaps.get(key) || new Map<string, YearStats>();
      const invDate = (inv.paymentReceivedDate || inv.submittedDate || "").trim();
      const year = /^\d{4}/.test(invDate)
        ? invDate.slice(0, 4)
        : new Date().getFullYear().toString();
      const yBucket = yMap.get(year) || {
        year,
        count: 0,
        hours: 0,
        completedByCurrency: {},
        pendingByCurrency: {},
        inrSettled: 0,
        inrLiveTotal: 0,
      };

      const fx = resolveInvoiceInr(inv, fxRates);
      bucket.count += 1;
      bucket.hours += inv.totalHours;
      bucket.inrLiveTotal += fx.inr;
      yBucket.count += 1;
      yBucket.hours += inv.totalHours;
      yBucket.inrLiveTotal += fx.inr;

      if (inv.paymentStatus === "completed") {
        bucket.completedByCurrency[inv.currency] =
          (bucket.completedByCurrency[inv.currency] || 0) + inv.totalAmount;
        yBucket.completedByCurrency[inv.currency] =
          (yBucket.completedByCurrency[inv.currency] || 0) + inv.totalAmount;
        bucket.inrSettled += fx.inr;
        yBucket.inrSettled += fx.inr;
      } else {
        bucket.pendingByCurrency[inv.currency] =
          (bucket.pendingByCurrency[inv.currency] || 0) + inv.totalAmount;
        yBucket.pendingByCurrency[inv.currency] =
          (yBucket.pendingByCurrency[inv.currency] || 0) + inv.totalAmount;
      }

      yMap.set(year, yBucket);
      yearMaps.set(key, yMap);
      map.set(key, bucket);
    }

    for (const [key, bucket] of map.entries()) {
      const yMap = yearMaps.get(key);
      if (yMap) {
        bucket.yearly = Array.from(yMap.values()).sort((a, b) =>
          b.year.localeCompare(a.year)
        );
      }
    }

    return map;
  }, [invoices, companies, fxRates]);

  const openCreate = () => {
    setEditing(null);
    setName("");
    setCountry("Canada");
    setDefaultCurrency("CAD");
    setDefaultRate(30);
    setContactName("");
    setContactEmail("");
    setBillingAddress("");
    setNotes("");
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (comp: ClientCompany) => {
    setEditing(comp);
    setName(comp.name);
    setCountry(comp.country);
    setDefaultCurrency(comp.defaultCurrency);
    setDefaultRate(comp.defaultRate);
    setContactName(comp.contactName);
    setContactEmail(comp.contactEmail);
    setBillingAddress(comp.billingAddress);
    setNotes(comp.notes);
    setError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/companies", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editing?.id,
          name,
          country,
          defaultCurrency,
          defaultRate,
          contactName,
          contactEmail,
          billingAddress,
          notes,
        }),
      });
      const json = (await res.json()) as {
        companies?: ClientCompany[];
        error?: string;
      };
      if (!res.ok || !json.companies) {
        setError(json.error || "Could not save company.");
        return;
      }
      onRefreshCompanies(
        json.companies,
        editing ? `✓ Updated ${name}` : `✓ Added client company ${name}`
      );
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (comp: ClientCompany) => {
    const res = await fetch(`/api/companies?id=${encodeURIComponent(comp.id)}`, {
      method: "DELETE",
    });
    const json = (await res.json()) as { companies?: ClientCompany[] };
    if (res.ok && json.companies) {
      onRefreshCompanies(json.companies, `Removed ${comp.name}`);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Client Companies ({companies.length})
          </h2>
          <p className="text-xs text-slate-600">
            Save client countries, billing currency (USD/CAD), and hourly rates
            for 1-click invoicing &amp; company reports.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#1F2A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#192272]"
        >
          <Plus className="h-4 w-4" />
          <span>Add Client Company</span>
        </button>
      </div>

      {companies.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
          No client companies saved yet. Click <strong>Add Client Company</strong>{" "}
          or create any invoice to auto-register the company.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {companies.map((comp) => {
            const st =
              statsByCompany.get(comp.id) ||
              statsByCompany.get(comp.name.toLowerCase());
            const completedStr = st
              ? Object.entries(st.completedByCurrency)
                  .map(([cur, val]) => formatPdfTotal(val, cur as CurrencyCode))
                  .join(" + ")
              : "";
            const pendingStr = st
              ? Object.entries(st.pendingByCurrency)
                  .map(([cur, val]) => formatPdfTotal(val, cur as CurrencyCode))
                  .join(" + ")
              : "";

            return (
              <div
                key={comp.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-[#1F2A8A]">
                        <Building2 className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          {comp.name}
                        </h3>
                        <p className="text-xs text-slate-500">
                          {comp.country} • {comp.defaultCurrency} @ $
                          {comp.defaultRate}/hr
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(comp)}
                        aria-label="Edit company"
                        className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(comp)}
                        aria-label="Delete company"
                        className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 space-y-3 rounded-lg bg-slate-50 p-3 text-xs">
                    <div className="flex items-center justify-between border-b border-slate-200/70 pb-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Lifetime Earnings (All Years)
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-slate-600">
                        {st?.count || 0} inv • {st?.hours || 0}h
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-[11px] text-slate-500">
                          Lifetime INR (Live FX)
                        </span>
                        <p className="font-mono text-sm font-bold text-emerald-700">
                          ₹{(st?.inrLiveTotal || 0).toLocaleString("en-IN")}
                        </p>
                        {st && st.inrLiveTotal !== st.inrSettled ? (
                          <p className="font-mono text-[10px] text-slate-500">
                            Settled: ₹{st.inrSettled.toLocaleString("en-IN")}
                          </p>
                        ) : null}
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500">
                          Paid / Pending
                        </span>
                        {completedStr ? (
                          <p className="font-mono font-bold text-emerald-800">
                            {completedStr}
                          </p>
                        ) : (
                          <p className="font-mono text-slate-500">
                            Paid: None yet
                          </p>
                        )}
                        {pendingStr ? (
                          <p className="font-mono text-[11px] font-semibold text-amber-700">
                            +{pendingStr} pend
                          </p>
                        ) : null}
                      </div>
                    </div>

                    {st && st.yearly.length > 0 ? (
                      <div className="border-t border-slate-200/70 pt-2">
                        <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Per-Year Breakdown
                        </p>
                        <div className="space-y-1.5">
                          {st.yearly.map((yr) => {
                            const yrPaid = Object.entries(yr.completedByCurrency)
                              .map(([cur, val]) =>
                                formatPdfTotal(val, cur as CurrencyCode)
                              )
                              .join(" + ");
                            const yrPend = Object.entries(yr.pendingByCurrency)
                              .map(([cur, val]) =>
                                formatPdfTotal(val, cur as CurrencyCode)
                              )
                              .join(" + ");
                            return (
                              <div
                                key={yr.year}
                                className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]"
                              >
                                <div>
                                  <span className="font-mono font-bold text-slate-900">
                                    {yr.year}
                                  </span>
                                  <span className="ml-1.5 text-slate-500">
                                    {yr.count} inv • {yr.hours}h
                                  </span>
                                </div>
                                <div className="text-right font-mono">
                                  <span className="font-semibold text-slate-900">
                                    {yrPaid || yrPend || "-"}
                                  </span>
                                  {yrPaid && yrPend ? (
                                    <span className="ml-1 text-[10px] text-amber-700">
                                      (+{yrPend})
                                    </span>
                                  ) : null}
                                  <span className="ml-2 text-emerald-700">
                                    {yr.inrSettled === yr.inrLiveTotal
                                      ? `₹${yr.inrLiveTotal.toLocaleString("en-IN")}`
                                      : `≈ ₹${yr.inrLiveTotal.toLocaleString("en-IN")}`}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onCreateInvoiceForCompany(comp)}
                  className="min-h-[40px] w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-black"
                >
                  + Create {comp.defaultCurrency} Invoice
                </button>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs">
          <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editing ? `Edit ${editing.name}` : "Add Client Company"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold text-slate-700">
                    Company Name *
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Sorted Media"
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Country *
                  </label>
                  <input
                    required
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Default Currency
                  </label>
                  <SelectDropdown
                    ariaLabel="Default Currency"
                    value={defaultCurrency}
                    onChange={(val) => setDefaultCurrency(val as CurrencyCode)}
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
                <div>
                  <label className="font-semibold text-slate-700">
                    Default Hourly Rate
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    value={defaultRate}
                    onChange={(e) =>
                      setDefaultRate(Number(e.target.value) || 0)
                    }
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Contact Name
                  </label>
                  <input
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700">
                    Contact Email
                  </label>
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700">
                  Billing Address / Notes
                </label>
                <input
                  value={billingAddress}
                  onChange={(e) => setBillingAddress(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {error ? (
                <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                  {error}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={saving}
                className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#1F2A8A] py-2.5 text-sm font-semibold text-white hover:bg-[#192272]"
              >
                <Save className="h-4 w-4" />
                <span>{saving ? "Saving..." : "Save Company"}</span>
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
