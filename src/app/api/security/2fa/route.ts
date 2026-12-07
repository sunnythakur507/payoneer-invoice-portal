import { NextResponse } from "next/server";
import { verifyPassword } from "@/lib/auth";
import {
  findAdminById,
  getNeonSql,
  requireAuthenticatedContext,
} from "@/lib/neonDb";
import {
  buildOtpAuthUri,
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  verifyTotpCode,
} from "@/lib/totp";

// Step 1: Generate pending Google Authenticator TOTP secret & QR URI
export async function POST() {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const secret = generateTotpSecret(20);
  const sql = getNeonSql();
  await sql`
    UPDATE admin_users
    SET totp_secret = ${secret}
    WHERE id = ${ctx.user.id};
  `;

  const otpAuthUri = buildOtpAuthUri({
    secret,
    accountName: ctx.user.username,
    issuer: "InvoicePortal-Payoneer",
  });

  return NextResponse.json({ secret, otpAuthUri });
}

// Step 2: Confirm 6-digit code from Google Authenticator to activate 2FA
export async function PUT(request: Request) {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as { code?: string };
    const code = (body.code || "").trim();
    const userRow = await findAdminById(ctx.user.id);
    if (!userRow || !userRow.totp_secret) {
      return NextResponse.json(
        { error: "Start 2FA setup first before verifying a code." },
        { status: 400 }
      );
    }

    if (!verifyTotpCode(userRow.totp_secret, code, 1)) {
      return NextResponse.json(
        { error: "Invalid 6-digit Google Authenticator code." },
        { status: 400 }
      );
    }

    const backupCodes = generateBackupCodes(8);
    const hashedCodes = backupCodes.map(hashBackupCode);

    const sql = getNeonSql();
    await sql`
      UPDATE admin_users
      SET totp_enabled = TRUE, backup_codes_hash_json = ${JSON.stringify(hashedCodes)}::jsonb
      WHERE id = ${ctx.user.id};
    `;

    return NextResponse.json({ enabled: true, backupCodes });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not enable 2FA." },
      { status: 500 }
    );
  }
}

// Disable 2FA (requires both current password AND live Authenticator code)
export async function DELETE(request: Request) {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      currentPassword?: string;
      code?: string;
    };
    const userRow = await findAdminById(ctx.user.id);
    if (!userRow) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    if (
      !body.currentPassword ||
      !verifyPassword(
        body.currentPassword,
        userRow.password_salt,
        userRow.password_hash
      )
    ) {
      return NextResponse.json(
        { error: "Current password is incorrect." },
        { status: 401 }
      );
    }

    if (
      userRow.totp_enabled &&
      userRow.totp_secret &&
      !verifyTotpCode(userRow.totp_secret, body.code || "", 1)
    ) {
      return NextResponse.json(
        { error: "Valid 6-digit Authenticator code required to disable 2FA." },
        { status: 401 }
      );
    }

    const sql = getNeonSql();
    await sql`
      UPDATE admin_users
      SET totp_enabled = FALSE, totp_secret = NULL, backup_codes_hash_json = '[]'::jsonb
      WHERE id = ${ctx.user.id};
    `;

    return NextResponse.json({ enabled: false });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not disable 2FA." },
      { status: 500 }
    );
  }
}
