"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Pencil,
} from "lucide-react";
import {
  formatMoney,
  formatPdfTotal,
  PAYMENT_STATUS_META,
} from "@/lib/currency";
import { resolveInvoiceInr } from "@/lib/fxRates";
import { downloadInvoicePdf, previewInvoicePdf } from "@/lib/invoicePdf";
import { FxRatesSnapshot, InvoiceRecord, IssuerProfile } from "@/types/invoice";

interface InvoicePreviewCardProps {
  invoice: InvoiceRecord;
  issuer: IssuerProfile;
  fxRates?: FxRatesSnapshot | null;
  onEdit: (invoice: InvoiceRecord) => void;
  onMarkPayoneer: (invoice: InvoiceRecord) => void;
}

export function InvoicePreviewCard({
  invoice,
  issuer,
  fxRates,
  onEdit,
  onMarkPayoneer,
}: InvoicePreviewCardProps) {
  const [includePaidStamp, setIncludePaidStamp] = useState(false);
  const statusMeta = PAYMENT_STATUS_META[invoice.paymentStatus];
  const inrInfo = resolveInvoiceInr(invoice, fxRates);

  const cleanUrl = (invoice.projectUrl || "").trim();
  const safeHref = cleanUrl
    ? /^https?:\/\//i.test(cleanUrl)
      ? cleanUrl
      : `https://${cleanUrl}`
    : "";

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-bold text-slate-900">
                Invoice #{invoice.invoiceNumber}
              </span>
              <span
                className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
              >
                {statusMeta.label}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {invoice.clientCompany} • {invoice.currency}
              {invoice.currency !== "INR" ? (
                <span className="ml-1.5 font-mono font-semibold text-emerald-700">
                  •{" "}
                  {inrInfo.isActualSettled
                    ? `Settled ₹${inrInfo.inr.toLocaleString("en-IN")}`
                    : `≈ ₹${inrInfo.inr.toLocaleString("en-IN")} (live FX)`}
                </span>
              ) : null}
              {invoice.payoneerRef ? ` • Payoneer Ref: ${invoice.payoneerRef}` : ""}
              {invoice.verificationMethod && invoice.verificationMethod !== "unverified"
                ? ` • ${
                    invoice.verificationMethod === "ocr_auto"
                      ? "Verified via Screenshot OCR"
                      : "Verified Manually"
                  }`
                : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onEdit(invoice)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>

            {invoice.paymentStatus !== "completed" ? (
              <button
                type="button"
                onClick={() => onMarkPayoneer(invoice)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Mark Payoneer Paid</span>
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {invoice.paymentStatus === "completed" ? (
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={includePaidStamp}
                onChange={(e) => setIncludePaidStamp(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>Show &ldquo;PAID VIA PAYONEER&rdquo; stamp on PDF</span>
            </label>
          ) : (
            <span className="text-xs text-slate-500">
              Ready for PDF export matching your template
            </span>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                previewInvoicePdf(invoice, issuer, {
                  showPayoneerPaidStamp: includePaidStamp,
                })
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Preview PDF</span>
            </button>

            <button
              type="button"
              onClick={() =>
                downloadInvoicePdf(invoice, issuer, {
                  showPayoneerPaidStamp: includePaidStamp,
                })
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#1F2A8A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#192272]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live Paper Preview matching Attached Sample PDF */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7">
        {/* Top Navy Bar */}
        <div className="h-2 w-full bg-[#1F2A8A]" />

        {/* Issuer Header */}
        <div className="mt-5 space-y-0.5">
          <h2 className="text-2xl font-normal text-[#4E5BC6]">
            {issuer.fullName}
          </h2>
          <p className="text-xs text-[#5C626C]">{issuer.addressLine}</p>
          {issuer.pinCode ? (
            <p className="text-xs text-[#5C626C]">
              Pin Code : {issuer.pinCode}
            </p>
          ) : null}
          {issuer.cityStateCountry ? (
            <p className="text-xs text-[#5C626C]">
              City : {issuer.cityStateCountry}
            </p>
          ) : null}
          {issuer.contactWhatsapp ? (
            <p className="text-xs text-[#5C626C]">
              Contact/WhatsApp : {issuer.contactWhatsapp}
            </p>
          ) : null}
        </div>

        {/* Invoice Title + Submitted Date */}
        <div className="mt-6">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-3xl font-bold tracking-tight text-[#1F2A8A]">
                Invoice
              </p>
              <p className="mt-1 text-xs font-bold text-[#B80F5E]">
                Submitted on {invoice.submittedDate}
              </p>
            </div>
            {includePaidStamp && invoice.paymentStatus === "completed" ? (
              <span className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-800">
                PAID VIA PAYONEER
              </span>
            ) : null}
          </div>
        </div>

        {/* 3-Column Metadata */}
        <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-3 text-xs sm:grid-cols-3">
          <div>
            <p className="font-bold text-[#555A62]">Invoice for</p>
            <p className="mt-0.5 text-[#5C626C]">{invoice.clientCompany}</p>
          </div>
          <div>
            <p className="font-bold text-[#555A62]">Payable to</p>
            <p className="mt-0.5 text-[#5C626C]">
              {invoice.payableTo || issuer.fullName}
            </p>
          </div>
          <div>
            <p className="font-bold text-[#555A62]">Invoice #</p>
            <p className="mt-0.5 text-[#5C626C]">{invoice.invoiceNumber}</p>
          </div>
          <div>
            <p className="font-bold text-[#555A62]">Country</p>
            <p className="mt-0.5 text-[#5C626C]">{invoice.clientCountry}</p>
          </div>
          <div className="col-span-2">
            <p className="font-bold text-[#555A62]">Project</p>
            {safeHref ? (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-0.5 inline-flex items-center gap-1 break-all text-[#2B62B8] underline"
              >
                <span>{cleanUrl}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <p className="mt-0.5 text-[#5C626C]">{invoice.projectName}</p>
            )}
          </div>
        </div>

        <div className="mt-4 ml-8 border-t border-slate-300" />

        {/* Line Items Table */}
        <div className="mt-7">
          <div className="grid grid-cols-12 gap-2 pb-1.5 text-[11px] font-bold text-[#1F2A8A]">
            <span className="col-span-6">Description</span>
            <span className="col-span-2 text-right">Hours/Qty</span>
            <span className="col-span-2 text-right">Rate</span>
            <span className="col-span-2 text-right">Total price</span>
          </div>

          <div className="space-y-1">
            {invoice.items.map((item, idx) => {
              const lineTotal =
                (Number(item.hoursQty) || 0) * (Number(item.rate) || 0);
              return (
                <div
                  key={item.id}
                  className={`grid grid-cols-12 items-start gap-2 px-1.5 py-2 text-[11px] ${
                    idx % 2 === 0 ? "bg-[#EEF0F3]" : "bg-white"
                  }`}
                >
                  <div className="col-span-6 grid gap-1 sm:grid-cols-12">
                    <span className="font-semibold text-slate-900 sm:col-span-5">
                      {item.projectTitle || invoice.projectName}
                    </span>
                    <span className="text-[#5C626C] sm:col-span-7">
                      {item.description}
                    </span>
                  </div>
                  <span className="col-span-2 text-right tabular-nums text-[#5C626C]">
                    {item.hoursQty}
                  </span>
                  <span className="col-span-2 text-right tabular-nums text-[#5C626C]">
                    {formatMoney(item.rate, invoice.currency)}
                  </span>
                  <span className="col-span-2 text-right tabular-nums text-[#5C626C]">
                    {formatMoney(lineTotal, invoice.currency)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mt-4 border-t border-slate-300 pt-2.5">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-slate-900">Total Amount Due</span>
              <div className="flex items-center gap-5">
                <span className="text-[#1F2A8A]">Total</span>
                <span className="tabular-nums text-slate-950">
                  {formatPdfTotal(invoice.totalAmount, invoice.currency)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
