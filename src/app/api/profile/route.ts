import { NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth";
import {
  getIssuerProfile,
  getNeonSql,
  requireAuthenticatedContext,
} from "@/lib/neonDb";
import { CurrencyCode } from "@/types/invoice";

export async function PUT(request: Request) {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      fullName?: string;
      addressLine?: string;
      pinCode?: string;
      cityStateCountry?: string;
      contactWhatsapp?: string;
      defaultCurrency?: CurrencyCode;
      defaultHourlyRate?: number;
      payoneerEmail?: string;
      newPassword?: string;
    };

    const sql = getNeonSql();

    if (
      body.newPassword !== undefined &&
      body.newPassword.trim().length > 0
    ) {
      const nextPwd = body.newPassword.trim();
      if (nextPwd.length < 6) {
        return NextResponse.json(
          { error: "Password must be at least 6 characters." },
          { status: 400 }
        );
      }
      const { salt, hash } = hashPassword(nextPwd);
      await sql`
        UPDATE admin_users
        SET password_salt = ${salt}, password_hash = ${hash}
        WHERE id = ${ctx.user.id};
      `;
    }

    if (body.fullName !== undefined) {
      const rate = Math.max(0, Number(body.defaultHourlyRate) || 30);
      await sql`
        UPDATE issuer_profile
        SET
          full_name = ${body.fullName.trim() || "Sunny Thakur"},
          address_line = ${(body.addressLine || "").trim()},
          pin_code = ${(body.pinCode || "").trim()},
          city_state_country = ${(body.cityStateCountry || "").trim()},
          contact_whatsapp = ${(body.contactWhatsapp || "").trim()},
          default_currency = ${body.defaultCurrency || "CAD"},
          default_hourly_rate = ${rate},
          payoneer_email = ${(body.payoneerEmail || "").trim()},
          updated_at = NOW()
        WHERE workspace_id = ${ctx.activeWorkspaceId};
      `;
    }

    const profile = await getIssuerProfile(ctx.activeWorkspaceId);
    return NextResponse.json({ profile });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update settings.",
      },
      { status: 500 }
    );
  }
}
