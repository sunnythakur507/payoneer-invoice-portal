import { jsPDF } from "jspdf";
import { formatPdfTotal } from "@/lib/currency";
import { CurrencyCode, InvoiceRecord, IssuerProfile } from "@/types/invoice";

export interface ReportPdfSummary {
  periodLabel: string;
  companyFilterLabel: string;
  currencyTotals: {
    currency: CurrencyCode;
    completedAmount: number;
    pendingAmount: number;
    invoiceCount: number;
  }[];
  totalHours: number;
  totalInrSettled: number;
  companyBreakdown: {
    companyName: string;
    invoiceCount: number;
    hours: number;
    inrSettled: number;
    totalsByCurrency: string;
  }[];
  invoices: InvoiceRecord[];
}

export function downloadFinancialReportPdf(
  issuer: IssuerProfile,
  summary: ReportPdfSummary
): void {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 16;
  const contentW = pageWidth - marginX * 2;
  const rightX = pageWidth - marginX;

  // Header band
  doc.setFillColor(31, 42, 138);
  doc.rect(marginX, 12, contentW, 2.5, "F");

  let y = 24;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(31, 42, 138);
  doc.text("Earnings & Payoneer Remittance Statement", marginX, y);

  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(80, 88, 100);
  doc.text(
    `${issuer.fullName}  |  ${issuer.cityStateCountry}  |  ${issuer.contactWhatsapp}`,
    marginX,
    y
  );

  y += 5.5;
  doc.setFont("helvetica", "bold");
  doc.setTextColor(184, 15, 94);
  doc.text(
    `Period: ${summary.periodLabel}   •   Company: ${summary.companyFilterLabel}`,
    marginX,
    y
  );

  // Summary box
  y += 8;
  doc.setFillColor(246, 248, 252);
  doc.setDrawColor(215, 222, 234);
  doc.roundedRect(marginX, y, contentW, 26, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(60, 68, 82);
  doc.text("TOTAL INR SETTLED (PAYONEER BANK)", marginX + 5, y + 7);
  doc.setFontSize(14);
  doc.setTextColor(6, 95, 70);
  doc.text(
    `Rs. ${summary.totalInrSettled.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    marginX + 5,
    y + 14.5
  );

  doc.setFontSize(9);
  doc.setTextColor(60, 68, 82);
  doc.text("TOTAL BILLABLE HOURS", marginX + 95, y + 7);
  doc.setFontSize(12);
  doc.setTextColor(24, 28, 36);
  doc.text(`${summary.totalHours} hrs (${summary.invoices.length} invoices)`, marginX + 95, y + 14.5);

  const curLine =
    summary.currencyTotals
      .map(
        (c) =>
          `${c.currency} Received: ${formatPdfTotal(c.completedAmount, c.currency)}`
      )
      .join("   |   ") || "No completed invoices in period";
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(70, 78, 92);
  doc.text(curLine, marginX + 5, y + 22);

  // Company breakdown table
  y += 35;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(31, 42, 138);
  doc.text("Company-Wise Billing Summary", marginX, y);

  y += 4;
  doc.setFillColor(31, 42, 138);
  doc.rect(marginX, y, contentW, 7, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(8.2);
  doc.text("Company", marginX + 2, y + 4.8);
  doc.text("Invoices", marginX + 62, y + 4.8, { align: "right" });
  doc.text("Hours", marginX + 82, y + 4.8, { align: "right" });
  doc.text("Billed Currency", marginX + 125, y + 4.8, { align: "right" });
  doc.text("INR Received", rightX - 2, y + 4.8, { align: "right" });

  y += 7;
  for (let i = 0; i < summary.companyBreakdown.length; i++) {
    const row = summary.companyBreakdown[i];
    if (y > 265) {
      doc.addPage();
      y = 20;
    }
    if (i % 2 === 0) {
      doc.setFillColor(245, 247, 250);
      doc.rect(marginX, y, contentW, 7, "F");
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.setTextColor(30, 35, 45);
    doc.text(row.companyName.slice(0, 28), marginX + 2, y + 4.8);
    doc.text(String(row.invoiceCount), marginX + 62, y + 4.8, { align: "right" });
    doc.text(`${row.hours}h`, marginX + 82, y + 4.8, { align: "right" });
    doc.text(row.totalsByCurrency.slice(0, 22), marginX + 125, y + 4.8, { align: "right" });
    doc.text(
      `Rs. ${row.inrSettled.toLocaleString("en-IN")}`,
      rightX - 2,
      y + 4.8,
      { align: "right" }
    );
    y += 7;
  }

  // Invoice ledger
  y += 10;
  if (y > 245) {
    doc.addPage();
    y = 20;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(31, 42, 138);
  doc.text("Invoice Remittance Ledger", marginX, y);

  y += 4;
  doc.setFillColor(235, 238, 245);
  doc.rect(marginX, y, contentW, 7, "F");
  doc.setTextColor(31, 42, 138);
  doc.setFontSize(8);
  doc.text("#", marginX + 2, y + 4.8);
  doc.text("Date", marginX + 14, y + 4.8);
  doc.text("Client / Project", marginX + 36, y + 4.8);
  doc.text("Status / Payoneer Ref", marginX + 98, y + 4.8);
  doc.text("Amount", marginX + 148, y + 4.8, { align: "right" });
  doc.text("INR Settled", rightX - 2, y + 4.8, { align: "right" });

  y += 7;
  for (let i = 0; i < summary.invoices.length; i++) {
    const inv = summary.invoices[i];
    if (y > 272) {
      doc.addPage();
      y = 20;
    }
    if (i % 2 === 1) {
      doc.setFillColor(249, 250, 252);
      doc.rect(marginX, y, contentW, 7, "F");
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(35, 40, 50);
    doc.text(`#${inv.invoiceNumber}`, marginX + 2, y + 4.8);
    doc.text(inv.submittedDate, marginX + 14, y + 4.8);
    doc.text(
      `${inv.clientCompany} - ${inv.projectName}`.slice(0, 32),
      marginX + 36,
      y + 4.8
    );
    doc.text(
      inv.paymentStatus === "completed"
        ? `Paid (${inv.payoneerRef || inv.verificationMethod})`
        : inv.paymentStatus,
      marginX + 98,
      y + 4.8
    );
    doc.text(formatPdfTotal(inv.totalAmount, inv.currency), marginX + 148, y + 4.8, {
      align: "right",
    });
    doc.text(
      inv.receivedInrAmount ? `Rs. ${inv.receivedInrAmount.toLocaleString("en-IN")}` : "-",
      rightX - 2,
      y + 4.8,
      { align: "right" }
    );
    y += 7;
  }

  const slug = summary.periodLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  doc.save(`financial-report-${slug}.pdf`);
}
