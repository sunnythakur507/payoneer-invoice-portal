import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { rejectCrossSite } from "@/lib/auth";
import {
  getInvoiceById,
  getNeonSql,
  listInvoices,
  requireAuthenticatedContext,
} from "@/lib/neonDb";
import {
  detectSafeRasterMime,
  evaluatePayoneerProofMatch,
} from "@/lib/proofMatcher";

const MAX_PROOF_BYTES = 3_500_000; // 3.5 MB safe Neon row budget

export async function GET(request: Request) {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const proofId = searchParams.get("proofId");
  if (!proofId) {
    return NextResponse.json({ error: "proofId is required." }, { status: 400 });
  }

  const sql = getNeonSql();
  const rows = await sql`
    SELECT id, invoice_id, mime_type, image_data_url, extracted_text,
           extracted_payoneer_id, match_report_json, uploaded_by, created_at
    FROM invoice_proofs
    WHERE id = ${proofId} AND workspace_id = ${ctx.activeWorkspaceId}
    LIMIT 1;
  `;

  if (rows.length === 0) {
    return NextResponse.json({ error: "Proof not found." }, { status: 404 });
  }

  return NextResponse.json({ proof: rows[0] });
}

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const invoiceId = String(formData.get("invoiceId") || "").trim();
    const mode = String(formData.get("mode") || "ocr_auto").trim();
    const ocrText = String(formData.get("ocrText") || "").slice(0, 12000);
    const manualRef = String(formData.get("payoneerRef") || "").trim();
    const receivedDate =
      String(formData.get("receivedDate") || "").trim() ||
      new Date().toISOString().slice(0, 10).replaceAll("-", "/");
    const rawInr = String(formData.get("receivedInrAmount") || "").trim();
    const receivedInrAmount =
      rawInr !== "" ? Math.max(0, Number(rawInr) || 0) : null;

    if (!invoiceId) {
      return NextResponse.json(
        { error: "invoiceId is required." },
        { status: 400 }
      );
    }

    const invoice = await getInvoiceById(invoiceId, ctx.activeWorkspaceId);
    if (!invoice) {
      return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
    }

    const fileEntry = formData.get("file");
    let proofId = invoice.proofId;
    const sql = getNeonSql();

    if (fileEntry instanceof File && fileEntry.size > 0) {
      if (fileEntry.size > MAX_PROOF_BYTES) {
        return NextResponse.json(
          { error: "Screenshot must be under 3.5 MB." },
          { status: 400 }
        );
      }

      const buf = Buffer.from(await fileEntry.arrayBuffer());
      const detected = detectSafeRasterMime(buf);
      if (!detected) {
        return NextResponse.json(
          {
            error:
              "Invalid image file. Upload a genuine PNG, JPG, or WebP Payoneer screenshot.",
          },
          { status: 400 }
        );
      }

      const dataUrl = `data:${detected.mime};base64,${buf.toString("base64")}`;
      proofId = `prf-${crypto.randomUUID().slice(0, 12)}`;

      const matchReport = evaluatePayoneerProofMatch(ocrText, invoice, manualRef);

      await sql`
        INSERT INTO invoice_proofs (
          id, workspace_id, invoice_id, mime_type, file_size, image_data_url,
          extracted_text, extracted_payoneer_id, match_report_json, uploaded_by
        )
        VALUES (
          ${proofId},
          ${ctx.activeWorkspaceId},
          ${invoice.id},
          ${detected.mime},
          ${buf.length},
          ${dataUrl},
          ${ocrText},
          ${matchReport.extractedPayoneerId},
          ${JSON.stringify(matchReport)}::jsonb,
          ${ctx.user.username}
        );
      `;

      const shouldVerifyNow =
        mode === "manual_admin" || matchReport.autoVerified;

      if (shouldVerifyNow) {
        const finalRef =
          manualRef || matchReport.extractedPayoneerId || invoice.payoneerRef;
        await sql`
          UPDATE invoices
          SET
            payment_status = 'completed',
            payment_method = 'Payoneer',
            payoneer_ref = ${finalRef},
            payment_received_date = ${receivedDate},
            received_inr_amount = ${receivedInrAmount ?? invoice.receivedInrAmount},
            verification_method = ${mode === "manual_admin" ? "manual_admin" : "ocr_auto"},
            verified_at = NOW(),
            verified_by = ${ctx.user.username},
            proof_id = ${proofId},
            ocr_extracted_text = ${ocrText},
            ocr_match_json = ${JSON.stringify(matchReport)}::jsonb,
            updated_at = NOW()
          WHERE id = ${invoice.id} AND workspace_id = ${ctx.activeWorkspaceId};
        `;
      } else {
        // Save proof & OCR diagnostics without marking completed yet
        await sql`
          UPDATE invoices
          SET
            proof_id = ${proofId},
            ocr_extracted_text = ${ocrText},
            ocr_match_json = ${JSON.stringify(matchReport)}::jsonb,
            updated_at = NOW()
          WHERE id = ${invoice.id} AND workspace_id = ${ctx.activeWorkspaceId};
        `;
      }

      const invoices = await listInvoices(ctx.activeWorkspaceId);
      return NextResponse.json({
        verified: shouldVerifyNow,
        proofId,
        matchReport,
        invoices,
      });
    }

    // No new file uploaded — manual admin verification path
    if (mode === "manual_admin") {
      await sql`
        UPDATE invoices
        SET
          payment_status = 'completed',
          payment_method = 'Payoneer',
          payoneer_ref = ${manualRef || invoice.payoneerRef},
          payment_received_date = ${receivedDate},
          received_inr_amount = ${receivedInrAmount ?? invoice.receivedInrAmount},
          verification_method = 'manual_admin',
          verified_at = NOW(),
          verified_by = ${ctx.user.username},
          updated_at = NOW()
        WHERE id = ${invoice.id} AND workspace_id = ${ctx.activeWorkspaceId};
      `;
      const invoices = await listInvoices(ctx.activeWorkspaceId);
      return NextResponse.json({
        verified: true,
        proofId: invoice.proofId,
        matchReport: invoice.ocrMatchReport,
        invoices,
      });
    }

    return NextResponse.json(
      { error: "Please attach a Payoneer screenshot for automated OCR matching." },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to verify Payoneer payment proof.",
      },
      { status: 500 }
    );
  }
}
