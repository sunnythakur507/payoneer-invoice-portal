"use client";

import React, { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import {
  CheckCircle2,
  Loader2,
  ScanSearch,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { formatPdfTotal, toInputDate, toSlashDate } from "@/lib/currency";
import { convertToInr, getRateToInr } from "@/lib/fxRates";
import {
  evaluatePayoneerProofMatch,
  extractCandidatePayoneerId,
} from "@/lib/proofMatcher";
import { FxRatesSnapshot, InvoiceRecord } from "@/types/invoice";

interface PayoneerProofModalProps {
  invoice: InvoiceRecord;
  todayYmd: string;
  fxRates?: FxRatesSnapshot | null;
  onClose: () => void;
  onCompleted: (invoices: InvoiceRecord[], message: string) => void;
}

export function PayoneerProofModal({
  invoice,
  todayYmd,
  fxRates,
  onClose,
  onCompleted,
}: PayoneerProofModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [existingProofUrl, setExistingProofUrl] = useState<string | null>(null);

  const [scanningOcr, setScanningOcr] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrText, setOcrText] = useState(invoice.ocrExtractedText || "");

  const [payoneerRef, setPayoneerRef] = useState(invoice.payoneerRef || "");
  const [receivedDate, setReceivedDate] = useState(
    invoice.paymentReceivedDate
      ? toInputDate(invoice.paymentReceivedDate)
      : toInputDate(todayYmd)
  );
  const liveInrEstimate = convertToInr(
    invoice.totalAmount,
    invoice.currency,
    fxRates
  );
  const [inrAmount, setInrAmount] = useState(
    invoice.receivedInrAmount
      ? String(invoice.receivedInrAmount)
      : String(liveInrEstimate)
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverFeedback, setServerFeedback] = useState<string | null>(null);

  // Load previously uploaded proof screenshot if one already exists in Neon DB
  useEffect(() => {
    if (!invoice.proofId) return;
    let active = true;
    fetch(`/api/invoices/verify-proof?proofId=${encodeURIComponent(invoice.proofId)}`)
      .then(async (res) => {
        if (!res.ok || !active) return;
        const json = (await res.json()) as {
          proof?: { image_data_url?: string; extracted_text?: string };
        };
        if (json.proof?.image_data_url) {
          setExistingProofUrl(json.proof.image_data_url);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [invoice.proofId]);

  const liveMatch = useMemo(() => {
    if (!ocrText.trim() && !payoneerRef.trim()) return null;
    return evaluatePayoneerProofMatch(ocrText, invoice, payoneerRef);
  }, [ocrText, invoice, payoneerRef]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setServerFeedback(null);
    setSelectedFile(file);

    const objUrl = URL.createObjectURL(file);
    setPreviewUrl(objUrl);

    // Run real browser OCR via tesseract.js to read Payment ID, Company, Invoice # & Status
    setScanningOcr(true);
    setOcrProgress(5);
    try {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("eng", 1, {
        logger: (m: { status?: string; progress?: number }) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") {
            setOcrProgress(Math.max(10, Math.round(m.progress * 100)));
          }
        },
      });
      const result = await worker.recognize(file);
      await worker.terminate();

      const extracted = result.data.text || "";
      setOcrText(extracted);
      const candidateId = extractCandidatePayoneerId(extracted);
      if (candidateId && !payoneerRef.trim()) {
        setPayoneerRef(candidateId);
      }
      setOcrProgress(100);
    } catch {
      setServerFeedback(
        "Automatic OCR could not read text cleanly (offline or low contrast). Your screenshot is still attached—you can verify manually below."
      );
    } finally {
      setScanningOcr(false);
    }
  };

  const submitVerification = async (mode: "ocr_auto" | "manual_admin") => {
    setSubmitting(true);
    setError(null);
    setServerFeedback(null);
    try {
      const fd = new FormData();
      fd.append("invoiceId", invoice.id);
      fd.append("mode", mode);
      fd.append("ocrText", ocrText);
      fd.append("payoneerRef", payoneerRef.trim());
      fd.append("receivedDate", toSlashDate(receivedDate));
      fd.append("receivedInrAmount", inrAmount.trim());
      if (selectedFile) {
        fd.append("file", selectedFile);
      }

      const res = await fetch("/api/invoices/verify-proof", {
        method: "POST",
        body: fd,
      });
      const json = (await res.json()) as {
        verified?: boolean;
        invoices?: InvoiceRecord[];
        matchReport?: { summary?: string };
        error?: string;
      };

      if (!res.ok) {
        setError(json.error || "Proof verification failed.");
        return;
      }

      if (json.verified && json.invoices) {
        onCompleted(
          json.invoices,
          mode === "manual_admin"
            ? `✓ Invoice #${invoice.invoiceNumber} verified manually & marked Completed`
            : `✓ Payoneer proof matched! Invoice #${invoice.invoiceNumber} marked Completed`
        );
      } else {
        setServerFeedback(
          json.matchReport?.summary ||
            "Screenshot saved, but automatic match was partial. Review details and use Manual Verify if payment is confirmed in your Payoneer account."
        );
        if (json.invoices) {
          onCompleted(
            json.invoices,
            "Screenshot uploaded & stored in Neon DB (Pending verification)"
          );
        }
      }
    } catch {
      setError("Network error uploading Payoneer screenshot.");
    } finally {
      setSubmitting(false);
    }
  };

  const displayImage = previewUrl || existingProofUrl;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-xs sm:p-5">
      <div className="max-h-[94dvh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 sm:text-lg">
              Verify Payoneer Payment — Invoice #{invoice.invoiceNumber}
            </h2>
            <p className="text-xs text-slate-500">
              {invoice.clientCompany} • {invoice.projectName} •{" "}
              <strong className="text-slate-800">
                {formatPdfTotal(invoice.totalAmount, invoice.currency)}
              </strong>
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

        <div className="space-y-5 p-5 sm:p-6">
          {/* Step 1: Upload Screenshot Proof */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-900">
                  1. Upload Payoneer Completed Screenshot (PNG / JPG / WebP)
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  System scans the screenshot to match Payment ID, Client Company (
                  {invoice.clientCompany}), Invoice #{invoice.invoiceNumber}, or Amount.
                </p>
              </div>
              <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#1F2A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#192272]">
                <Upload className="h-3.5 w-3.5" />
                <span>{selectedFile ? "Change Screenshot" : "Upload Payoneer Photo"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => void handleFileSelect(e)}
                  className="hidden"
                />
              </label>
            </div>

            {scanningOcr ? (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-900">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Scanning Payoneer screenshot text ({ocrProgress}%)...</span>
              </div>
            ) : null}

            <div className="mt-4 grid gap-4 md:grid-cols-12">
              <div className="md:col-span-5">
                {displayImage ? (
                  <div className="relative h-48 w-full overflow-hidden rounded-lg border border-slate-200 bg-white">
                    <Image
                      src={displayImage}
                      alt="Payoneer payment proof"
                      fill
                      unoptimized
                      className="object-contain p-1"
                    />
                  </div>
                ) : (
                  <div className="flex h-48 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-4 text-center text-xs text-slate-500">
                    <ScanSearch className="mb-2 h-6 w-6 text-slate-400" />
                    <p>No Payoneer screenshot uploaded yet.</p>
                  </div>
                )}
              </div>

              <div className="space-y-3 md:col-span-7">
                {liveMatch ? (
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800">
                        Automated Receipt Match
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[11px] font-bold ${
                          liveMatch.autoVerified
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {liveMatch.confidenceScore}% Score
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        {liveMatch.companyMatched ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <span>Company ({invoice.clientCompany})</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {liveMatch.invoiceNumberMatched ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <span>Invoice #{invoice.invoiceNumber}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {liveMatch.amountMatched ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <span>Amount ({invoice.totalAmount.toFixed(2)})</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {liveMatch.payoneerStatusMatched ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <span>Payoneer Completed Text</span>
                      </div>
                    </div>

                    <p className="border-t border-slate-100 pt-1.5 text-[11px] text-slate-600">
                      {liveMatch.summary}
                    </p>
                  </div>
                ) : null}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Detected / Extracted OCR Text (Editable if OCR missed a digit)
                  </label>
                  <textarea
                    rows={3}
                    value={ocrText}
                    onChange={(e) => setOcrText(e.target.value)}
                    placeholder="Extracted Payoneer screenshot text appears here..."
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Step 2: Payoneer Payout Details */}
          <div className="grid gap-3 sm:grid-cols-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700">
                Payoneer Payment ID / Ref
              </label>
              <input
                value={payoneerRef}
                onChange={(e) => setPayoneerRef(e.target.value)}
                placeholder="e.g. 784920145 / PAY-..."
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700">
                Date Received *
              </label>
              <input
                type="date"
                required
                value={receivedDate}
                onChange={(e) => setReceivedDate(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-1">
                <label className="block font-semibold text-slate-700">
                  Net INR Credited in Bank (₹)
                </label>
                {invoice.currency !== "INR" ? (
                  <button
                    type="button"
                    onClick={() => setInrAmount(String(liveInrEstimate))}
                    className="text-[10px] font-semibold text-[#1F2A8A] underline"
                  >
                    Live FX ≈ ₹{liveInrEstimate.toLocaleString("en-IN")}
                  </button>
                ) : null}
              </div>
              <input
                type="number"
                step="0.01"
                min={0}
                value={inrAmount}
                onChange={(e) => setInrAmount(e.target.value)}
                placeholder={`1 ${invoice.currency} = ₹${getRateToInr(invoice.currency, fxRates).toFixed(2)}`}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm font-bold"
              />
            </div>
          </div>

          {serverFeedback ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {serverFeedback}
            </p>
          ) : null}

          {error ? (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </p>
          ) : null}

          {/* Action Buttons: Auto-OCR Verification OR Manual Admin Override */}
          <div className="flex flex-col gap-2.5 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>

            <button
              type="button"
              disabled={submitting || scanningOcr}
              onClick={() => void submitVerification("manual_admin")}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>Manual Admin Verify &amp; Complete</span>
            </button>

            <button
              type="button"
              disabled={submitting || scanningOcr || !selectedFile}
              onClick={() => void submitVerification("ocr_auto")}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {submitting
                  ? "Verifying..."
                  : "Auto-Match Screenshot & Complete"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
