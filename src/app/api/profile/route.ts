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
  requireAuthenticatedContext,
} from "@/lib/neonDb";
import { CurrencyCode } from "@/types/invoice";

export async function PUT(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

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
      currentPassword?: string;
      newPassword?: string;
    };

    const sql = getNeonSql();
    let rotatedSessionToken: string | null = null;

    if (
      body.newPassword !== undefined &&
      body.newPassword.trim().length > 0
    ) {
      const nextPwd = body.newPassword.trim();
      if (nextPwd.length < 10) {
        return NextResponse.json(
          { error: "New password must be at least 10 characters long." },
          { status: 400 }
        );
      }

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
          { error: "Current password is required and must match to set a new password." },
          { status: 401 }
        );
      }

      const { salt, hash } = hashPassword(nextPwd);
      const updatedUser = await sql`
        UPDATE admin_users
        SET
          password_salt = ${salt},
          password_hash = ${hash},
          session_version = session_version + 1
        WHERE id = ${ctx.user.id}
        RETURNING session_version;
      `;
      const newSv = Number(updatedUser[0]?.session_version) || 2;
      rotatedSessionToken = createSessionToken(
        ctx.user.id,
        ctx.user.username,
        ctx.activeWorkspaceId,
        newSv
      );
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
    const res = NextResponse.json({
      profile,
      passwordRotated: Boolean(rotatedSessionToken),
    });
    if (rotatedSessionToken) {
      res.cookies.set(SESSION_COOKIE_NAME, rotatedSessionToken, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_MAX_AGE,
        secure: process.env.NODE_ENV === "production",
      });
    }
    return res;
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
