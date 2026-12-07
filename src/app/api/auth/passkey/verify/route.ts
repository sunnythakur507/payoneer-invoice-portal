import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import {
  createPending2faToken,
  createSessionToken,
  getClientIp,
  PENDING_2FA_COOKIE_NAME,
  PENDING_CHALLENGE_MAX_AGE,
  PENDING_PASSKEY_COOKIE_NAME,
  rejectCrossSite,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE,
  verifyWebAuthnChallengeToken,
} from "@/lib/auth";
import {
  checkDbLoginRateLimit,
  clearDbLoginRateLimit,
  DbAdminRow,
  DbPasskeyRow,
  ensureNeonSchema,
  getNeonSql,
  loadBootstrapForUser,
  mapAdminUserPublic,
  recordDbFailedLogin,
} from "@/lib/neonDb";
import { resolveWebAuthnRp } from "@/lib/webauthnConfig";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const ip = getClientIp(request);
  const rateKey = `passkey:${ip}`;
  const rateCheck = await checkDbLoginRateLimit(rateKey);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        error: `Too many biometric attempts. Wait ${rateCheck.retryAfterSeconds}s.`,
      },
      { status: 429 }
    );
  }

  try {
    const cookieStore = await cookies();
    const challengeToken = cookieStore.get("inv_webauthn_auth")?.value;
    const ch = verifyWebAuthnChallengeToken(challengeToken, "authentication");
    if (!ch) {
      return NextResponse.json(
        { error: "Biometric challenge expired. Click Face ID login again." },
        { status: 400 }
      );
    }

    const body = (await request.json()) as {
      assertionResponse?: AuthenticationResponseJSON;
    };
    if (!body.assertionResponse) {
      return NextResponse.json(
        { error: "Missing WebAuthn assertion payload." },
        { status: 400 }
      );
    }

    await ensureNeonSchema();
    const sql = getNeonSql();

    // Single Neon transaction: atomically prevent challenge replay + load passkey + load user
    const [consumedRows, , pkRows, userRows] = await sql.transaction([
      sql`
        INSERT INTO webauthn_challenges (id, challenge, kind, user_id, expires_at)
        VALUES (${ch.jti}, ${ch.challenge}, 'authentication', ${ch.userId}, ${new Date(ch.exp).toISOString()})
        ON CONFLICT (id) DO NOTHING
        RETURNING id;
      `,
      sql`DELETE FROM webauthn_challenges WHERE expires_at < NOW();`,
      sql`SELECT * FROM admin_passkeys WHERE id = ${body.assertionResponse.id} LIMIT 1;`,
      sql`
        SELECT id, username, full_name, password_salt, password_hash,
               is_super_admin, workspace_id, totp_enabled, totp_secret,
               backup_codes_hash_json, require_passkey_after_password,
               passkey_bypasses_totp, session_version, created_at
        FROM admin_users
        WHERE id = ${ch.userId}
        LIMIT 1;
      `,
    ]);

    if (consumedRows.length === 0) {
      await recordDbFailedLogin(rateKey);
      return NextResponse.json(
        { error: "Biometric challenge already used or replayed." },
        { status: 400 }
      );
    }

    const storedKey = pkRows[0] as DbPasskeyRow | undefined;
    if (!storedKey || storedKey.user_id !== ch.userId) {
      await recordDbFailedLogin(rateKey);
      return NextResponse.json(
        { error: "Unrecognized hardware passkey credential." },
        { status: 401 }
      );
    }

    const user = userRows[0] as DbAdminRow | undefined;
    if (!user) {
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }

    const { rpID, expectedOrigins } = resolveWebAuthnRp(request);
    const verification = await verifyAuthenticationResponse({
      response: body.assertionResponse,
      expectedChallenge: ch.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: storedKey.id,
        publicKey: new Uint8Array(
          Buffer.from(storedKey.public_key_b64, "base64url")
        ),
        counter: Number(storedKey.counter) || 0,
        transports: Array.isArray(storedKey.transports_json)
          ? (storedKey.transports_json as string[])
          : undefined,
      },
    });

    if (!verification.verified || !verification.authenticationInfo.userVerified) {
      await recordDbFailedLogin(rateKey);
      return NextResponse.json(
        { error: "Biometric verification did not succeed." },
        { status: 401 }
      );
    }

    const oldCounter = Number(storedKey.counter) || 0;
    const newCounter = verification.authenticationInfo.newCounter;
    // Strict anti-clone replay check when authenticator implements monotonic counters
    if (oldCounter > 0 && newCounter <= oldCounter) {
      await recordDbFailedLogin(rateKey);
      return NextResponse.json(
        { error: "Possible cloned passkey detected. Login blocked." },
        { status: 401 }
      );
    }

    await clearDbLoginRateLimit(rateKey);
    const workspaceId = user.workspace_id || "ws-sunny";
    const passkeyCountsAsMfa = user.passkey_bypasses_totp !== false;

    // Require Google Authenticator TOTP after Face ID only when 1-Tap Passkey bypass is turned OFF
    if (user.totp_enabled && user.totp_secret && !passkeyCountsAsMfa) {
      await sql`
        UPDATE admin_passkeys
        SET counter = ${newCounter}, last_used_at = NOW()
        WHERE id = ${storedKey.id};
      `;
      const pendingToken = createPending2faToken(
        user.id,
        user.username,
        workspaceId
      );
      const res = NextResponse.json({
        nextStep: "totp_required",
        username: user.username,
        verifiedDeviceName: storedKey.device_name,
      });
      res.cookies.set("inv_webauthn_auth", "", { path: "/", maxAge: 0 });
      res.cookies.set(PENDING_PASSKEY_COOKIE_NAME, "", { path: "/", maxAge: 0 });
      res.cookies.set(PENDING_2FA_COOKIE_NAME, pendingToken, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: PENDING_CHALLENGE_MAX_AGE,
        secure: process.env.NODE_ENV === "production",
      });
      return res;
    }

    const publicUser = mapAdminUserPublic(
      user as unknown as Record<string, unknown>
    );
    const [, bootstrap] = await Promise.all([
      sql`
        UPDATE admin_passkeys
        SET counter = ${newCounter}, last_used_at = NOW()
        WHERE id = ${storedKey.id};
      `,
      loadBootstrapForUser(publicUser, workspaceId),
    ]);

    const sessionToken = createSessionToken(
      user.id,
      user.username,
      workspaceId,
      Number(user.session_version) || 1
    );
    const res = NextResponse.json({
      nextStep: "authenticated",
      verifiedDeviceName: storedKey.device_name,
      bootstrap,
    });
    res.cookies.set("inv_webauthn_auth", "", { path: "/", maxAge: 0 });
    res.cookies.set(PENDING_PASSKEY_COOKIE_NAME, "", { path: "/", maxAge: 0 });
    res.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
      secure: process.env.NODE_ENV === "production",
    });
    return res;
  } catch (err) {
    await recordDbFailedLogin(rateKey).catch(() => {});
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Face ID authentication error.",
      },
      { status: 401 }
    );
  }
}
