"use client";

import React, { useEffect, useState, useSyncExternalStore } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Lock,
  ScanFace,
  ShieldCheck,
  User,
} from "lucide-react";
import type { BootstrapPayload } from "@/types/invoice";

type BiometricStage =
  | "idle"
  | "preparing"
  | "waiting_sensor"
  | "verifying"
  | "verified_success"
  | "verified_totp";

const emptySubscribe = () => () => {};

interface LoginViewProps {
  databaseConfigured: boolean;
  databaseError?: string | null;
  statusNotice?: string | null;
  onSuccess: (bootstrap?: BootstrapPayload) => void;
}

export function LoginView({
  databaseConfigured,
  databaseError,
  statusNotice,
  onSuccess,
}: LoginViewProps) {
  const [step, setStep] = useState<"credentials" | "passkey" | "totp">(
    "credentials"
  );
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [biometricStage, setBiometricStage] = useState<BiometricStage>("idle");
  const [verifiedDeviceName, setVerifiedDeviceName] = useState<string | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const biometricLoading = biometricStage !== "idle";

  const insecureHttpHost = useSyncExternalStore(
    emptySubscribe,
    () => (!window.isSecureContext ? window.location.host : null),
    () => null
  );

  // Silently wake Neon Postgres compute & schema cache in background as login card opens
  useEffect(() => {
    if (!databaseConfigured) return;
    void fetch("/api/health", { cache: "no-store" })
      .then((res) => res.text())
      .catch(() => {});
  }, [databaseConfigured]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json()) as {
        error?: string;
        requires2fa?: boolean;
        requiresPasskey?: boolean;
        bootstrap?: BootstrapPayload;
      };
      if (!res.ok) {
        setError(data.error || "Invalid login.");
        return;
      }
      if (data.requiresPasskey) {
        setStep("passkey");
        return;
      }
      if (data.requires2fa) {
        setStep("totp");
        setTotpCode("");
        return;
      }
      onSuccess(data.bootstrap);
    } catch {
      setError("Network error while signing in.");
    } finally {
      setLoading(false);
    }
  };

  const handleBiometricLogin = async () => {
    if (
      typeof window !== "undefined" &&
      (!window.isSecureContext || !window.PublicKeyCredential)
    ) {
      setBiometricStage("idle");
      setError(
        `Face ID / Touch ID is blocked by mobile browsers over plain HTTP (${window.location.host}). Open your HTTPS Vercel deployment link on iPhone/Android to use Face ID, or sign in with Password above.`
      );
      return;
    }
    setBiometricStage("preparing");
    setVerifiedDeviceName(null);
    setError(null);
    try {
      const optRes = await fetch("/api/auth/passkey/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      const optJson = (await optRes.json()) as {
        options?: PublicKeyCredentialRequestOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optJson.options) {
        setBiometricStage("idle");
        setError(
          optJson.error || "Could not start Face ID / Biometric authentication."
        );
        return;
      }

      setBiometricStage("waiting_sensor");
      const assertion = await startAuthentication({
        optionsJSON: optJson.options,
      });

      setBiometricStage("verifying");
      const verifyRes = await fetch("/api/auth/passkey/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assertionResponse: assertion }),
      });
      const verifyJson = (await verifyRes.json()) as {
        nextStep?: "authenticated" | "totp_required";
        verifiedDeviceName?: string;
        bootstrap?: BootstrapPayload;
        error?: string;
      };

      if (!verifyRes.ok) {
        setBiometricStage("idle");
        setError(verifyJson.error || "Biometric signature verification failed.");
        return;
      }

      setVerifiedDeviceName(
        verifyJson.verifiedDeviceName || "Face ID / Touch ID Passkey"
      );

      if (verifyJson.nextStep === "totp_required") {
        setBiometricStage("verified_totp");
        await new Promise((r) => setTimeout(r, 850));
        setBiometricStage("idle");
        setStep("totp");
        setTotpCode("");
        return;
      }

      setBiometricStage("verified_success");
      await new Promise((r) => setTimeout(r, 850));
      setBiometricStage("idle");
      onSuccess(verifyJson.bootstrap);
    } catch (err) {
      setBiometricStage("idle");
      if (err instanceof Error && err.name === "NotAllowedError") {
        setError(
          "Face ID / Touch ID was cancelled, timed out, or this phone does not have a passkey saved for this domain yet. Sign in with Password first, then register this device inside 2FA, Payoneer & Setup."
        );
      } else if (err instanceof Error && err.name === "SecurityError") {
        setError(
          "Biometric Face ID requires an HTTPS URL (like Vercel) and cannot run on plain HTTP IP addresses."
        );
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Biometric login requires HTTPS or localhost on a registered device."
        );
      }
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/verify-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode }),
      });
      const data = (await res.json()) as {
        error?: string;
        ok?: boolean;
        bootstrap?: BootstrapPayload;
      };
      if (!res.ok) {
        setError(data.error || "Invalid 2FA code.");
        return;
      }
      onSuccess(data.bootstrap);
    } catch {
      setError("Network error verifying 2FA.");
    } finally {
      setLoading(false);
    }
  };

  const renderBiometricProgress = () => {
    if (biometricStage === "idle") return null;
    const isVerified =
      biometricStage === "verified_success" ||
      biometricStage === "verified_totp";
    const step1Done = biometricStage !== "preparing";
    const step2Done =
      biometricStage === "verifying" || isVerified;
    const step3Done = isVerified;

    return (
      <div
        className={`rounded-xl border p-3.5 text-xs transition-all ${
          isVerified
            ? "border-emerald-300 bg-emerald-50 text-emerald-950"
            : "border-indigo-200 bg-indigo-50/70 text-slate-800"
        }`}
      >
        <div className="mb-2 flex items-center gap-2 font-bold">
          {isVerified ? (
            <>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>Face ID / Touch ID Verified ✓</span>
            </>
          ) : (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-[#1F2A8A]" />
              <span>Biometric Verification in Progress</span>
            </>
          )}
        </div>

        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-center gap-2">
            {step1Done ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#1F2A8A]" />
            )}
            <span>1. Server challenge generated</span>
          </div>
          <div className="flex items-center gap-2">
            {step2Done ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : biometricStage === "waiting_sensor" ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#1F2A8A]" />
            ) : (
              <span className="h-3.5 w-3.5 shrink-0 text-center text-slate-400">
                •
              </span>
            )}
            <span>
              {biometricStage === "waiting_sensor"
                ? "2. Scan Face ID / Touch ID on your device prompt now..."
                : "2. Hardware biometric scan confirmed"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {step3Done ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : biometricStage === "verifying" ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#1F2A8A]" />
            ) : (
              <span className="h-3.5 w-3.5 shrink-0 text-center text-slate-400">
                •
              </span>
            )}
            <span>
              {isVerified
                ? `3. Verified "${verifiedDeviceName}" — ${
                    biometricStage === "verified_totp"
                      ? "Proceeding to 2FA code..."
                      : "Opening dashboard..."
                  }`
                : "3. Verifying Secure Enclave key & anti-clone counter"}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const renderHttpBiometricNotice = () => {
    if (!insecureHttpHost) return null;
    return (
      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-950">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <span>
          <strong>iPhone / Mobile HTTP Notice:</strong> Browsers block Face ID
          on plain HTTP (<code>{insecureHttpHost}</code>). Use your{" "}
          <strong>Vercel HTTPS</strong> link on iPhone for Face ID, or sign in
          with <strong>Password</strong>.
        </span>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        {!databaseConfigured || databaseError ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="space-y-1.5">
                <p className="font-semibold">Neon Database Connection Required</p>
                <p className="leading-relaxed text-amber-900">
                  {databaseError ||
                    "Add your Neon Postgres connection string (DATABASE_URL) inside .env.local and restart the server."}
                </p>
                <code className="block overflow-x-auto rounded bg-white/80 px-2 py-1 font-mono text-[11px] text-amber-950">
                  DATABASE_URL=&quot;postgresql://...@...neon.tech/neondb?sslmode=require&quot;
                </code>
              </div>
            </div>
          </div>
        ) : null}

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6 flex items-center gap-3 border-b border-slate-100 pb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#1F2A8A] text-white">
              {step === "totp" ? (
                <ShieldCheck className="h-5 w-5" />
              ) : step === "passkey" ? (
                <ScanFace className="h-5 w-5" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {step === "totp"
                  ? "Google Authenticator"
                  : step === "passkey"
                    ? "Hardware Biometric Check"
                    : "Private Billing Workspace"}
              </p>
              <h1 className="text-xl font-bold text-slate-900">
                {step === "totp"
                  ? "Enter Authenticator Code"
                  : step === "passkey"
                    ? "Verify with Face ID / Touch ID"
                    : "Invoice & Payoneer Admin"}
              </h1>
            </div>
          </div>

          {statusNotice && step === "credentials" && !error && biometricStage === "idle" ? (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>{statusNotice}</span>
            </div>
          ) : null}

          {step === "credentials" ? (
            <div className="space-y-4">
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-username"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Username
                  </label>
                  <div className="relative mt-1">
                    <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="login-username"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 focus:border-[#1F2A8A] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Password
                  </label>
                  <div className="relative mt-1">
                    <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="login-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 focus:border-[#1F2A8A] focus:outline-none"
                    />
                  </div>
                </div>

                {error ? (
                  <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                    {error}
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={loading || biometricLoading}
                  className="min-h-[44px] w-full rounded-lg bg-[#1F2A8A] py-2.5 text-sm font-semibold text-white transition hover:bg-[#192272] disabled:opacity-60"
                >
                  {loading ? "Signing in..." : "Login"}
                </button>
              </form>

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-[11px] uppercase">
                  <span className="bg-white px-2 font-semibold text-slate-400">
                    or hardware biometric
                  </span>
                </div>
              </div>

              {renderHttpBiometricNotice()}

              {renderBiometricProgress()}

              <button
                type="button"
                disabled={biometricLoading || loading}
                onClick={() => void handleBiometricLogin()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-50 py-2.5 text-sm font-semibold text-slate-900 transition hover:bg-slate-100 disabled:opacity-60"
              >
                <ScanFace className="h-4 w-4 text-[#1F2A8A]" />
                <span>
                  {biometricStage === "preparing"
                    ? "Preparing Biometric..."
                    : biometricStage === "waiting_sensor"
                      ? "Scan Face ID / Touch ID..."
                      : biometricStage === "verifying"
                        ? "Verifying Hardware Key..."
                        : biometricStage === "verified_success" ||
                            biometricStage === "verified_totp"
                          ? "Face ID Verified ✓"
                          : "Login with Face ID / Touch ID"}
                </span>
              </button>

              <p className="text-center text-[11px] text-slate-500">
                Uses TrueDepth / Secure Enclave WebAuthn passkeys — cannot be
                fooled by printed or phone photos. Password logins always require
                2FA if active.
              </p>
            </div>
          ) : step === "passkey" ? (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-600">
                Strict Hardware MFA is enabled for <strong>@{username}</strong>.
                Confirm your identity using your enrolled <strong>Face ID</strong>{" "}
                or <strong>Touch ID</strong> passkey to continue.
              </p>

              {renderHttpBiometricNotice()}

              {error ? (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                  {error}
                </p>
              ) : null}

              {renderBiometricProgress()}

              <button
                type="button"
                disabled={biometricLoading}
                onClick={() => void handleBiometricLogin()}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#1F2A8A] py-2.5 text-sm font-semibold text-white transition hover:bg-[#192272] disabled:opacity-60"
              >
                <ScanFace className="h-5 w-5" />
                <span>
                  {biometricStage === "preparing"
                    ? "Preparing Biometric..."
                    : biometricStage === "waiting_sensor"
                      ? "Confirm Face ID / Touch ID..."
                      : biometricStage === "verifying"
                        ? "Verifying Signature..."
                        : biometricStage === "verified_success" ||
                            biometricStage === "verified_totp"
                          ? "Verified ✓"
                          : "Tap to Verify Face ID / Touch ID"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStep("credentials");
                  setError(null);
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Login</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleTotpSubmit} className="space-y-4">
              <div className="space-y-1.5 text-xs leading-relaxed text-slate-600">
                <p>
                  Enter the 6-digit code for <strong>@{username}</strong> from{" "}
                  <strong>Google Authenticator</strong> or iPhone&apos;s
                  built-in <strong>Settings → Passwords</strong> (no extra app
                  needed if saved in iCloud Keychain).
                </p>
                <p className="rounded-lg border border-indigo-100 bg-indigo-50/70 px-3 py-2 text-[11px] text-indigo-950">
                  <strong>No app on this phone?</strong> Enter any 8-character{" "}
                  <strong>Backup Code</strong> (e.g.{" "}
                  <code>A1B2-C3D4</code>) generated on your Mac under{" "}
                  <strong>2FA, Payoneer &amp; Setup</strong>, or reset 2FA from
                  an already signed-in device.
                </p>
              </div>

              <div>
                <label
                  htmlFor="login-totp"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Authenticator / Backup Code
                </label>
                <input
                  id="login-totp"
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="6-digit code (e.g. 482910)"
                  className="mt-1 min-h-[46px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-center font-mono text-lg font-bold tracking-widest text-slate-900 focus:border-[#1F2A8A] focus:outline-none"
                />
              </div>

              {insecureHttpHost ? (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    Face ID cannot run on HTTP (<code>{insecureHttpHost}</code>
                    ). Open your Vercel <strong>HTTPS</strong> URL on mobile.
                  </span>
                </div>
              ) : null}

              {error ? (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                  {error}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={loading}
                className="min-h-[44px] w-full rounded-lg bg-[#1F2A8A] py-2.5 text-sm font-semibold text-white transition hover:bg-[#192272] disabled:opacity-60"
              >
                {loading ? "Verifying Code..." : "Verify & Unlock Dashboard"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setStep("credentials");
                  setError(null);
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Login</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
