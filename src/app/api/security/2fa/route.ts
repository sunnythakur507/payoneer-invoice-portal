import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  createSessionToken,
  createTotpSetupToken,
  rejectCrossSite,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE,
  verifyPassword,
  verifyTotpSetupToken,
} from "@/lib/auth";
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

const TOTP_SETUP_COOKIE_NAME = "inv_totp_setup";

// Step 1: Generate pending Google Authenticator TOTP secret in signed HttpOnly cookie
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userRow = await findAdminById(ctx.user.id);
  if (!userRow) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }
  if (userRow.totp_enabled) {
    return NextResponse.json(
      { error: "2FA is already enabled. Disable existing 2FA before setting up a new device." },
      { status: 400 }
    );
  }

  const secret = generateTotpSecret(20);
  const setupToken = createTotpSetupToken(ctx.user.id, secret);
  const otpAuthUri = buildOtpAuthUri({
    secret,
    accountName: ctx.user.username,
    issuer: "InvoicePortal-Payoneer",
  });

  const res = NextResponse.json({ secret, otpAuthUri });
  res.cookies.set(TOTP_SETUP_COOKIE_NAME, setupToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 600,
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}

// Step 2: Confirm 6-digit code from Google Authenticator to activate 2FA
export async function PUT(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const cookieStore = await cookies();
    const pendingToken = cookieStore.get(TOTP_SETUP_COOKIE_NAME)?.value;
    const pendingSecret = verifyTotpSetupToken(pendingToken, ctx.user.id);
    if (!pendingSecret) {
      return NextResponse.json(
        { error: "2FA setup session expired or not started. Generate a new QR code first." },
        { status: 400 }
      );
    }

    const body = (await request.json()) as { code?: string };
    const code = (body.code || "").trim();

    if (!verifyTotpCode(pendingSecret, code, 1)) {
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
      SET
        totp_enabled = TRUE,
        totp_secret = ${pendingSecret},
        backup_codes_hash_json = ${JSON.stringify(hashedCodes)}::jsonb
      WHERE id = ${ctx.user.id};
    `;

    const res = NextResponse.json({ enabled: true, backupCodes });
    res.cookies.set(TOTP_SETUP_COOKIE_NAME, "", { path: "/", maxAge: 0 });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not enable 2FA." },
      { status: 500 }
    );
  }
}

// Disable 2FA (requires current password + live Authenticator code, and revokes old sessions)
export async function DELETE(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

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
    const updated = await sql`
      UPDATE admin_users
      SET
        totp_enabled = FALSE,
        totp_secret = NULL,
        backup_codes_hash_json = '[]'::jsonb,
        session_version = session_version + 1
      WHERE id = ${ctx.user.id}
      RETURNING session_version;
    `;
    const newSv = Number(updated[0]?.session_version) || 2;
    const newSessionToken = createSessionToken(
      ctx.user.id,
      ctx.user.username,
      ctx.activeWorkspaceId,
      newSv
    );

    const res = NextResponse.json({ enabled: false });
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
      { error: err instanceof Error ? err.message : "Could not disable 2FA." },
      { status: 500 }
    );
  }
}
