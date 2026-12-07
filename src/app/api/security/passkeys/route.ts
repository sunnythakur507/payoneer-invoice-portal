import { NextResponse } from "next/server";
import { rejectCrossSite, verifyPassword } from "@/lib/auth";
import {
  findAdminById,
  getNeonSql,
  listUserPasskeys,
  requireAuthenticatedContext,
} from "@/lib/neonDb";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const passkeys = await listUserPasskeys(ctx.user.id);
  return NextResponse.json({
    passkeys,
    requirePasskeyAfterPassword: ctx.user.requirePasskeyAfterPassword,
    passkeyBypassesTotp: ctx.user.passkeyBypassesTotp,
  });
}

export async function PUT(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json()) as {
    requirePasskeyAfterPassword?: boolean;
    passkeyBypassesTotp?: boolean;
    currentPassword?: string;
  };
  const passkeys = await listUserPasskeys(ctx.user.id);

  const nextRequireFlag =
    typeof body.requirePasskeyAfterPassword === "boolean"
      ? body.requirePasskeyAfterPassword
      : ctx.user.requirePasskeyAfterPassword;

  const nextBypassFlag =
    typeof body.passkeyBypassesTotp === "boolean"
      ? body.passkeyBypassesTotp
      : ctx.user.passkeyBypassesTotp;

  if (nextRequireFlag && passkeys.length === 0) {
    return NextResponse.json(
      {
        error:
          "Register at least one Face ID / Touch ID passkey before enabling Strict Hardware MFA.",
      },
      { status: 400 }
    );
  }

  // Require current password verification when relaxing MFA protections
  const isWeakeningStrict =
    ctx.user.requirePasskeyAfterPassword && !nextRequireFlag;
  const isEnablingBypass =
    !ctx.user.passkeyBypassesTotp && nextBypassFlag;

  if (isWeakeningStrict || isEnablingBypass) {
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
        {
          error:
            "Enter your current password to relax hardware Face ID / 2FA enforcement.",
          requiresPassword: true,
        },
        { status: 401 }
      );
    }
  }

  const sql = getNeonSql();
  await sql`
    UPDATE admin_users
    SET require_passkey_after_password = ${nextRequireFlag},
        passkey_bypasses_totp = ${nextBypassFlag}
    WHERE id = ${ctx.user.id};
  `;

  return NextResponse.json({
    requirePasskeyAfterPassword: nextRequireFlag,
    passkeyBypassesTotp: nextBypassFlag,
    passkeys,
  });
}

export async function DELETE(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      id?: string;
      currentPassword?: string;
    };
    if (!body.id || !body.currentPassword) {
      return NextResponse.json(
        { error: "Passkey id and current password are required." },
        { status: 400 }
      );
    }

    const userRow = await findAdminById(ctx.user.id);
    if (
      !userRow ||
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

    const sql = getNeonSql();
    await sql`
      DELETE FROM admin_passkeys
      WHERE id = ${body.id} AND user_id = ${ctx.user.id};
    `;

    const remaining = await listUserPasskeys(ctx.user.id);
    let nextRequireFlag = Boolean(userRow.require_passkey_after_password);
    if (remaining.length === 0 && nextRequireFlag) {
      nextRequireFlag = false;
      await sql`
        UPDATE admin_users
        SET require_passkey_after_password = FALSE
        WHERE id = ${ctx.user.id};
      `;
    }

    return NextResponse.json({
      passkeys: remaining,
      requirePasskeyAfterPassword: nextRequireFlag,
      passkeyBypassesTotp: userRow.passkey_bypasses_totp !== false,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to remove passkey." },
      { status: 500 }
    );
  }
}
