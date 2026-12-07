import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { rejectCrossSite } from "@/lib/auth";
import { computeInvoiceTotals } from "@/lib/currency";
import {
  getInvoiceById,
  getNeonSql,
  listCompanies,
  listInvoices,
  requireAuthenticatedContext,
} from "@/lib/neonDb";
import {
  CurrencyCode,
  InvoiceLineItem,
  PaymentStatus,
} from "@/types/invoice";

export const dynamic = "force-dynamic";

const ALLOWED_CURRENCIES: CurrencyCode[] = ["USD", "CAD", "INR", "GBP", "EUR"];
const ALLOWED_STATUSES: PaymentStatus[] = [
  "pending",
  "payoneer_processing",
  "completed",
];

function sanitizeItems(rawItems: unknown): InvoiceLineItem[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .slice(0, 50)
    .map((entry, idx) => {
      const item = entry as Partial<InvoiceLineItem>;
      return {
        id:
          typeof item.id === "string" && item.id.trim()
            ? item.id.trim()
            : `item-${idx + 1}-${crypto.randomUUID().slice(0, 6)}`,
        projectTitle: String(item.projectTitle || "").trim().slice(0, 120),
        description: String(item.description || "").trim().slice(0, 400),
        hoursQty: Math.max(0, Math.min(10000, Number(item.hoursQty) || 0)),
        rate: Math.max(0, Math.min(1000000, Number(item.rate) || 0)),
      };
    })
    .filter((i) => i.description || i.projectTitle || i.hoursQty > 0);
}

async function resolveOrCreateCompanyId(params: {
  workspaceId: string;
  companyId?: string | null;
  clientCompany: string;
  clientCountry: string;
  currency: CurrencyCode;
  rate: number;
}): Promise<string | null> {
  const sql = getNeonSql();
  if (params.companyId) {
    const found = await sql`
      SELECT id FROM companies
      WHERE id = ${params.companyId} AND workspace_id = ${params.workspaceId}
      LIMIT 1;
    `;
    if (found.length > 0) return params.companyId;
  }

  const byName = await sql`
    SELECT id FROM companies
    WHERE workspace_id = ${params.workspaceId} AND LOWER(name) = LOWER(${params.clientCompany})
    LIMIT 1;
  `;
  if (byName.length > 0) return String(byName[0].id);

  // Auto-register billed company so Company-Based Reporting & Billing work automatically
  const newCompanyId = `comp-${crypto.randomUUID().slice(0, 10)}`;
  await sql`
    INSERT INTO companies (
      id, workspace_id, name, country, default_currency, default_rate
    )
    VALUES (
      ${newCompanyId},
      ${params.workspaceId},
      ${params.clientCompany},
      ${params.clientCountry},
      ${params.currency},
      ${params.rate}
    );
  `;
  return newCompanyId;
}

export async function GET() {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [invoices, companies] = await Promise.all([
    listInvoices(ctx.activeWorkspaceId),
    listCompanies(ctx.activeWorkspaceId),
  ]);
  return NextResponse.json({ invoices, companies });
}

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      companyId?: string | null;
      invoiceNumber?: number;
      submittedDate?: string;
      clientCompany?: string;
      clientCountry?: string;
      payableTo?: string;
      projectName?: string;
      projectUrl?: string;
      currency?: CurrencyCode;
      items?: InvoiceLineItem[];
      paymentStatus?: PaymentStatus;
      paymentMethod?: string;
      payoneerRef?: string;
      paymentReceivedDate?: string | null;
      receivedInrAmount?: number | null;
      notes?: string;
    };

    const clientCompany = (body.clientCompany || "").trim();
    const projectName = (body.projectName || "").trim();
    const items = sanitizeItems(body.items);

    if (!clientCompany || !projectName || items.length === 0) {
      return NextResponse.json(
        {
          error:
            "Client company, project name, and at least one billable hour/item row are required.",
        },
        { status: 400 }
      );
    }

    const currency: CurrencyCode = ALLOWED_CURRENCIES.includes(
      body.currency as CurrencyCode
    )
      ? (body.currency as CurrencyCode)
      : "CAD";
    const status: PaymentStatus = ALLOWED_STATUSES.includes(
      body.paymentStatus as PaymentStatus
    )
      ? (body.paymentStatus as PaymentStatus)
      : "pending";
    const country = (body.clientCountry || "Canada").trim();

    const sql = getNeonSql();
    const maxRes = await sql`
      SELECT COALESCE(MAX(invoice_number), 0)::int AS max_num
      FROM invoices
      WHERE workspace_id = ${ctx.activeWorkspaceId};
    `;
    const nextNumber =
      body.invoiceNumber && Number(body.invoiceNumber) > 0
        ? Math.round(Number(body.invoiceNumber))
        : (Number(maxRes[0]?.max_num) || 0) + 1;

    const resolvedCompanyId = await resolveOrCreateCompanyId({
      workspaceId: ctx.activeWorkspaceId,
      companyId: body.companyId,
      clientCompany,
      clientCountry: country,
      currency,
      rate: items[0]?.rate || 30,
    });

    const { totalHours, totalAmount } = computeInvoiceTotals(items);
    const id = `inv-${crypto.randomUUID().slice(0, 12)}`;
    const submittedDate =
      (body.submittedDate || "").trim() ||
      new Date().toISOString().slice(0, 10).replaceAll("-", "/");

    const inrVal =
      body.receivedInrAmount !== null &&
      body.receivedInrAmount !== undefined &&
      String(body.receivedInrAmount).trim() !== ""
        ? Math.max(0, Number(body.receivedInrAmount) || 0)
        : null;

    await sql`
      INSERT INTO invoices (
        id, workspace_id, company_id, invoice_number, submitted_date,
        client_company, client_country, payable_to, project_name, project_url,
        currency, items_json, total_hours, total_amount, payment_status,
        payment_method, payoneer_ref, payment_received_date, received_inr_amount,
        verification_method, verified_at, verified_by, notes
      )
      VALUES (
        ${id},
        ${ctx.activeWorkspaceId},
        ${resolvedCompanyId},
        ${nextNumber},
        ${submittedDate},
        ${clientCompany},
        ${country},
        ${(body.payableTo || "Sunny Thakur").trim()},
        ${projectName},
        ${(body.projectUrl || "").trim()},
        ${currency},
        ${JSON.stringify(items)}::jsonb,
        ${totalHours},
        ${totalAmount},
        ${status},
        ${(body.paymentMethod || "Payoneer").trim()},
        ${(body.payoneerRef || "").trim()},
        ${status === "completed" ? body.paymentReceivedDate || submittedDate : null},
        ${inrVal},
        ${status === "completed" ? "manual_admin" : "unverified"},
        ${status === "completed" ? new Date().toISOString() : null},
        ${status === "completed" ? ctx.user.username : null},
        ${(body.notes || "").trim()}
      );
    `;

    const [invoices, companies] = await Promise.all([
      listInvoices(ctx.activeWorkspaceId),
      listCompanies(ctx.activeWorkspaceId),
    ]);
    const created = invoices.find((i) => i.id === id) || null;
    return NextResponse.json(
      { invoice: created, invoices, companies },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to create invoice.",
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      action?: "mark_payoneer_completed" | "mark_pending";
      id?: string;
      companyId?: string | null;
      payoneerRef?: string;
      paymentReceivedDate?: string;
      receivedInrAmount?: number | null;
      invoiceNumber?: number;
      submittedDate?: string;
      clientCompany?: string;
      clientCountry?: string;
      payableTo?: string;
      projectName?: string;
      projectUrl?: string;
      currency?: CurrencyCode;
      items?: InvoiceLineItem[];
      paymentStatus?: PaymentStatus;
      paymentMethod?: string;
      notes?: string;
    };

    if (!body.id) {
      return NextResponse.json(
        { error: "Invoice id is required." },
        { status: 400 }
      );
    }

    const existing = await getInvoiceById(body.id, ctx.activeWorkspaceId);
    if (!existing) {
      return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
    }

    const sql = getNeonSql();

    if (body.action === "mark_payoneer_completed") {
      const receivedDate =
        (body.paymentReceivedDate || "").trim() ||
        new Date().toISOString().slice(0, 10).replaceAll("-", "/");
      const inrVal =
        body.receivedInrAmount !== null &&
        body.receivedInrAmount !== undefined &&
        String(body.receivedInrAmount).trim() !== ""
          ? Math.max(0, Number(body.receivedInrAmount) || 0)
          : existing.receivedInrAmount;

      await sql`
        UPDATE invoices
        SET
          payment_status = 'completed',
          payment_method = 'Payoneer',
          payoneer_ref = ${(body.payoneerRef ?? existing.payoneerRef).trim()},
          payment_received_date = ${receivedDate},
          received_inr_amount = ${inrVal},
          verification_method = 'manual_admin',
          verified_at = NOW(),
          verified_by = ${ctx.user.username},
          updated_at = NOW()
        WHERE id = ${body.id} AND workspace_id = ${ctx.activeWorkspaceId};
      `;

      const [invoices, companies] = await Promise.all([
        listInvoices(ctx.activeWorkspaceId),
        listCompanies(ctx.activeWorkspaceId),
      ]);
      return NextResponse.json({ invoices, companies });
    }

    if (body.action === "mark_pending") {
      await sql`
        UPDATE invoices
        SET
          payment_status = 'pending',
          payment_received_date = NULL,
          verification_method = 'unverified',
          verified_at = NULL,
          verified_by = NULL,
          updated_at = NOW()
        WHERE id = ${body.id} AND workspace_id = ${ctx.activeWorkspaceId};
      `;
      const [invoices, companies] = await Promise.all([
        listInvoices(ctx.activeWorkspaceId),
        listCompanies(ctx.activeWorkspaceId),
      ]);
      return NextResponse.json({ invoices, companies });
    }

    const items = body.items ? sanitizeItems(body.items) : existing.items;
    if (items.length === 0) {
      return NextResponse.json(
        { error: "At least one line item is required." },
        { status: 400 }
      );
    }

    const currency: CurrencyCode = ALLOWED_CURRENCIES.includes(
      body.currency as CurrencyCode
    )
      ? (body.currency as CurrencyCode)
      : existing.currency;
    const status: PaymentStatus = ALLOWED_STATUSES.includes(
      body.paymentStatus as PaymentStatus
    )
      ? (body.paymentStatus as PaymentStatus)
      : existing.paymentStatus;

    const clientCompany = (body.clientCompany || existing.clientCompany).trim();
    const clientCountry = (body.clientCountry || existing.clientCountry).trim();
    const resolvedCompanyId = await resolveOrCreateCompanyId({
      workspaceId: ctx.activeWorkspaceId,
      companyId: body.companyId ?? existing.companyId,
      clientCompany,
      clientCountry,
      currency,
      rate: items[0]?.rate || 30,
    });

    const { totalHours, totalAmount } = computeInvoiceTotals(items);
    const inrVal =
      body.receivedInrAmount !== null &&
      body.receivedInrAmount !== undefined &&
      String(body.receivedInrAmount).trim() !== ""
        ? Math.max(0, Number(body.receivedInrAmount) || 0)
        : body.receivedInrAmount === null
          ? null
          : existing.receivedInrAmount;

    await sql`
      UPDATE invoices
      SET
        company_id = ${resolvedCompanyId},
        invoice_number = ${Math.max(1, Math.round(Number(body.invoiceNumber) || existing.invoiceNumber))},
        submitted_date = ${(body.submittedDate || existing.submittedDate).trim()},
        client_company = ${clientCompany},
        client_country = ${clientCountry},
        payable_to = ${(body.payableTo || existing.payableTo).trim()},
        project_name = ${(body.projectName || existing.projectName).trim()},
        project_url = ${(body.projectUrl ?? existing.projectUrl).trim()},
        currency = ${currency},
        items_json = ${JSON.stringify(items)}::jsonb,
        total_hours = ${totalHours},
        total_amount = ${totalAmount},
        payment_status = ${status},
        payment_method = ${(body.paymentMethod || existing.paymentMethod).trim()},
        payoneer_ref = ${(body.payoneerRef ?? existing.payoneerRef).trim()},
        payment_received_date = ${status === "completed" ? (body.paymentReceivedDate ?? existing.paymentReceivedDate ?? new Date().toISOString().slice(0, 10).replaceAll("-", "/")) : null},
        received_inr_amount = ${inrVal},
        notes = ${(body.notes ?? existing.notes).trim()},
        updated_at = NOW()
      WHERE id = ${body.id} AND workspace_id = ${ctx.activeWorkspaceId};
    `;

    const [invoices, companies] = await Promise.all([
      listInvoices(ctx.activeWorkspaceId),
      listCompanies(ctx.activeWorkspaceId),
    ]);
    return NextResponse.json({ invoices, companies });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update invoice.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json(
        { error: "Invoice id is required." },
        { status: 400 }
      );
    }

    const sql = getNeonSql();
    await sql`
      DELETE FROM invoice_proofs
      WHERE invoice_id = ${id} AND workspace_id = ${ctx.activeWorkspaceId};
    `;
    await sql`
      DELETE FROM invoices
      WHERE id = ${id} AND workspace_id = ${ctx.activeWorkspaceId};
    `;
    const [invoices, companies] = await Promise.all([
      listInvoices(ctx.activeWorkspaceId),
      listCompanies(ctx.activeWorkspaceId),
    ]);
    return NextResponse.json({ invoices, companies });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to delete invoice.",
      },
      { status: 500 }
    );
  }
}
