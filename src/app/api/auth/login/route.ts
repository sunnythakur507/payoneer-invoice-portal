import { NextResponse } from "next/server";
import {
  createPending2faToken,
  createPendingPasskeyToken,
  createSessionToken,
  getClientIp,
  PENDING_2FA_COOKIE_NAME,
  PENDING_CHALLENGE_MAX_AGE,
  PENDING_PASSKEY_COOKIE_NAME,
  rejectCrossSite,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE,
  verifyPassword,
} from "@/lib/auth";
import {
  checkDbLoginRateLimit,
  clearDbLoginRateLimit,
  findAdminByUsername,
  hasDatabaseUrl,
  listUserPasskeySecrets,
  loadBootstrapForUser,
  mapAdminUserPublic,
  MissingNeonConfigError,
  recordDbFailedLogin,
} from "@/lib/neonDb";
import { resolveWebAuthnRp } from "@/lib/webauthnConfig";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  if (!hasDatabaseUrl()) {
    return NextResponse.json(
      {
        error:
          "Neon DATABASE_URL is not configured. Add your Neon connection string in .env.local first.",
        needsSetup: true,
      },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json()) as {
      username?: string;
      password?: string;
    };
    const username = (body.username || "").trim().toLowerCase();
    const password = body.password || "";

    const ip = getClientIp(request);
    const rateKey = `${ip}:${username}`;
    const limit = await checkDbLoginRateLimit(rateKey);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: `Too many failed login attempts. Wait ${limit.retryAfterSeconds}s.`,
        },
        { status: 429 }
      );
    }

    if (!username || !password) {
      return NextResponse.json(
        { error: "Username and password are required." },
        { status: 400 }
      );
    }

    const user = await findAdminByUsername(username);
    if (
      !user ||
      !verifyPassword(password, user.password_salt, user.password_hash)
    ) {
      await recordDbFailedLogin(rateKey);
      return NextResponse.json(
        { error: "Invalid username or password." },
        { status: 401 }
      );
    }

    await clearDbLoginRateLimit(rateKey);
    const workspaceId = user.workspace_id || "ws-sunny";

    // Strict Zero-Trust Hardware Biometric Gate (only enforces passkeys registered on THIS domain rpID)
    if (user.require_passkey_after_password) {
      const { rpID } = resolveWebAuthnRp(request);
      const keys = await listUserPasskeySecrets(user.id, rpID);
      if (keys.length > 0) {
        const pendingPk = createPendingPasskeyToken(
          user.id,
          user.username,
          workspaceId
        );
        const res = NextResponse.json({
          requiresPasskey: true,
          username: user.username,
        });
        res.cookies.set(PENDING_PASSKEY_COOKIE_NAME, pendingPk, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: PENDING_CHALLENGE_MAX_AGE,
          secure: process.env.NODE_ENV === "production",
        });
        return res;
      }
    }

    // Enforce Google Authenticator 2FA challenge if enabled for this account
    if (user.totp_enabled && user.totp_secret) {
      const pendingToken = createPending2faToken(
        user.id,
        user.username,
        workspaceId
      );
      const res = NextResponse.json({
        requires2fa: true,
        username: user.username,
      });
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
    const bootstrap = await loadBootstrapForUser(publicUser, workspaceId);
    const token = createSessionToken(
      user.id,
      user.username,
      workspaceId,
      Number(user.session_version) || 1
    );
    const res = NextResponse.json({
      requires2fa: false,
      user: publicUser,
      bootstrap,
    });

    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
      secure: process.env.NODE_ENV === "production",
    });

    return res;
  } catch (err) {
    if (err instanceof MissingNeonConfigError) {
      return NextResponse.json(
        { error: err.message, needsSetup: true },
        { status: 503 }
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Login failed: ${err.message}`
            : "Authentication error.",
      },
      { status: 500 }
    );
  }
}
