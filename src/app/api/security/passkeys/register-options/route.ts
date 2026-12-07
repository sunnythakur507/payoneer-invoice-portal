import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { generateRegistrationOptions } from "@simplewebauthn/server";
import { rejectCrossSite, verifyPassword } from "@/lib/auth";
import {
  findAdminById,
  getNeonSql,
  listUserPasskeySecrets,
  requireAuthenticatedContext,
} from "@/lib/neonDb";
import { resolveWebAuthnRp } from "@/lib/webauthnConfig";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ctx = await requireAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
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
        {
          error:
            "Enter your current password to register a new Face ID / Touch ID passkey.",
        },
        { status: 401 }
      );
    }

    const { rpID, rpName } = resolveWebAuthnRp(request);
    const existingKeys = await listUserPasskeySecrets(ctx.user.id, rpID);

    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userName: ctx.user.username,
      userID: Buffer.from(ctx.user.id, "utf8"),
      userDisplayName: ctx.user.fullName,
      attestationType: "none",
      excludeCredentials: existingKeys.map((k) => ({
        id: k.id,
        transports: Array.isArray(k.transports_json)
          ? (k.transports_json as string[])
          : undefined,
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        requireResidentKey: false,
        userVerification: "required",
      },
    });

    const challengeId = `chreg-${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 1000 * 120).toISOString();
    const sql = getNeonSql();

    await sql.transaction([
      sql`DELETE FROM webauthn_challenges WHERE expires_at < NOW();`,
      sql`
        INSERT INTO webauthn_challenges (id, challenge, kind, user_id, expires_at)
        VALUES (${challengeId}, ${options.challenge}, 'registration', ${ctx.user.id}, ${expiresAt});
      `,
    ]);

    const res = NextResponse.json({ options });
    res.cookies.set("inv_webauthn_reg", challengeId, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 120,
      secure: process.env.NODE_ENV === "production",
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not initialize biometric registration.",
      },
      { status: 500 }
    );
  }
}
