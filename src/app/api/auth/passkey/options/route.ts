import { NextResponse } from "next/server";
import { generateAuthenticationOptions } from "@simplewebauthn/server";
import {
  createWebAuthnChallengeToken,
  getClientIp,
  getPendingPasskeyChallenge,
  rejectCrossSite,
} from "@/lib/auth";
import {
  checkDbLoginRateLimit,
  ensureNeonSchema,
  getNeonSql,
  hasDatabaseUrl,
} from "@/lib/neonDb";
import { resolveWebAuthnRp } from "@/lib/webauthnConfig";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  if (!hasDatabaseUrl()) {
    return NextResponse.json(
      { error: "Neon DATABASE_URL not configured.", needsSetup: true },
      { status: 503 }
    );
  }

  try {
    const ip = getClientIp(request);
    const rateCheck = await checkDbLoginRateLimit(`passkey:${ip}`);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: `Too many biometric attempts. Wait ${rateCheck.retryAfterSeconds}s.`,
        },
        { status: 429 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      username?: string;
    };
    const pendingPasskey = await getPendingPasskeyChallenge();
    const targetUsername =
      pendingPasskey?.username || (body.username || "").trim().toLowerCase() || "admin";

    await ensureNeonSchema();
    const sql = getNeonSql();
    const { rpID } = resolveWebAuthnRp(request);

    // Fetch account + domain-matched enrolled passkeys in 1 Neon HTTP transaction
    const [userRows, passkeyRows] = await sql.transaction([
      sql`
        SELECT id, username FROM admin_users
        WHERE LOWER(username) = LOWER(${targetUsername})
        LIMIT 1;
      `,
      sql`
        SELECT p.id, p.transports_json
        FROM admin_passkeys p
        INNER JOIN admin_users u ON u.id = p.user_id
        WHERE LOWER(u.username) = LOWER(${targetUsername})
          AND p.rp_id = ${rpID};
      `,
    ]);

    // Uniform error response prevents username/passkey enumeration
    if (userRows.length === 0 || passkeyRows.length === 0) {
      return NextResponse.json(
        {
          error: `Face ID / Touch ID is not registered for "${rpID}" yet. Sign in with password first and register this device inside 2FA, Payoneer & Setup.`,
        },
        { status: 400 }
      );
    }

    const user = userRows[0] as { id: string; username: string };
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      allowCredentials: passkeyRows.map((row) => {
        const pk = row as { id: string; transports_json?: unknown };
        return {
          id: pk.id,
          transports: Array.isArray(pk.transports_json)
            ? (pk.transports_json as string[])
            : undefined,
        };
      }),
    });

    // HMAC-signed HttpOnly challenge avoids extra DB INSERT latency; DB records consumed JTI on verify
    const signedChallenge = createWebAuthnChallengeToken(
      user.id,
      options.challenge,
      "authentication"
    );

    const res = NextResponse.json({ options, username: user.username });
    res.cookies.set("inv_webauthn_auth", signedChallenge, {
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
            : "Could not start Face ID / Passkey login.",
      },
      { status: 500 }
    );
  }
}
