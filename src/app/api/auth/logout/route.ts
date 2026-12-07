import { NextResponse } from "next/server";
import {
  getAdminSession,
  PENDING_2FA_COOKIE_NAME,
  PENDING_PASSKEY_COOKIE_NAME,
  rejectCrossSite,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { ensureNeonSchema, getNeonSql, hasDatabaseUrl } from "@/lib/neonDb";

export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;

  const body = (await request.json().catch(() => ({}))) as {
    allDevices?: boolean;
  };

  // Bump session_version across all sessions if requested ("Logout All Devices")
  if (body.allDevices && hasDatabaseUrl()) {
    const session = await getAdminSession();
    if (session) {
      await ensureNeonSchema();
      const sql = getNeonSql();
      await sql`
        UPDATE admin_users
        SET session_version = session_version + 1
        WHERE id = ${session.userId};
      `;
    }
  }

  const res = NextResponse.json({ ok: true, revokedAll: Boolean(body.allDevices) });
  for (const name of [
    SESSION_COOKIE_NAME,
    PENDING_2FA_COOKIE_NAME,
    PENDING_PASSKEY_COOKIE_NAME,
  ]) {
    res.cookies.set(name, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
  }
  return res;
}
