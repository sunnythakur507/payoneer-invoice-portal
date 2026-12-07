import { jsPDF } from "jspdf";
import { formatPdfLineCurrency, formatPdfTotal } from "@/lib/currency";
import { InvoiceRecord, IssuerProfile } from "@/types/invoice";

export interface PdfExportOptions {
  showPayoneerPaidStamp?: boolean;
}

export function buildInvoicePdfDoc(
  invoice: InvoiceRecord,
  issuer: IssuerProfile,
  options?: PdfExportOptions
): jsPDF {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 24;
  const contentWidth = pageWidth - marginX * 2;
  const rightEdge = pageWidth - marginX;

  // Color palette tuned to the attached Sunny Thakur invoice design
  const navyRgb: [number, number, number] = [31, 42, 138]; // #1F2A8A
  const nameBlueRgb: [number, number, number] = [78, 91, 198]; // #4E5BC6
  const bodyGreyRgb: [number, number, number] = [92, 98, 108]; // #5C626C
  const darkInkRgb: [number, number, number] = [24, 28, 36];
  const magentaRgb: [number, number, number] = [184, 15, 94]; // #B80F5E
  const linkBlueRgb: [number, number, number] = [43, 98, 184];
  const ruleGreyRgb: [number, number, number] = [196, 200, 208];
  const rowStripeRgb: [number, number, number] = [238, 240, 243];

  // 1. Top Full-Width Royal Navy Bar
  doc.setFillColor(...navyRgb);
  doc.rect(marginX, 11, contentWidth, 2.8, "F");

  // 2. Issuer Identity Header (Sunny Thakur block)
  let y = 27;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(21);
  doc.setTextColor(...nameBlueRgb);
  doc.text(issuer.fullName, marginX, y);

  y += 6.2;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...bodyGreyRgb);
  const addressLines = [
    issuer.addressLine,
    issuer.pinCode ? `Pin Code : ${issuer.pinCode}` : "",
    issuer.cityStateCountry ? `City : ${issuer.cityStateCountry}` : "",
    issuer.contactWhatsapp
      ? `Contact/WhatsApp : ${issuer.contactWhatsapp}`
      : "",
  ].filter(Boolean);

  for (const line of addressLines) {
    doc.text(line, marginX, y);
    y += 4.8;
  }

  // Optional clean Paid Stamp badge on top right if Payoneer receipt requested
  if (options?.showPayoneerPaidStamp && invoice.paymentStatus === "completed") {
    doc.setDrawColor(16, 128, 86);
    doc.setFillColor(236, 253, 245);
    doc.roundedRect(rightEdge - 48, 22, 48, 13, 1.5, 1.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(6, 95, 70);
    doc.text("PAID VIA PAYONEER", rightEdge - 24, 27.8, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.text(
      invoice.paymentReceivedDate
        ? `Received: ${invoice.paymentReceivedDate}`
        : "Payment Completed",
      rightEdge - 24,
      32.5,
      { align: "center" }
    );
  }

  // 3. Large Indigo "Invoice" Heading + Crimson "Submitted on YYYY/MM/DD"
  y += 8.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(27);
  doc.setTextColor(...navyRgb);
  doc.text("Invoice", marginX, y);

  y += 6.8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...magentaRgb);
  doc.text(`Submitted on ${invoice.submittedDate}`, marginX, y);

  // 4. Three-Column Invoice Metadata Section
  y += 12.5;
  const col1X = marginX;
  const col2X = marginX + 54;
  const col3X = marginX + 104;

  // Labels Row 1
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.8);
  doc.setTextColor(...bodyGreyRgb);
  doc.text("Invoice for", col1X, y);
  doc.text("Payable to", col2X, y);
  doc.text("Invoice #", col3X, y);

  // Values Row 1
  y += 5.4;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...bodyGreyRgb);
  doc.text(invoice.clientCompany || "-", col1X, y, { maxWidth: 48 });
  doc.text(invoice.payableTo || issuer.fullName, col2X, y, { maxWidth: 44 });
  doc.text(String(invoice.invoiceNumber), col3X, y);

  // Labels Row 2
  y += 7.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.8);
  doc.setTextColor(...bodyGreyRgb);
  doc.text("Country", col1X, y);
  doc.text("Project", col2X, y);

  // Values Row 2
  y += 5.4;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...bodyGreyRgb);
  doc.text(invoice.clientCountry || "-", col1X, y, { maxWidth: 48 });

  const cleanUrl = (invoice.projectUrl || "").trim();
  const projectDisplay = cleanUrl || invoice.projectName || "-";
  if (cleanUrl) {
    const href = /^https?:\/\//i.test(cleanUrl)
      ? cleanUrl
      : `https://${cleanUrl}`;
    doc.setTextColor(...linkBlueRgb);
    doc.textWithLink(projectDisplay, col2X, y, { url: href });
    const linkWidth = Math.min(82, doc.getTextWidth(projectDisplay));
    doc.setDrawColor(...linkBlueRgb);
    doc.setLineWidth(0.25);
    doc.line(col2X, y + 0.8, col2X + linkWidth, y + 0.8);
  } else {
    doc.text(projectDisplay, col2X, y, { maxWidth: 80 });
  }

  // Divider line directly below Metadata (matching sample screenshot)
  y += 6.5;
  doc.setDrawColor(...ruleGreyRgb);
  doc.setLineWidth(0.3);
  doc.line(marginX + 24, y, rightEdge, y);

  // 5. Work Description & Hours/Rate Line Items Table
  y += 18;
  const colDescProjectW = 30;
  const colHoursX = rightEdge - 48;
  const colRateX = rightEdge - 25;
  const colTotalX = rightEdge;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.8);
  doc.setTextColor(...navyRgb);
  doc.text("Description", marginX, y);
  doc.text("Hours/Qty", colHoursX, y, { align: "right" });
  doc.text("Rate", colRateX, y, { align: "right" });
  doc.text("Total price", colTotalX, y, { align: "right" });

  y += 3.5;

  invoice.items.forEach((item, index) => {
    const lineTitle = item.projectTitle || invoice.projectName;
    const descLines = doc.splitTextToSize(item.description || "-", 54) as string[];
    const titleLines = doc.splitTextToSize(lineTitle || "-", colDescProjectW - 2) as string[];
    const lineCount = Math.max(descLines.length, titleLines.length, 1);
    const rowHeight = Math.max(8, lineCount * 4.6 + 3.4);

    if (y + rowHeight > 265) {
      doc.addPage();
      y = 20;
    }

    if (index % 2 === 0) {
      doc.setFillColor(...rowStripeRgb);
      doc.rect(marginX, y, contentWidth, rowHeight, "F");
    }

    const textY = y + 5.2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    doc.setTextColor(...darkInkRgb);
    doc.text(titleLines, marginX + 2, textY);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.2);
    doc.setTextColor(...bodyGreyRgb);
    doc.text(descLines, marginX + colDescProjectW + 1, textY);

    const hoursLabel = Number.isInteger(Number(item.hoursQty))
      ? String(item.hoursQty)
      : Number(item.hoursQty).toFixed(2);
    const rateLabel = formatPdfLineCurrency(item.rate, invoice.currency);
    const lineTotal = (Number(item.hoursQty) || 0) * (Number(item.rate) || 0);
    const totalLabel = formatPdfLineCurrency(lineTotal, invoice.currency);

    doc.text(hoursLabel, colHoursX, textY, { align: "right" });
    doc.text(rateLabel, colRateX, textY, { align: "right" });
    doc.text(totalLabel, colTotalX - 2, textY, { align: "right" });

    y += rowHeight;
  });

  // 6. Bottom Hairline Rule & Total Amount Due
  y += 5.5;
  doc.setDrawColor(...ruleGreyRgb);
  doc.setLineWidth(0.3);
  doc.line(marginX, y, rightEdge, y);

  y += 6.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...darkInkRgb);
  doc.text("Total Amount Due", marginX, y);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...navyRgb);
  doc.text("Total", colRateX + 2, y, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.8);
  doc.setTextColor(...darkInkRgb);
  doc.text(formatPdfTotal(invoice.totalAmount, invoice.currency), colTotalX - 1, y, {
    align: "right",
  });

  // Subtle Payoneer reference line when receipt option enabled
  if (
    options?.showPayoneerPaidStamp &&
    invoice.paymentStatus === "completed" &&
    invoice.payoneerRef
  ) {
    y += 10;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...bodyGreyRgb);
    doc.text(
      `Payment Method: ${invoice.paymentMethod || "Payoneer"}  |  Transaction Ref: ${invoice.payoneerRef}`,
      marginX,
      y
    );
  }

  return doc;
}

export function downloadInvoicePdf(
  invoice: InvoiceRecord,
  issuer: IssuerProfile,
  options?: PdfExportOptions
): void {
  const doc = buildInvoicePdfDoc(invoice, issuer, options);
  const safeClient = (invoice.clientCompany || "client")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  doc.save(`invoice-${invoice.invoiceNumber}-${safeClient}-${invoice.currency}.pdf`);
}

export function previewInvoicePdf(
  invoice: InvoiceRecord,
  issuer: IssuerProfile,
  options?: PdfExportOptions
): void {
  const doc = buildInvoicePdfDoc(invoice, issuer, options);
  const blobUrl = doc.output("bloburl");
  window.open(blobUrl, "_blank", "noopener,noreferrer");
}
