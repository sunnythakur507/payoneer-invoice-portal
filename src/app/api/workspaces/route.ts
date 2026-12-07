import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  createSessionToken,
  hashPassword,
  rejectCrossSite,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE,
  verifyPassword,
} from "@/lib/auth";
import {
  findAdminById,
  getIssuerProfile,
  getNeonSql,
  listCompanies,
  listInvoices,
  listWorkspacesForUser,
  maskWebhookSecret,
  requireAuthenticatedContext,
} from "@/lib/neonDb";
import { CurrencyCode, InvoiceLineItem } from "@/types/invoice";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx || !ctx.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      displayName?: string;
      isDemo?: boolean;
      fullName?: string;
      addressLine?: string;
      pinCode?: string;
      cityStateCountry?: string;
      contactWhatsapp?: string;
      defaultCurrency?: CurrencyCode;
      defaultHourlyRate?: number;
      seedDemoData?: boolean;
      tenantUsername?: string;
      tenantPassword?: string;
    };

    const displayName = (body.displayName || "").trim();
    if (!displayName) {
      return NextResponse.json(
        { error: "Company / Workspace name is required." },
        { status: 400 }
      );
    }

    const sql = getNeonSql();
    const wsId = `ws-${crypto.randomUUID().slice(0, 8)}`;
    const slugBase = displayName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24);
    const slug = `${slugBase || "client"}-${crypto.randomUUID().slice(0, 4)}`;
    const webhookSecret = crypto.randomBytes(24).toString("hex");
    const defaultCurrency: CurrencyCode = body.defaultCurrency || "USD";
    const defaultRate = Math.max(1, Number(body.defaultHourlyRate) || 35);
    const fullName = (body.fullName || displayName).trim();

    await sql`
      INSERT INTO workspaces (id, slug, display_name, is_demo, webhook_secret)
      VALUES (${wsId}, ${slug}, ${displayName}, ${Boolean(body.isDemo)}, ${webhookSecret});
    `;

    await sql`
      INSERT INTO issuer_profile (
        id, workspace_id, full_name, address_line, pin_code,
        city_state_country, contact_whatsapp, default_currency,
        default_hourly_rate, payoneer_email
      )
      VALUES (
        ${wsId},
        ${wsId},
        ${fullName},
        ${(body.addressLine || "Business Park Suite 12").trim()},
        ${(body.pinCode || "110001").trim()},
        ${(body.cityStateCountry || "India").trim()},
        ${(body.contactWhatsapp || "+91 98000-00000").trim()},
        ${defaultCurrency},
        ${defaultRate},
        ''
      );
    `;

    // Optionally provision dedicated standalone login strictly scoped to this new workspace
    let createdLoginUsername: string | null = null;
    if (body.tenantUsername && body.tenantUsername.trim()) {
      const tUser = body.tenantUsername.trim().toLowerCase();
      const tPwd = (body.tenantPassword || "").trim();
      if (!/^[a-z0-9_.-]{3,32}$/.test(tUser)) {
        return NextResponse.json(
          { error: "Client username must be 3-32 chars (a-z, 0-9, _, -, .)." },
          { status: 400 }
        );
      }
      if (tPwd.length < 10) {
        return NextResponse.json(
          { error: "Client login password must be at least 10 characters." },
          { status: 400 }
        );
      }
      const existingUser = await sql`
        SELECT id FROM admin_users WHERE LOWER(username) = LOWER(${tUser}) LIMIT 1;
      `;
      if (existingUser.length > 0) {
        return NextResponse.json(
          { error: `Username "${tUser}" already exists.` },
          { status: 409 }
        );
      }
      const { salt, hash } = hashPassword(tPwd);
      await sql`
        INSERT INTO admin_users (
          id, username, full_name, password_salt, password_hash,
          is_super_admin, workspace_id
        )
        VALUES (
          ${`usr-${crypto.randomUUID().slice(0, 8)}`},
          ${tUser},
          ${fullName},
          ${salt},
          ${hash},
          FALSE,
          ${wsId}
        );
      `;
      createdLoginUsername = tUser;
    }

    if (body.seedDemoData !== false) {
      const compA = `comp-${crypto.randomUUID().slice(0, 8)}`;
      const compB = `comp-${crypto.randomUUID().slice(0, 8)}`;
      await sql`
        INSERT INTO companies (id, workspace_id, name, country, default_currency, default_rate)
        VALUES
          (${compA}, ${wsId}, 'Northstar Tech Inc', 'USA', 'USD', ${defaultRate}),
          (${compB}, ${wsId}, 'Maple Cloud Studio', 'Canada', 'CAD', ${defaultRate});
      `;

      const demoItemsA: InvoiceLineItem[] = [
        {
          id: "demo-item-1",
          projectTitle: "SaaS Dashboard Build",
          description: "UI architecture, responsive components & API integration",
          hoursQty: 40,
          rate: defaultRate,
        },
      ];
      const demoItemsB: InvoiceLineItem[] = [
        {
          id: "demo-item-2",
          projectTitle: "Brand Website Revamp",
          description: "Design system implementation & speed optimization",
          hoursQty: 28,
          rate: defaultRate,
        },
      ];

      await sql`
        INSERT INTO invoices (
          id, workspace_id, company_id, invoice_number, submitted_date,
          client_company, client_country, payable_to, project_name, project_url,
          currency, items_json, total_hours, total_amount, payment_status,
          payment_method, payoneer_ref, payment_received_date, received_inr_amount,
          verification_method, verified_at, verified_by
        )
        VALUES
          (
            ${`inv-${crypto.randomUUID().slice(0, 8)}`},
            ${wsId},
            ${compA},
            101,
            '2026/11/15',
            'Northstar Tech Inc',
            'USA',
            ${fullName},
            'SaaS Dashboard Build',
            'https://northstar.example.com/',
            'USD',
            ${JSON.stringify(demoItemsA)}::jsonb,
            40,
            ${40 * defaultRate},
            'completed',
            'Payoneer',
            'PAY-DEMO-90812',
            '2026/11/18',
            ${Math.round(40 * defaultRate * 84)},
            'ocr_auto',
            NOW(),
            ${ctx.user.username}
          ),
          (
            ${`inv-${crypto.randomUUID().slice(0, 8)}`},
            ${wsId},
            ${compB},
            102,
            '2026/12/01',
            'Maple Cloud Studio',
            'Canada',
            ${fullName},
            'Brand Website Revamp',
            'https://maplecloud.example.ca/',
            'CAD',
            ${JSON.stringify(demoItemsB)}::jsonb,
            28,
            ${28 * defaultRate},
            'pending',
            'Payoneer',
            '',
            NULL,
            NULL,
            'unverified',
            NULL,
            NULL
          );
      `;
    }

    const [workspaces, profile, companies, invoices] = await Promise.all([
      listWorkspacesForUser(ctx.user),
      getIssuerProfile(wsId),
      listCompanies(wsId),
      listInvoices(wsId),
    ]);
    const activeWorkspace = workspaces.find((w) => w.id === wsId) || workspaces[0];
    const newSessionToken = createSessionToken(
      ctx.user.id,
      ctx.user.username,
      wsId,
      ctx.user.sessionVersion
    );

    const res = NextResponse.json(
      {
        createdLoginUsername,
        activeWorkspace,
        workspaces,
        profile,
        companies,
        invoices,
      },
      { status: 201 }
    );
    res.cookies.set(SESSION_COOKIE_NAME, newSessionToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
      secure: process.env.NODE_ENV === "production",
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create workspace." },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx || !ctx.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await request.json()) as { workspaceId?: string };
  if (!body.workspaceId) {
    return NextResponse.json({ error: "workspaceId required" }, { status: 400 });
  }

  const workspaces = await listWorkspacesForUser(ctx.user);
  const target = workspaces.find((w) => w.id === body.workspaceId);
  if (!target) {
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
  }

  const [profile, companies, invoices] = await Promise.all([
    getIssuerProfile(target.id),
    listCompanies(target.id),
    listInvoices(target.id),
  ]);

  const token = createSessionToken(
    ctx.user.id,
    ctx.user.username,
    target.id,
    ctx.user.sessionVersion
  );
  const res = NextResponse.json({
    activeWorkspace: target,
    workspaces,
    profile,
    companies,
    invoices,
  });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}

export async function PATCH(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      action?: "reveal_secret" | "rotate_secret";
      currentPassword?: string;
    };

    const userRow = await findAdminById(ctx.user.id);
    if (
      !userRow ||
      !body.currentPassword ||
      !verifyPassword(
        body.currentPassword,
        userRow.password_salt,
        userRow.password_hash
      )
    ) {
      return NextResponse.json(
        { error: "Current password is required to access or rotate webhook secret." },
        { status: 401 }
      );
    }

    const sql = getNeonSql();
    if (body.action === "rotate_secret") {
      const nextSecret = crypto.randomBytes(24).toString("hex");
      await sql`
        UPDATE workspaces
        SET webhook_secret = ${nextSecret}
        WHERE id = ${ctx.activeWorkspaceId};
      `;
      return NextResponse.json({
        webhookSecret: nextSecret,
        webhookSecretPreview: maskWebhookSecret(nextSecret),
      });
    }

    const rows = await sql`
      SELECT webhook_secret FROM workspaces WHERE id = ${ctx.activeWorkspaceId} LIMIT 1;
    `;
    const secret = String(rows[0]?.webhook_secret || "");
    return NextResponse.json({
      webhookSecret: secret,
      webhookSecretPreview: maskWebhookSecret(secret),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to access webhook secret." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx || !ctx.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id || id === "ws-sunny") {
    return NextResponse.json(
      { error: "Cannot delete primary workspace." },
      { status: 400 }
    );
  }

  const sql = getNeonSql();
  await sql`DELETE FROM invoice_proofs WHERE workspace_id = ${id};`;
  await sql`DELETE FROM invoices WHERE workspace_id = ${id};`;
  await sql`DELETE FROM companies WHERE workspace_id = ${id};`;
  await sql`DELETE FROM issuer_profile WHERE workspace_id = ${id};`;
  await sql`DELETE FROM admin_users WHERE workspace_id = ${id} AND is_super_admin = FALSE;`;
  await sql`DELETE FROM workspaces WHERE id = ${id};`;

  const fallbackId = "ws-sunny";
  const [workspaces, profile, companies, invoices] = await Promise.all([
    listWorkspacesForUser(ctx.user),
    getIssuerProfile(fallbackId),
    listCompanies(fallbackId),
    listInvoices(fallbackId),
  ]);
  const token = createSessionToken(
    ctx.user.id,
    ctx.user.username,
    fallbackId,
    ctx.user.sessionVersion
  );
  const res = NextResponse.json({
    activeWorkspace: workspaces.find((w) => w.id === fallbackId) || workspaces[0],
    workspaces,
    profile,
    companies,
    invoices,
  });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}
