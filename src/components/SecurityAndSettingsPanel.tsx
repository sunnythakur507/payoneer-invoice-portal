"use client";

import React, { useState, useSyncExternalStore } from "react";
import { startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  Building,
  CheckCircle2,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  PlusCircle,
  RefreshCw,
  Save,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { SelectDropdown } from "@/components/SelectDropdown";
import { CURRENCY_META } from "@/lib/currency";
import {
  AdminUserPublic,
  BootstrapPayload,
  CurrencyCode,
  IssuerProfile,
  PasskeyDevicePublic,
  WorkspaceSummary,
} from "@/types/invoice";

const emptySubscribe = () => () => {};

interface SecurityAndSettingsPanelProps {
  user: AdminUserPublic;
  activeWorkspace: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
  profile: IssuerProfile;
  passkeys: PasskeyDevicePublic[];
  onProfileSaved: (profile: IssuerProfile, msg: string) => void;
  on2faChanged: (totpEnabled: boolean, msg: string) => void;
  onPasskeysUpdated: (
    passkeys: PasskeyDevicePublic[],
    policy: {
      requirePasskeyAfterPassword: boolean;
      passkeyBypassesTotp: boolean;
    },
    msg: string
  ) => void;
  onWorkspaceReplaced: (payload: Partial<BootstrapPayload>, msg: string) => void;
  onLogoutAllDevices: () => Promise<void>;
}

export function SecurityAndSettingsPanel({
  user,
  activeWorkspace,
  workspaces,
  profile,
  passkeys,
  onProfileSaved,
  on2faChanged,
  onPasskeysUpdated,
  onWorkspaceReplaced,
  onLogoutAllDevices,
}: SecurityAndSettingsPanelProps) {
  // Profile & password state
  const [fullName, setFullName] = useState(profile.fullName);
  const [addressLine, setAddressLine] = useState(profile.addressLine);
  const [pinCode, setPinCode] = useState(profile.pinCode);
  const [cityStateCountry, setCityStateCountry] = useState(
    profile.cityStateCountry
  );
  const [contactWhatsapp, setContactWhatsapp] = useState(profile.contactWhatsapp);
  const [defaultCurrency, setDefaultCurrency] = useState<CurrencyCode>(
    profile.defaultCurrency
  );
  const [defaultHourlyRate, setDefaultHourlyRate] = useState(
    profile.defaultHourlyRate
  );
  const [payoneerEmail, setPayoneerEmail] = useState(profile.payoneerEmail);
  const [currentPasswordForProfile, setCurrentPasswordForProfile] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // 2FA state
  const [setupQrUri, setSetupQrUri] = useState<string | null>(null);
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [regenPwd, setRegenPwd] = useState("");
  const [disablePwd, setDisablePwd] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [lostAuthenticator, setLostAuthenticator] = useState(false);
  const [busy2fa, setBusy2fa] = useState(false);

  // Client hostname & secure context info for cross-device passkey awareness
  const currentHost = useSyncExternalStore(
    emptySubscribe,
    () => window.location.hostname,
    () => ""
  );
  const isSecureOrigin = useSyncExternalStore(
    emptySubscribe,
    () => window.isSecureContext,
    () => true
  );

  // One-Click Demo & Workspace Provisioner
  const [demoCompanyName, setDemoCompanyName] = useState("");
  const [demoCity, setDemoCity] = useState("Toronto, Canada");
  const [demoPhone, setDemoPhone] = useState("+1 416-555-0199");
  const [demoCurrency, setDemoCurrency] = useState<CurrencyCode>("CAD");
  const [demoRate, setDemoRate] = useState(45);
  const [demoSeedSamples, setDemoSeedSamples] = useState(true);
  const [tenantUsername, setTenantUsername] = useState("");
  const [tenantPassword, setTenantPassword] = useState("");
  const [creatingWs, setCreatingWs] = useState(false);

  const [revokingSessions, setRevokingSessions] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Face ID / Biometric Passkey enrollment state
  const [newDeviceName, setNewDeviceName] = useState("Sunny iPhone / MacBook");
  const [enrollPassword, setEnrollPassword] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [pendingPolicyAction, setPendingPolicyAction] = useState<{
    patch: {
      requirePasskeyAfterPassword?: boolean;
      passkeyBypassesTotp?: boolean;
    };
    successMsg: string;
    label: string;
  } | null>(null);
  const [policyConfirmPwd, setPolicyConfirmPwd] = useState("");
  const [enrollStage, setEnrollStage] = useState<
    "idle" | "preparing" | "waiting_sensor" | "saving" | "verified"
  >("idle");
  const [lastEnrolledDevice, setLastEnrolledDevice] =
    useState<PasskeyDevicePublic | null>(null);
  const [removePasskeyTarget, setRemovePasskeyTarget] = useState<string | null>(
    null
  );
  const [removePasskeyPassword, setRemovePasskeyPassword] = useState("");

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setError(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          addressLine,
          pinCode,
          cityStateCountry,
          contactWhatsapp,
          defaultCurrency,
          defaultHourlyRate,
          payoneerEmail,
          currentPassword: currentPasswordForProfile || undefined,
          newPassword: newPassword.trim() || undefined,
        }),
      });
      const json = (await res.json()) as {
        profile?: IssuerProfile;
        passwordRotated?: boolean;
        error?: string;
      };
      if (!res.ok || !json.profile) {
        setError(json.error || "Could not update profile.");
        return;
      }
      setCurrentPasswordForProfile("");
      setNewPassword("");
      onProfileSaved(
        json.profile,
        json.passwordRotated
          ? "✓ Password rotated & older sessions invalidated in Neon DB"
          : "✓ Issuer profile & security updated in Neon DB"
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleBegin2faSetup = async () => {
    setBusy2fa(true);
    setError(null);
    setBackupCodes(null);
    try {
      const res = await fetch("/api/security/2fa", { method: "POST" });
      const json = (await res.json()) as {
        otpAuthUri?: string;
        secret?: string;
        error?: string;
      };
      if (!res.ok || !json.otpAuthUri) {
        setError(json.error || "Failed to initialize 2FA.");
        return;
      }
      setSetupQrUri(json.otpAuthUri);
      setSetupSecret(json.secret || null);
      setTotpVerifyCode("");
    } finally {
      setBusy2fa(false);
    }
  };

  const handleConfirm2faEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy2fa(true);
    setError(null);
    try {
      const res = await fetch("/api/security/2fa", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpVerifyCode }),
      });
      const json = (await res.json()) as {
        enabled?: boolean;
        backupCodes?: string[];
        error?: string;
      };
      if (!res.ok || !json.enabled) {
        setError(json.error || "Invalid code.");
        return;
      }
      setSetupQrUri(null);
      setSetupSecret(null);
      setBackupCodes(json.backupCodes || []);
      on2faChanged(true, "✓ Google Authenticator 2FA is now active on admin login");
    } finally {
      setBusy2fa(false);
    }
  };

  const handleRegenerateBackupCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy2fa(true);
    setError(null);
    try {
      const res = await fetch("/api/security/2fa", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: regenPwd }),
      });
      const json = (await res.json()) as {
        backupCodes?: string[];
        error?: string;
      };
      if (!res.ok || !json.backupCodes) {
        setError(json.error || "Could not generate backup codes.");
        return;
      }
      setRegenPwd("");
      setBackupCodes(json.backupCodes);
      on2faChanged(
        true,
        "✓ Generated 8 fresh backup recovery codes (save them for mobile login)"
      );
    } finally {
      setBusy2fa(false);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy2fa(true);
    setError(null);
    try {
      const res = await fetch("/api/security/2fa", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: disablePwd,
          code: lostAuthenticator ? "" : disableCode,
          lostAuthenticator,
        }),
      });
      const json = (await res.json()) as { enabled?: boolean; error?: string };
      if (!res.ok) {
        setError(json.error || "Could not disable 2FA.");
        return;
      }
      setDisablePwd("");
      setDisableCode("");
      setLostAuthenticator(false);
      setBackupCodes(null);
      on2faChanged(
        false,
        "2FA disabled for your account — you can sign in with Password on mobile or re-setup 2FA anytime"
      );
    } finally {
      setBusy2fa(false);
    }
  };

  const handleQuickDemoWorkspace = async (presetName?: string) => {
    setCreatingWs(true);
    setError(null);
    try {
      const targetName = presetName || demoCompanyName.trim();
      if (!targetName) {
        setError("Enter a Company or Demo Workspace Name.");
        return;
      }
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: targetName,
          fullName: targetName,
          isDemo: Boolean(presetName),
          cityStateCountry: presetName ? "Bengaluru, India" : demoCity,
          contactWhatsapp: presetName ? "+91 98111-22334" : demoPhone,
          defaultCurrency: presetName ? "USD" : demoCurrency,
          defaultHourlyRate: presetName ? 50 : demoRate,
          seedDemoData: demoSeedSamples,
          tenantUsername: presetName ? "" : tenantUsername.trim(),
          tenantPassword: presetName ? "" : tenantPassword.trim(),
        }),
      });
      const json = (await res.json()) as Partial<BootstrapPayload> & {
        createdLoginUsername?: string | null;
        error?: string;
      };
      if (!res.ok || !json.activeWorkspace) {
        setError(json.error || "Failed to provision workspace.");
        return;
      }
      setDemoCompanyName("");
      setTenantUsername("");
      setTenantPassword("");
      onWorkspaceReplaced(
        json,
        json.createdLoginUsername
          ? `✓ Created isolated workspace "${targetName}" + login @${json.createdLoginUsername}`
          : `✓ Switched into new isolated workspace "${targetName}"`
      );
    } finally {
      setCreatingWs(false);
    }
  };

  const handleSwitchWorkspace = async (workspaceId: string) => {
    const res = await fetch("/api/workspaces", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId }),
    });
    const json = (await res.json()) as Partial<BootstrapPayload>;
    if (res.ok && json.activeWorkspace) {
      onWorkspaceReplaced(
        json,
        `Switched workspace to ${json.activeWorkspace.displayName}`
      );
    }
  };

  const handleDeleteWorkspace = async (wsId: string) => {
    const res = await fetch(`/api/workspaces?id=${encodeURIComponent(wsId)}`, {
      method: "DELETE",
    });
    const json = (await res.json()) as Partial<BootstrapPayload>;
    if (res.ok && json.activeWorkspace) {
      onWorkspaceReplaced(json, "Demo workspace removed cleanly");
    }
  };

  const handleRegisterPasskey = async () => {
    if (
      typeof window !== "undefined" &&
      (!window.isSecureContext || !window.PublicKeyCredential)
    ) {
      setError(
        `Face ID / Touch ID registration requires HTTPS (like your Vercel URL) or localhost on Mac — mobile browsers block it over plain HTTP (${window.location.host}).`
      );
      return;
    }
    if (!enrollPassword) {
      setError(
        "Enter your current login password first before registering Face ID / Touch ID."
      );
      return;
    }
    setPasskeyBusy(true);
    setEnrollStage("preparing");
    setLastEnrolledDevice(null);
    setError(null);
    try {
      const optRes = await fetch("/api/security/passkeys/register-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: enrollPassword }),
      });
      const optJson = (await optRes.json()) as {
        options?: PublicKeyCredentialCreationOptionsJSON;
        error?: string;
      };
      if (!optRes.ok || !optJson.options) {
        setEnrollStage("idle");
        setError(optJson.error || "Could not start Face ID registration.");
        return;
      }

      setEnrollStage("waiting_sensor");
      const attestation = await startRegistration({
        optionsJSON: optJson.options,
      });

      setEnrollStage("saving");
      const verRes = await fetch("/api/security/passkeys/register-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attestationResponse: attestation,
          deviceName: newDeviceName.trim() || "Face ID / Biometric Device",
        }),
      });
      const verJson = (await verRes.json()) as {
        verified?: boolean;
        passkeys?: PasskeyDevicePublic[];
        error?: string;
      };
      if (!verRes.ok || !verJson.verified || !verJson.passkeys) {
        setEnrollStage("idle");
        setError(verJson.error || "Biometric device verification failed.");
        return;
      }

      setEnrollPassword("");
      setEnrollStage("verified");
      setLastEnrolledDevice(verJson.passkeys[0] || null);
      onPasskeysUpdated(
        verJson.passkeys,
        {
          requirePasskeyAfterPassword: user.requirePasskeyAfterPassword,
          passkeyBypassesTotp: user.passkeyBypassesTotp,
        },
        "✓ Face ID / Touch ID verified & enabled for login!"
      );
    } catch (err) {
      setEnrollStage("idle");
      if (err instanceof Error && err.name === "NotAllowedError") {
        setError("Face ID / Touch ID enrollment cancelled before verification.");
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Biometric enrollment requires HTTPS or localhost."
        );
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleUpdatePasskeyPolicy = async (
    patch: {
      requirePasskeyAfterPassword?: boolean;
      passkeyBypassesTotp?: boolean;
      currentPassword?: string;
    },
    successMsg: string
  ) => {
    setPasskeyBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/security/passkeys", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as {
        passkeys?: PasskeyDevicePublic[];
        requirePasskeyAfterPassword?: boolean;
        passkeyBypassesTotp?: boolean;
        requiresPassword?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || "Could not update policy.");
        return;
      }
      setPendingPolicyAction(null);
      setPolicyConfirmPwd("");
      onPasskeysUpdated(
        json.passkeys || passkeys,
        {
          requirePasskeyAfterPassword: Boolean(json.requirePasskeyAfterPassword),
          passkeyBypassesTotp: json.passkeyBypassesTotp !== false,
        },
        successMsg
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleConfirmDeletePasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!removePasskeyTarget) return;
    setPasskeyBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/security/passkeys", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: removePasskeyTarget,
          currentPassword: removePasskeyPassword,
        }),
      });
      const json = (await res.json()) as {
        passkeys?: PasskeyDevicePublic[];
        requirePasskeyAfterPassword?: boolean;
        passkeyBypassesTotp?: boolean;
        error?: string;
      };
      if (!res.ok || !json.passkeys) {
        setError(json.error || "Could not remove device.");
        return;
      }
      setRemovePasskeyTarget(null);
      setRemovePasskeyPassword("");
      onPasskeysUpdated(
        json.passkeys,
        {
          requirePasskeyAfterPassword: Boolean(json.requirePasskeyAfterPassword),
          passkeyBypassesTotp: json.passkeyBypassesTotp !== false,
        },
        "Biometric passkey removed"
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      ) : null}

      {/* 0. Anti-Spoof Hardware Face ID / Touch ID Passkeys */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <ScanFace className="h-5 w-5 text-[#1F2A8A]" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Hardware Face ID / Touch ID Biometric Login (Anti-Photo Protection)
              </h2>
              <p className="text-xs text-slate-500">
                Uses Apple TrueDepth 3D Face ID / Mac Touch ID / Android BiometricPrompt
                via WebAuthn cryptographic passkeys — cannot be bypassed with photos or videos.
              </p>
            </div>
          </div>

          <span
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
              passkeys.length > 0
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-slate-200 bg-slate-50 text-slate-600"
            }`}
          >
            {passkeys.length} Enrolled Device{passkeys.length === 1 ? "" : "s"}
          </span>
        </div>

        {!isSecureOrigin ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>HTTPS Required for Mobile Face ID:</strong> You opened this
              portal on plain HTTP (<code>{currentHost}</code>). Apple Safari
              and Chrome block Face ID / WebAuthn on LAN HTTP IPs. Open your{" "}
              <strong>Vercel HTTPS URL</strong> on your iPhone, sign in with
              Password, then click <strong>Register Face ID / Touch ID</strong>{" "}
              to bind your iPhone Face ID cleanly.
            </span>
          </div>
        ) : currentHost && !passkeys.some((pk) => pk.rpId === currentHost) ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 text-xs leading-relaxed text-indigo-950">
            <Globe className="mt-0.5 h-4 w-4 shrink-0 text-[#1F2A8A]" />
            <span>
              <strong>No passkey enrolled for this domain (<code>{currentHost}</code>):</strong>{" "}
              Passkeys are cryptographically bound per website domain (for
              example, <code>localhost</code> on Mac is separate from your{" "}
              <code>vercel.app</code> HTTPS domain). Enroll once on this browser
              above to enable 1-tap Face ID / Touch ID on{" "}
              <code>{currentHost}</code>.
            </span>
          </div>
        ) : null}

        <div className="grid gap-2.5 sm:grid-cols-3 sm:items-center">
          <input
            value={newDeviceName}
            onChange={(e) => setNewDeviceName(e.target.value)}
            placeholder="Device label (e.g. Sunny iPhone Face ID)"
            className="min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
          />
          <input
            type="password"
            value={enrollPassword}
            onChange={(e) => setEnrollPassword(e.target.value)}
            placeholder="Current Password (required)"
            className="min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
          />
          <button
            type="button"
            disabled={passkeyBusy}
            onClick={() => void handleRegisterPasskey()}
            className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#1F2A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#192272] disabled:opacity-60"
          >
            <ScanFace className="h-4 w-4" />
            <span>
              {enrollStage === "preparing"
                ? "1. Creating Challenge..."
                : enrollStage === "waiting_sensor"
                  ? "2. Scan Finger / Face ID..."
                  : enrollStage === "saving"
                    ? "3. Saving Key..."
                    : "Register Face ID / Touch ID"}
            </span>
          </button>
        </div>

        {enrollStage !== "idle" ? (
          <div
            className={`rounded-xl border p-3.5 text-xs ${
              enrollStage === "verified"
                ? "border-emerald-300 bg-emerald-50 text-emerald-950"
                : "border-indigo-200 bg-indigo-50/70 text-slate-800"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold">
                {enrollStage === "verified" ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span>Face ID / Touch ID Verified &amp; Enabled ✓</span>
                  </>
                ) : (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-[#1F2A8A]" />
                    <span>Enrolling Biometric Passkey...</span>
                  </>
                )}
              </div>
              {enrollStage === "verified" ? (
                <button
                  type="button"
                  onClick={() => setEnrollStage("idle")}
                  className="text-[11px] font-semibold text-emerald-800 underline"
                >
                  Dismiss
                </button>
              ) : null}
            </div>

            {enrollStage === "verified" ? (
              <p className="mt-1.5 text-[11px] leading-relaxed text-emerald-900">
                Device{" "}
                <strong>
                  {lastEnrolledDevice?.deviceName || newDeviceName}
                </strong>{" "}
                passed hardware verification and its public key is saved in Neon
                DB. You can now use{" "}
                <strong>Login with Face ID / Touch ID</strong>{" "}
                {user.passkeyBypassesTotp
                  ? "for 1-tap login."
                  : "(with Google Authenticator 2FA)."}
              </p>
            ) : (
              <div className="mt-2 space-y-1 text-[11px]">
                <p>
                  {enrollStage === "preparing"
                    ? "1. Creating single-use registration challenge..."
                    : "✓ 1. Challenge ready"}
                </p>
                <p>
                  {enrollStage === "waiting_sensor"
                    ? "2. Confirm Face ID / Touch ID in the system popup now..."
                    : enrollStage === "saving"
                      ? "✓ 2. Biometric sensor approved"
                      : "• 2. Waiting for sensor"}
                </p>
                <p>
                  {enrollStage === "saving"
                    ? "3. Verifying & saving encrypted public key to Neon DB..."
                    : "• 3. Saving public key"}
                </p>
              </div>
            )}
          </div>
        ) : null}

        {passkeys.length > 0 ? (
          <div className="space-y-2.5">
            {passkeys.map((pk) => (
              <div
                key={pk.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-slate-900">
                      {pk.deviceName}
                    </p>
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                      <CheckCircle2 className="h-3 w-3" />
                      Verified &amp; Active
                    </span>
                    <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                      <Globe className="h-2.5 w-2.5" />
                      {pk.rpId || "localhost"}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {pk.deviceType} • Added{" "}
                    {new Date(pk.createdAt).toLocaleDateString("en-IN")}
                    {pk.lastUsedAt
                      ? ` • Last verified ${new Date(pk.lastUsedAt).toLocaleDateString("en-IN")}`
                      : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRemovePasskeyTarget(pk.id);
                    setRemovePasskeyPassword("");
                  }}
                  className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Remove</span>
                </button>
              </div>
            ))}

            {removePasskeyTarget ? (
              <form
                onSubmit={handleConfirmDeletePasskey}
                className="flex flex-col gap-2 rounded-lg border border-rose-200 bg-rose-50/70 p-3 sm:flex-row sm:items-center text-xs"
              >
                <input
                  type="password"
                  required
                  value={removePasskeyPassword}
                  onChange={(e) => setRemovePasskeyPassword(e.target.value)}
                  placeholder="Enter current password to remove biometric device"
                  className="min-h-[38px] flex-1 rounded border border-rose-300 bg-white px-3 py-1.5"
                />
                <button
                  type="submit"
                  disabled={passkeyBusy}
                  className="min-h-[38px] rounded bg-rose-700 px-3 py-1.5 font-semibold text-white"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setRemovePasskeyTarget(null)}
                  className="min-h-[38px] rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700"
                >
                  Cancel
                </button>
              </form>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3.5 text-xs">
              <div>
                <p className="font-bold text-slate-900">
                  Strict Anti-Hack Lock: Require Face ID Even After Password
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  When ON, even if someone learns your username &amp; password, login
                  is blocked unless verified on your registered Face ID / Touch ID device.
                </p>
              </div>
              <button
                type="button"
                disabled={passkeyBusy}
                onClick={() => {
                  const nextVal = !user.requirePasskeyAfterPassword;
                  if (!nextVal) {
                    setPolicyConfirmPwd("");
                    setPendingPolicyAction({
                      patch: { requirePasskeyAfterPassword: false },
                      successMsg: "Strict Hardware MFA turned off",
                      label: "Confirm password to disable Strict Anti-Hack Lock",
                    });
                    return;
                  }
                  void handleUpdatePasskeyPolicy(
                    { requirePasskeyAfterPassword: true },
                    "✓ Strict Mode Active: Password login also requires Face ID"
                  );
                }}
                className={`min-h-[38px] shrink-0 rounded-lg px-3.5 py-1.5 font-semibold transition ${
                  user.requirePasskeyAfterPassword
                    ? "bg-emerald-700 text-white"
                    : "border border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
                }`}
              >
                {user.requirePasskeyAfterPassword
                  ? "Strict Lock ON ✓"
                  : "Enable Strict Lock"}
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <div>
            <p className="font-bold text-slate-900">
              1-Tap Face ID Mode (Skip 2FA Code on Face ID Login)
            </p>
            <p className="mt-0.5 text-[11px] text-slate-600">
              {user.passkeyBypassesTotp
                ? "ON: Hardware Face ID / Touch ID already counts as 2-factor verification (direct 1-tap login). Password logins still enforce Google Authenticator 2FA."
                : "OFF (Maximum Lock): Even after Face ID / Touch ID succeeds, your 6-digit Google Authenticator 2FA code is still required."}
            </p>
          </div>
          <button
            type="button"
            disabled={passkeyBusy}
            onClick={() => {
              const nextVal = !user.passkeyBypassesTotp;
              if (nextVal) {
                setPolicyConfirmPwd("");
                setPendingPolicyAction({
                  patch: { passkeyBypassesTotp: true },
                  successMsg:
                    "✓ 1-Tap Face ID ON: Face ID logs in directly without asking 2FA",
                  label: "Confirm password to allow 1-Tap Face ID bypass of 2FA",
                });
                return;
              }
              void handleUpdatePasskeyPolicy(
                { passkeyBypassesTotp: false },
                "✓ Maximum Security: Both Face ID + Google Authenticator 2FA required"
              );
            }}
            className={`min-h-[38px] shrink-0 rounded-lg px-3.5 py-1.5 font-semibold transition ${
              user.passkeyBypassesTotp
                ? "bg-[#1F2A8A] text-white hover:bg-[#192272]"
                : "border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
            }`}
          >
            {user.passkeyBypassesTotp
              ? "1-Tap Face ID ON ✓"
              : "Face ID + 2FA Required"}
          </button>
        </div>

        {pendingPolicyAction ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleUpdatePasskeyPolicy(
                {
                  ...pendingPolicyAction.patch,
                  currentPassword: policyConfirmPwd,
                },
                pendingPolicyAction.successMsg
              );
            }}
            className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 sm:flex-row sm:items-center text-xs"
          >
            <input
              type="password"
              required
              value={policyConfirmPwd}
              onChange={(e) => setPolicyConfirmPwd(e.target.value)}
              placeholder={pendingPolicyAction.label}
              className="min-h-[38px] flex-1 rounded border border-amber-300 bg-white px-3 py-1.5"
            />
            <button
              type="submit"
              disabled={passkeyBusy}
              className="min-h-[38px] rounded bg-amber-900 px-3.5 py-1.5 font-semibold text-white"
            >
              Confirm Change
            </button>
            <button
              type="button"
              onClick={() => setPendingPolicyAction(null)}
              className="min-h-[38px] rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700"
            >
              Cancel
            </button>
          </form>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50/50 p-3 text-xs">
          <div>
            <p className="font-semibold text-slate-900">
              Active Session Control (Version #{user.sessionVersion})
            </p>
            <p className="text-[11px] text-slate-600">
              If a session cookie is ever exposed on another device, revoke all logged-in sessions immediately.
            </p>
          </div>
          <button
            type="button"
            disabled={revokingSessions}
            onClick={() => {
              setRevokingSessions(true);
              void onLogoutAllDevices().finally(() => setRevokingSessions(false));
            }}
            className="min-h-[36px] shrink-0 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
          >
            {revokingSessions ? "Revoking..." : "Logout All Devices"}
          </button>
        </div>

        <p className="text-[11px] leading-relaxed text-slate-500">
          <strong>Why this prevents photo &amp; scammer spoofing:</strong> Plain webcam
          face-matching can be tricked with a photo or video. WebAuthn hardware passkeys
          rely on Apple&apos;s TrueDepth 3D infrared Face ID / Secure Enclave and Android
          BiometricPrompt with cryptographic challenge-response + anti-clone signature
          counters stored in Neon DB. Note: works on <code>http://localhost</code> and
          deployed <code>https://</code> domains (browsers disable WebAuthn over plain
          LAN IP <code>http://192.168.x.x</code>).
        </p>
      </section>

      {/* 1. Google Authenticator 2FA Protection */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            {user.totpEnabled ? (
              <ShieldCheck className="h-5 w-5 text-emerald-700" />
            ) : (
              <ShieldAlert className="h-5 w-5 text-amber-600" />
            )}
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Google Authenticator 2FA Protection
              </h2>
              <p className="text-xs text-slate-500">
                Blocks all unauthorized logins—requires a 6-digit phone Authenticator
                code after password entry.
              </p>
            </div>
          </div>

          <span
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
              user.totpEnabled
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-amber-200 bg-amber-50 text-amber-800"
            }`}
          >
            {user.totpEnabled ? "2FA Enabled ✓" : "Not Enabled Yet"}
          </span>
        </div>

        {!user.totpEnabled ? (
          setupQrUri ? (
            <div className="grid gap-6 md:grid-cols-12 md:items-center">
              <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-4 md:col-span-5">
                <div className="rounded-lg bg-white p-3 shadow-xs">
                  <QRCodeSVG value={setupQrUri} size={170} level="M" />
                </div>
                <p className="mt-2.5 text-center text-[11px] font-medium text-slate-600">
                  Scan QR in <strong>Google Authenticator</strong> on iOS / Android
                </p>
                {setupSecret ? (
                  <p className="mt-1 select-all rounded bg-white px-2 py-1 font-mono text-[11px] font-bold text-slate-800">
                    Key: {setupSecret}
                  </p>
                ) : null}
              </div>

              <form
                onSubmit={handleConfirm2faEnable}
                className="space-y-3 md:col-span-7"
              >
                <p className="text-xs text-slate-700">
                  Enter the 6-digit rotating code shown inside Google Authenticator to
                  lock your account:
                </p>
                <input
                  required
                  value={totpVerifyCode}
                  onChange={(e) => setTotpVerifyCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  className="min-h-[46px] w-full rounded-lg border border-slate-300 px-3 py-2 text-center font-mono text-lg font-bold tracking-widest"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={busy2fa}
                    className="min-h-[42px] rounded-lg bg-[#1F2A8A] px-5 py-2 text-xs font-semibold text-white hover:bg-[#192272]"
                  >
                    {busy2fa ? "Activating..." : "Confirm & Activate 2FA"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSetupQrUri(null)}
                    className="min-h-[42px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/50 p-4 text-xs">
              <p className="text-amber-950">
                Protect your invoices &amp; Payoneer records: link Google
                Authenticator in 10 seconds (zero SMS fees).
              </p>
              <button
                type="button"
                disabled={busy2fa}
                onClick={() => void handleBegin2faSetup()}
                className="min-h-[40px] rounded-lg bg-[#1F2A8A] px-4 py-2 font-semibold text-white hover:bg-[#192272]"
              >
                Setup Google Authenticator (2FA)
              </button>
            </div>
          )
        ) : (
          <div className="space-y-4">
            {backupCodes && backupCodes.length > 0 ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-xs">
                <p className="font-bold text-emerald-950">
                  Save Your 8 One-Time Recovery Backup Codes (Use on Mobile Without Authenticator App):
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {backupCodes.map((c) => (
                    <code
                      key={c}
                      className="rounded border border-emerald-200 bg-white px-2.5 py-1.5 text-center font-mono font-bold text-slate-900"
                    >
                      {c}
                    </code>
                  ))}
                </div>
              </div>
            ) : null}

            <form
              onSubmit={handleRegenerateBackupCodes}
              className="flex flex-col gap-3 rounded-lg border border-indigo-200 bg-indigo-50/50 p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="font-bold text-slate-900">
                  Need to sign in on iPhone without the Authenticator app?
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Generate 8 single-use backup codes below (replaces older
                  unused backup codes) and enter any code on the mobile 2FA
                  screen.
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="password"
                  required
                  value={regenPwd}
                  onChange={(e) => setRegenPwd(e.target.value)}
                  placeholder="Current Password"
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 sm:w-44"
                />
                <button
                  type="submit"
                  disabled={busy2fa}
                  className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#1F2A8A] px-3.5 py-1.5 font-semibold text-white hover:bg-[#192272] disabled:opacity-60"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Generate 8 Backup Codes</span>
                </button>
              </div>
            </form>

            <form
              onSubmit={handleDisable2fa}
              className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  type="password"
                  required
                  value={disablePwd}
                  onChange={(e) => setDisablePwd(e.target.value)}
                  placeholder="Current Password"
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                />
                <input
                  required={!lostAuthenticator}
                  disabled={lostAuthenticator}
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  placeholder={
                    lostAuthenticator
                      ? "Skipped (Lost-App Password Reset)"
                      : "6-digit Code or 8-char Backup Code"
                  }
                  className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono disabled:bg-slate-100 disabled:text-slate-400"
                />
                <button
                  type="submit"
                  disabled={busy2fa}
                  className="min-h-[40px] rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                >
                  {lostAuthenticator ? "Reset & Disable 2FA" : "Disable 2FA"}
                </button>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-[11px] font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={lostAuthenticator}
                  onChange={(e) => setLostAuthenticator(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#1F2A8A]"
                />
                <span>
                  Lost Authenticator app / don&apos;t have the app? Disable 2FA
                  using Current Password only (logs out other sessions so you
                  can sign in on iPhone or re-setup 2FA cleanly)
                </span>
              </label>
            </form>
          </div>
        )}
      </section>

      {/* 2. Issuer Profile & Password */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Building className="h-5 w-5 text-[#1F2A8A]" />
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Invoice Header Identity &amp; Admin Password ({activeWorkspace.displayName})
            </h2>
            <p className="text-xs text-slate-500">
              Printed on every exported PDF for this workspace.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveProfile} className="mt-4 space-y-4 text-xs">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="font-semibold text-slate-700">Payee Name *</label>
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">
                Contact / WhatsApp *
              </label>
              <input
                required
                value={contactWhatsapp}
                onChange={(e) => setContactWhatsapp(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Address Line</label>
              <input
                value={addressLine}
                onChange={(e) => setAddressLine(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Pin Code</label>
              <input
                value={pinCode}
                onChange={(e) => setPinCode(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="font-semibold text-slate-700">
                City, State, Country
              </label>
              <input
                value={cityStateCountry}
                onChange={(e) => setCityStateCountry(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">
                Default Currency
              </label>
              <SelectDropdown
                ariaLabel="Issuer Default Currency"
                value={defaultCurrency}
                onChange={(val) => setDefaultCurrency(val as CurrencyCode)}
                className="mt-1 w-full"
                buttonClassName="min-h-[42px] border-slate-300 text-sm"
                options={(Object.keys(CURRENCY_META) as CurrencyCode[]).map(
                  (c) => ({
                    value: c,
                    label: CURRENCY_META[c].code,
                  })
                )}
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">
                Default Hourly Rate
              </label>
              <input
                type="number"
                step="0.5"
                min={0}
                value={defaultHourlyRate}
                onChange={(e) =>
                  setDefaultHourlyRate(Number(e.target.value) || 0)
                }
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm font-bold"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">
                Payoneer Email Reference
              </label>
              <input
                type="email"
                value={payoneerEmail}
                onChange={(e) => setPayoneerEmail(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="flex items-center gap-1 font-semibold text-slate-700">
                <KeyRound className="h-3.5 w-3.5" />
                <span>Update Login Password (Optional, min 10 chars — requires current password)</span>
              </label>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentPasswordForProfile}
                  onChange={(e) => setCurrentPasswordForProfile(e.target.value)}
                  placeholder="Current password (if changing)"
                  className="min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 10 chars)"
                  className="min-h-[42px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#1F2A8A] px-5 py-2 font-semibold text-white hover:bg-[#192272]"
          >
            <Save className="h-4 w-4" />
            <span>{savingProfile ? "Saving..." : "Save Profile & Password"}</span>
          </button>
        </form>
      </section>

      {/* 4. Multi-Tenant Workspaces & 1-Click White-Label Demo Setup (Super Admin Only) */}
      {user.isSuperAdmin ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-[#1F2A8A]" />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  1-Click Demo Setup &amp; Separate Company Workspaces
                </h2>
                <p className="text-xs text-slate-500">
                  Keep your primary billing private while spinning up isolated demos or
                  standalone client systems for resale.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={creatingWs}
              onClick={() => void handleQuickDemoWorkspace("Apex Digital Agency (Demo)")}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-black"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              <span>1-Click Launch Demo Workspace</span>
            </button>
          </div>

          {/* Existing Workspaces Switcher */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {workspaces.map((ws) => {
              const isCurrent = ws.id === activeWorkspace.id;
              return (
                <div
                  key={ws.id}
                  className={`flex items-center justify-between gap-2 rounded-lg border p-3 text-xs ${
                    isCurrent
                      ? "border-[#1F2A8A] bg-indigo-50/60"
                      : "border-slate-200 bg-slate-50"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate font-bold text-slate-900">
                      {ws.displayName}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {ws.isDemo ? "Demo Workspace" : "Client / Primary"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isCurrent ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[#1F2A8A] px-2 py-1 text-[10px] font-semibold text-white">
                        <CheckCircle2 className="h-3 w-3" />
                        Active
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSwitchWorkspace(ws.id)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                      >
                        Switch
                      </button>
                    )}
                    {ws.id !== "ws-sunny" ? (
                      <button
                        type="button"
                        onClick={() => void handleDeleteWorkspace(ws.id)}
                        aria-label="Delete workspace"
                        className="rounded p-1 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Custom Company / Resale Setup Form */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
            <p className="font-bold text-slate-800">
              Provision Custom Company System (Separate Neon Scope + Optional Login)
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                value={demoCompanyName}
                onChange={(e) => setDemoCompanyName(e.target.value)}
                placeholder="Company / Freelancer Name *"
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5"
              />
              <input
                value={demoCity}
                onChange={(e) => setDemoCity(e.target.value)}
                placeholder="City, Country"
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5"
              />
              <input
                value={demoPhone}
                onChange={(e) => setDemoPhone(e.target.value)}
                placeholder="Phone / WhatsApp"
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5"
              />
              <SelectDropdown
                ariaLabel="Demo Workspace Currency"
                value={demoCurrency}
                onChange={(val) => setDemoCurrency(val as CurrencyCode)}
                buttonClassName="border-slate-300"
                options={[
                  { value: "USD", label: "Default: USD" },
                  { value: "CAD", label: "Default: CAD" },
                  { value: "INR", label: "Default: INR" },
                ]}
              />
              <input
                type="number"
                min={1}
                value={demoRate}
                onChange={(e) => setDemoRate(Number(e.target.value) || 35)}
                placeholder="Default Rate/hr"
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono"
              />
              <label className="flex items-center gap-2 px-1 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={demoSeedSamples}
                  onChange={(e) => setDemoSeedSamples(e.target.checked)}
                />
                <span>Include sample USD/CAD bills</span>
              </label>
              <input
                value={tenantUsername}
                onChange={(e) => setTenantUsername(e.target.value)}
                placeholder="Optional Client Username (for resale)"
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5"
              />
              <input
                type="password"
                value={tenantPassword}
                onChange={(e) => setTenantPassword(e.target.value)}
                placeholder="Client Password (min 10 chars)"
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5"
              />
              <button
                type="button"
                disabled={creatingWs}
                onClick={() => void handleQuickDemoWorkspace()}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#1F2A8A] px-4 py-2 font-semibold text-white hover:bg-[#192272]"
              >
                <PlusCircle className="h-4 w-4" />
                <span>Create Isolated Company Portal</span>
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
