import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { rejectCrossSite } from "@/lib/auth";
import {
  getNeonSql,
  listCompanies,
  requireAuthenticatedContext,
} from "@/lib/neonDb";
import { CurrencyCode } from "@/types/invoice";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const companies = await listCompanies(ctx.activeWorkspaceId);
  return NextResponse.json({ companies });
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
      name?: string;
      country?: string;
      defaultCurrency?: CurrencyCode;
      defaultRate?: number;
      contactName?: string;
      contactEmail?: string;
      billingAddress?: string;
      notes?: string;
    };

    const name = (body.name || "").trim();
    if (!name) {
      return NextResponse.json(
        { error: "Company name is required." },
        { status: 400 }
      );
    }

    const id = `comp-${crypto.randomUUID().slice(0, 10)}`;
    const sql = getNeonSql();
    await sql`
      INSERT INTO companies (
        id, workspace_id, name, country, default_currency, default_rate,
        contact_name, contact_email, billing_address, notes
      )
      VALUES (
        ${id},
        ${ctx.activeWorkspaceId},
        ${name},
        ${(body.country || "Canada").trim()},
        ${body.defaultCurrency || "CAD"},
        ${Math.max(0, Number(body.defaultRate) || 30)},
        ${(body.contactName || "").trim()},
        ${(body.contactEmail || "").trim()},
        ${(body.billingAddress || "").trim()},
        ${(body.notes || "").trim()}
      );
    `;

    const companies = await listCompanies(ctx.activeWorkspaceId);
    const created = companies.find((c) => c.id === id) || null;
    return NextResponse.json({ company: created, companies }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save company." },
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
      id?: string;
      name?: string;
      country?: string;
      defaultCurrency?: CurrencyCode;
      defaultRate?: number;
      contactName?: string;
      contactEmail?: string;
      billingAddress?: string;
      notes?: string;
    };

    if (!body.id || !(body.name || "").trim()) {
      return NextResponse.json(
        { error: "Company id and name are required." },
        { status: 400 }
      );
    }

    const sql = getNeonSql();
    await sql`
      UPDATE companies
      SET
        name = ${body.name!.trim()},
        country = ${(body.country || "Canada").trim()},
        default_currency = ${body.defaultCurrency || "CAD"},
        default_rate = ${Math.max(0, Number(body.defaultRate) || 30)},
        contact_name = ${(body.contactName || "").trim()},
        contact_email = ${(body.contactEmail || "").trim()},
        billing_address = ${(body.billingAddress || "").trim()},
        notes = ${(body.notes || "").trim()}
      WHERE id = ${body.id} AND workspace_id = ${ctx.activeWorkspaceId};
    `;

    const companies = await listCompanies(ctx.activeWorkspaceId);
    return NextResponse.json({ companies });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update company." },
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

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Company id is required." }, { status: 400 });
  }

  const sql = getNeonSql();
  await sql`
    UPDATE invoices SET company_id = NULL
    WHERE company_id = ${id} AND workspace_id = ${ctx.activeWorkspaceId};
  `;
  await sql`
    DELETE FROM companies
    WHERE id = ${id} AND workspace_id = ${ctx.activeWorkspaceId};
  `;

  const companies = await listCompanies(ctx.activeWorkspaceId);
  return NextResponse.json({ companies });
}
