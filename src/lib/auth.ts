import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cookies } from "next/headers";

import { NextResponse } from "next/server";

export const SESSION_COOKIE_NAME = "inv_admin_session";
export const PENDING_2FA_COOKIE_NAME = "inv_2fa_pending";
export const PENDING_PASSKEY_COOKIE_NAME = "inv_passkey_pending";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14; // 14 days
const SESSION_TTL_MS = 1000 * SESSION_TTL_SECONDS;
const CHALLENGE_TTL_MS = 1000 * 60 * 5; // 5 minutes

export function getClientIp(request: Request): string {
  const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  const fwdIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return vercelIp || cfIp || realIp || fwdIp || "local";
}

export function assertSameOrigin(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") {
    return false;
  }
  const origin = request.headers.get("origin");
  if (!origin) {
    return true;
  }
  const requestHost =
    request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!requestHost) {
    return false;
  }
  try {
    return new URL(origin).host.toLowerCase() === requestHost.toLowerCase();
  } catch {
    return false;
  }
}

export function rejectCrossSite(request: Request): NextResponse | null {
  if (!assertSameOrigin(request)) {
    return NextResponse.json(
      { error: "Cross-origin state-changing request blocked." },
      { status: 403 }
    );
  }
  return null;
}

let volatileSecret: string | null = null;

function getSessionSecret(): string {
  if (
    process.env.ADMIN_SESSION_SECRET &&
    process.env.ADMIN_SESSION_SECRET.trim().length >= 24
  ) {
    return process.env.ADMIN_SESSION_SECRET.trim();
  }
  const secretPath = path.join(process.cwd(), ".session-secret");
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, "utf8").trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    return generated;
  } catch {
    if (!volatileSecret) {
      volatileSecret = crypto.randomBytes(32).toString("hex");
    }
    return volatileSecret;
  }
}

export function hashPassword(
  password: string,
  existingSalt?: string
): { salt: string; hash: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

export function verifyPassword(
  password: string,
  salt: string,
  expectedHash: string
): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export type TokenKind = "session" | "2fa_pending" | "passkey_pending";

export interface SessionPayload {
  kind: TokenKind;
  userId: string;
  username: string;
  activeWorkspaceId: string;
  sv?: number;
  exp: number;
}

function signPayload(payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyHmacToken<T>(token: string | undefined): T | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", getSessionSecret())
      .update(encoded)
      .digest();
    const actualSig = Buffer.from(sig, "base64url");
    if (expectedSig.length !== actualSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, actualSig)) return null;
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function createSessionToken(
  userId: string,
  username: string,
  activeWorkspaceId: string,
  sessionVersion = 1
): string {
  return signPayload({
    kind: "session",
    userId,
    username,
    activeWorkspaceId,
    sv: sessionVersion,
    exp: Date.now() + SESSION_TTL_MS,
  });
}

export function createPending2faToken(
  userId: string,
  username: string,
  activeWorkspaceId: string
): string {
  return signPayload({
    kind: "2fa_pending",
    userId,
    username,
    activeWorkspaceId,
    exp: Date.now() + CHALLENGE_TTL_MS,
  });
}

export function createPendingPasskeyToken(
  userId: string,
  username: string,
  activeWorkspaceId: string
): string {
  return signPayload({
    kind: "passkey_pending",
    userId,
    username,
    activeWorkspaceId,
    exp: Date.now() + CHALLENGE_TTL_MS,
  });
}

export function verifySignedToken(
  token: string | undefined,
  expectedKind: TokenKind
): SessionPayload | null {
  const payload = verifyHmacToken<SessionPayload>(token);
  if (
    !payload ||
    payload.kind !== expectedKind ||
    !payload.userId ||
    !payload.username ||
    payload.exp < Date.now()
  ) {
    return null;
  }
  return {
    ...payload,
    activeWorkspaceId: payload.activeWorkspaceId || "ws-sunny",
  };
}

export interface WebAuthnChallengePayload {
  jti: string;
  kind: "authentication" | "registration";
  userId: string;
  challenge: string;
  exp: number;
}

export function createWebAuthnChallengeToken(
  userId: string,
  challenge: string,
  kind: "authentication" | "registration"
): string {
  return signPayload({
    jti: `ch-${crypto.randomUUID()}`,
    kind,
    userId,
    challenge,
    exp: Date.now() + 1000 * 120,
  } satisfies WebAuthnChallengePayload);
}

export function verifyWebAuthnChallengeToken(
  token: string | undefined,
  expectedKind: "authentication" | "registration"
): WebAuthnChallengePayload | null {
  const payload = verifyHmacToken<WebAuthnChallengePayload>(token);
  if (
    !payload ||
    payload.kind !== expectedKind ||
    !payload.jti ||
    !payload.userId ||
    !payload.challenge ||
    payload.exp < Date.now()
  ) {
    return null;
  }
  return payload;
}

export interface TotpSetupPayload {
  secret: string;
  userId: string;
  exp: number;
}

export function createTotpSetupToken(userId: string, secret: string): string {
  return signPayload({
    secret,
    userId,
    exp: Date.now() + 1000 * 60 * 10,
  } satisfies TotpSetupPayload);
}

export function verifyTotpSetupToken(
  token: string | undefined,
  expectedUserId: string
): string | null {
  const payload = verifyHmacToken<TotpSetupPayload>(token);
  if (
    !payload ||
    !payload.secret ||
    payload.userId !== expectedUserId ||
    payload.exp < Date.now()
  ) {
    return null;
  }
  return payload.secret;
}

export async function getAdminSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySignedToken(token, "session");
}

export async function getPending2faChallenge(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PENDING_2FA_COOKIE_NAME)?.value;
  return verifySignedToken(token, "2fa_pending");
}

export async function getPendingPasskeyChallenge(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PENDING_PASSKEY_COOKIE_NAME)?.value;
  return verifySignedToken(token, "passkey_pending");
}

export const SESSION_MAX_AGE = SESSION_TTL_SECONDS;
export const PENDING_CHALLENGE_MAX_AGE = 60 * 5;
