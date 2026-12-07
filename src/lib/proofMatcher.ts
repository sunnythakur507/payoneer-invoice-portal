import { InvoiceRecord, OcrMatchReport } from "@/types/invoice";

export function detectSafeRasterMime(buf: Buffer): {
  mime: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
} | null {
  if (buf.length < 12) return null;
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

export function extractCandidatePayoneerId(rawText: string): string {
  const patterns = [
    /(?:payment\s*id|transaction\s*id|tx\s*id|ref(?:erence)?\s*(?:id|no|#)?|id)\s*[:#-]?\s*([A-Z0-9-]{6,22})/i,
    /\b(PAY-[A-Z0-9-]{4,18})\b/i,
    /\b([0-9]{8,14})\b/,
  ];
  for (const re of patterns) {
    const m = rawText.match(re);
    if (m && m[1]) {
      return m[1].trim().toUpperCase();
    }
  }
  return "";
}

export function evaluatePayoneerProofMatch(
  ocrText: string,
  invoice: InvoiceRecord,
  manualRefOverride?: string
): OcrMatchReport {
  const normalized = ocrText.toLowerCase().replace(/\s+/g, " ");
  const noCommas = normalized.replaceAll(",", "");

  // 1. Company name word match (ignore short connectors < 3 chars)
  const companyTokens = invoice.clientCompany
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  const companyMatched =
    companyTokens.length > 0 &&
    companyTokens.every((tok) => normalized.includes(tok));

  // 2. Invoice number match (#2, Invoice 2, INV-2, or project name + number)
  const invStr = String(invoice.invoiceNumber);
  const invRegex = new RegExp(
    `(?:invoice\\s*(?:#|no\\.?|number)?\\s*[:#-]?\\s*${invStr}\\b|#\\s*${invStr}\\b|inv-${invStr}\\b)`,
    "i"
  );
  const projectTokens = invoice.projectName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  const projectMatched =
    projectTokens.length > 0 &&
    projectTokens.some((tok) => normalized.includes(tok));
  const invoiceNumberMatched =
    invRegex.test(ocrText) ||
    (new RegExp(`\\b${invStr}\\b`).test(ocrText) &&
      (normalized.includes("invoice") || projectMatched));

  // 3. Amount match (e.g. 1050 or 1050.00)
  const amtFixed = invoice.totalAmount.toFixed(2);
  const amtInt = String(Math.round(invoice.totalAmount));
  const amountMatched =
    noCommas.includes(amtFixed) || noCommas.includes(amtInt);

  // 4. Payoneer status keyword match
  const statusKeywords = [
    "completed",
    "paid",
    "received",
    "approved",
    "deposited",
    "transferred",
    "payoneer",
  ];
  const payoneerStatusMatched = statusKeywords.some((kw) =>
    normalized.includes(kw)
  );

  const extractedId =
    (manualRefOverride || "").trim() || extractCandidatePayoneerId(ocrText);

  let score = 0;
  if (companyMatched) score += 30;
  if (invoiceNumberMatched) score += 25;
  if (amountMatched) score += 25;
  if (payoneerStatusMatched) score += 10;
  if (extractedId) score += 10;

  const autoVerified =
    payoneerStatusMatched &&
    Boolean(extractedId || amountMatched) &&
    (companyMatched || invoiceNumberMatched || (amountMatched && projectMatched));

  const matchedParts: string[] = [];
  if (companyMatched) matchedParts.push("Client Company");
  if (invoiceNumberMatched) matchedParts.push(`Invoice #${invoice.invoiceNumber}`);
  if (amountMatched) matchedParts.push(`Amount (${amtFixed})`);
  if (extractedId) matchedParts.push(`Payoneer ID (${extractedId})`);
  if (payoneerStatusMatched) matchedParts.push("Completed Status");

  const summary = autoVerified
    ? `Auto-verified via screenshot match: ${matchedParts.join(", ")}.`
    : matchedParts.length > 0
      ? `Partial match (${matchedParts.join(", ")}). Confirm manually or verify clearer proof.`
      : "No matching client company, invoice #, or payment ID text found in screenshot.";

  return {
    companyMatched,
    invoiceNumberMatched,
    amountMatched,
    payoneerStatusMatched,
    extractedPayoneerId: extractedId,
    confidenceScore: Math.min(100, score),
    autoVerified,
    summary,
  };
}
