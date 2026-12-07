import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { ensureNeonSchema, getNeonSql, hasDatabaseUrl } from "@/lib/neonDb";

function sha256Equal(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export async function POST(request: Request) {
  if (!hasDatabaseUrl()) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }

  try {
    await ensureNeonSchema();
    const { searchParams } = new URL(request.url);
    const workspaceSlug = (searchParams.get("workspace") || "sunny-thakur").trim();

    // Optional anti-replay timestamp check (reject requests older than 5 minutes)
    const rawTs = request.headers.get("x-webhook-timestamp")?.trim();
    if (rawTs) {
      const tsNum = Number(rawTs);
      const parsedMs = !Number.isNaN(tsNum)
        ? tsNum < 1e12
          ? tsNum * 1000
          : tsNum
        : Date.parse(rawTs);
      if (
        Number.isNaN(parsedMs) ||
        Math.abs(Date.now() - parsedMs) > 5 * 60 * 1000
      ) {
        return NextResponse.json(
          { error: "Expired or invalid webhook timestamp." },
          { status: 401 }
        );
      }
    }

    const rawBody = await request.text();
    const sql = getNeonSql();
    const wsRows = await sql`
      SELECT id, webhook_secret FROM workspaces WHERE slug = ${workspaceSlug} LIMIT 1;
    `;
    if (wsRows.length === 0) {
      return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
    }

    const ws = wsRows[0] as { id: string; webhook_secret: string };
    const providedSecret = request.headers.get("x-webhook-secret") || "";
    const providedSig = request.headers.get("x-payoneer-signature") || "";

    const expectedHmac = crypto
      .createHmac("sha256", ws.webhook_secret)
      .update(rawTs ? `${rawTs}.${rawBody}` : rawBody)
      .digest("hex");
    const legacyHmac = crypto
      .createHmac("sha256", ws.webhook_secret)
      .update(rawBody)
      .digest("hex");

    const secretMatches = sha256Equal(providedSecret, ws.webhook_secret);
    const hmacMatches =
      sha256Equal(providedSig, expectedHmac) ||
      sha256Equal(providedSig, legacyHmac);

    if (!secretMatches && !hmacMatches) {
      return NextResponse.json(
        { error: "Invalid webhook signature or secret." },
        { status: 401 }
      );
    }

    const payload = JSON.parse(rawBody) as {
      invoiceNumber?: number | string;
      payoneerRef?: string;
      paymentId?: string;
      clientCompany?: string;
      amount?: number;
      currency?: string;
      receivedInrAmount?: number;
      receivedDate?: string;
    };

    const payoneerRef = String(
      payload.payoneerRef || payload.paymentId || ""
    ).trim();
    const invNum = Number(payload.invoiceNumber);
    const clientName = (payload.clientCompany || "").trim();

    if (payoneerRef) {
      const dupCheck = await sql`
        SELECT id FROM webhook_events
        WHERE workspace_id = ${ws.id} AND payoneer_ref = ${payoneerRef}
        LIMIT 1;
      `;
      if (dupCheck.length > 0) {
        return NextResponse.json(
          { error: "Duplicate or replayed Payoneer transaction reference." },
          { status: 409 }
        );
      }
    }

    let targetId: string | null = null;
    if (!Number.isNaN(invNum) && invNum > 0) {
      const byNum = await sql`
        SELECT id FROM invoices
        WHERE workspace_id = ${ws.id} AND invoice_number = ${invNum}
        LIMIT 1;
      `;
      if (byNum.length > 0) targetId = String(byNum[0].id);
    }

    if (!targetId && clientName) {
      const byClient = await sql`
        SELECT id FROM invoices
        WHERE workspace_id = ${ws.id}
          AND LOWER(TRIM(client_company)) = LOWER(TRIM(${clientName}))
          AND payment_status <> 'completed'
        ORDER BY invoice_number DESC
        LIMIT 1;
      `;
      if (byClient.length > 0) targetId = String(byClient[0].id);
    }

    if (!targetId) {
      return NextResponse.json(
        { error: "No matching pending invoice found in workspace." },
        { status: 404 }
      );
    }

    const recDate =
      (payload.receivedDate || "").trim() ||
      new Date().toISOString().slice(0, 10).replaceAll("-", "/");

    await sql.transaction([
      sql`
        INSERT INTO webhook_events (id, workspace_id, payoneer_ref, invoice_id)
        VALUES (${`whe-${crypto.randomUUID().slice(0, 12)}`}, ${ws.id}, ${payoneerRef}, ${targetId});
      `,
      sql`
        UPDATE invoices
        SET
          payment_status = 'completed',
          payment_method = 'Payoneer',
          payoneer_ref = CASE WHEN ${payoneerRef} <> '' THEN ${payoneerRef} ELSE payoneer_ref END,
          payment_received_date = ${recDate},
          received_inr_amount = COALESCE(${payload.receivedInrAmount ?? null}, received_inr_amount),
          verification_method = 'webhook_payoneer',
          verified_at = NOW(),
          verified_by = 'payoneer-webhook',
          updated_at = NOW()
        WHERE id = ${targetId} AND workspace_id = ${ws.id};
      `,
    ]);

    return NextResponse.json({
      ok: true,
      updatedInvoiceId: targetId,
      verificationMethod: "webhook_payoneer",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Webhook processing failed." },
      { status: 500 }
    );
  }
}
