import { NextResponse } from "next/server";
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  createSessionToken,
  getPending2faChallenge,
  PENDING_2FA_COOKIE_NAME,
  recordFailedLogin,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE,
} from "@/lib/auth";
import {
  findAdminById,
  getNeonSql,
  loadBootstrapForUser,
  mapAdminUserPublic,
} from "@/lib/neonDb";
import { hashBackupCode, verifyTotpCode } from "@/lib/totp";

export async function POST(request: Request) {
  try {
    const challenge = await getPending2faChallenge();
    if (!challenge) {
      return NextResponse.json(
        { error: "2FA session expired. Please sign in with your password again." },
        { status: 401 }
      );
    }

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const rateKey = `2fa:${ip}:${challenge.username}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: `Too many 2FA attempts. Wait ${limit.retryAfterSeconds}s.`,
        },
        { status: 429 }
      );
    }

    const body = (await request.json()) as { code?: string };
    const submitted = (body.code || "").trim();
    if (!submitted) {
      return NextResponse.json(
        { error: "Enter your 6-digit Authenticator code or a backup recovery code." },
        { status: 400 }
      );
    }

    const user = await findAdminById(challenge.userId);
    if (!user || !user.totp_enabled || !user.totp_secret) {
      return NextResponse.json({ error: "2FA not configured for account." }, { status: 400 });
    }

    let valid = verifyTotpCode(user.totp_secret, submitted, 1);
    let remainingBackups = Array.isArray(user.backup_codes_hash_json)
      ? user.backup_codes_hash_json
      : [];

    if (!valid) {
      const candidateHash = hashBackupCode(submitted);
      const matchIdx = remainingBackups.indexOf(candidateHash);
      if (matchIdx !== -1) {
        valid = true;
        remainingBackups = remainingBackups.filter((_, i) => i !== matchIdx);
        const sql = getNeonSql();
        await sql`
          UPDATE admin_users
          SET backup_codes_hash_json = ${JSON.stringify(remainingBackups)}::jsonb
          WHERE id = ${user.id};
        `;
      }
    }

    if (!valid) {
      recordFailedLogin(rateKey);
      return NextResponse.json(
        { error: "Invalid Authenticator code. Check device time or use a backup code." },
        { status: 401 }
      );
    }

    clearLoginRateLimit(rateKey);
    const workspaceId = user.workspace_id || challenge.activeWorkspaceId || "ws-sunny";
    const sessionToken = createSessionToken(user.id, user.username, workspaceId);
    const publicUser = mapAdminUserPublic(
      user as unknown as Record<string, unknown>
    );
    const bootstrap = await loadBootstrapForUser(publicUser, workspaceId);

    const res = NextResponse.json({ ok: true, bootstrap });
    res.cookies.set(PENDING_2FA_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    res.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
      secure: process.env.NODE_ENV === "production",
    });

    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "2FA verification failed." },
      { status: 500 }
    );
  }
}
