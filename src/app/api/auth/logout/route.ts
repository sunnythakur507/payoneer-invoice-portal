import { NextResponse } from "next/server";
import {
  PENDING_2FA_COOKIE_NAME,
  PENDING_PASSKEY_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";

export async function POST() {
  const res = NextResponse.json({ ok: true });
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
