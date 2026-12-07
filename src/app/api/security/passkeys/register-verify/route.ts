import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { rejectCrossSite } from "@/lib/auth";
import {
  getNeonSql,
  listUserPasskeys,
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
    const cookieStore = await cookies();
    const challengeId = cookieStore.get("inv_webauthn_reg")?.value;
    if (!challengeId) {
      return NextResponse.json(
        { error: "Biometric registration session expired. Please try again." },
        { status: 400 }
      );
    }

    const sql = getNeonSql();
    const chRows = await sql`
      DELETE FROM webauthn_challenges
      WHERE id = ${challengeId} AND kind = 'registration'
      RETURNING challenge, user_id, expires_at;
    `;

    if (chRows.length === 0) {
      return NextResponse.json(
        { error: "Challenge not found or already used." },
        { status: 400 }
      );
    }

    const ch = chRows[0] as {
      challenge: string;
      user_id: string;
      expires_at: string;
    };
    if (
      ch.user_id !== ctx.user.id ||
      new Date(ch.expires_at).getTime() < Date.now()
    ) {
      return NextResponse.json(
        { error: "Challenge expired or invalid user." },
        { status: 400 }
      );
    }

    const body = (await request.json()) as {
      attestationResponse?: RegistrationResponseJSON;
      deviceName?: string;
    };

    if (!body.attestationResponse) {
      return NextResponse.json(
        { error: "Missing WebAuthn registration response." },
        { status: 400 }
      );
    }

    const { rpID, expectedOrigins } = resolveWebAuthnRp(request);
    const verification = await verifyRegistrationResponse({
      response: body.attestationResponse,
      expectedChallenge: ch.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: rpID,
      requireUserPresence: true,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      return NextResponse.json(
        { error: "Hardware biometric verification failed." },
        { status: 400 }
      );
    }

    const { credential, credentialDeviceType, credentialBackedUp } =
      verification.registrationInfo;
    const publicKeyB64 = Buffer.from(credential.publicKey).toString("base64url");
    const deviceName =
      (body.deviceName || "").trim().slice(0, 60) ||
      "Face ID / Biometric Passkey";

    await sql`
      INSERT INTO admin_passkeys (
        id, user_id, rp_id, device_name, public_key_b64, counter,
        transports_json, device_type, backed_up
      )
      VALUES (
        ${credential.id},
        ${ctx.user.id},
        ${rpID},
        ${deviceName},
        ${publicKeyB64},
        ${credential.counter},
        ${JSON.stringify(credential.transports || [])}::jsonb,
        ${credentialDeviceType},
        ${Boolean(credentialBackedUp)}
      )
      ON CONFLICT (id) DO UPDATE SET
        rp_id = EXCLUDED.rp_id,
        device_name = EXCLUDED.device_name,
        public_key_b64 = EXCLUDED.public_key_b64,
        counter = EXCLUDED.counter;
    `;

    const passkeys = await listUserPasskeys(ctx.user.id);
    const res = NextResponse.json({ verified: true, passkeys });
    res.cookies.set("inv_webauthn_reg", "", { path: "/", maxAge: 0 });
    return res;
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Biometric verification error.",
      },
      { status: 500 }
    );
  }
}
