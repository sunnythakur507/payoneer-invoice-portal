import crypto from "node:crypto";
import { neon, NeonQueryFunction } from "@neondatabase/serverless";
import { getAdminSession, hashPassword } from "@/lib/auth";
import { getLiveFxRates } from "@/lib/fxRates";
import {
  AdminUserPublic,
  BootstrapPayload,
  ClientCompany,
  CurrencyCode,
  InvoiceLineItem,
  InvoiceRecord,
  IssuerProfile,
  OcrMatchReport,
  PasskeyDevicePublic,
  PaymentStatus,
  VerificationMethod,
  WorkspaceSummary,
} from "@/types/invoice";

export class MissingNeonConfigError extends Error {
  constructor() {
    super(
      "Neon DATABASE_URL is not configured. Add DATABASE_URL in .env.local and restart."
    );
    this.name = "MissingNeonConfigError";
  }
}

export function hasDatabaseUrl(): boolean {
  return Boolean(
    process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 10
  );
}

const SCHEMA_META_KEY = "schema_v7_rpid_ready";

const neonGlobal = globalThis as unknown as {
  __payoneerNeonSql?: NeonQueryFunction<false, false>;
  __payoneerNeonUrl?: string;
  __payoneerSchemaReadyPromise?: Promise<void> | null;
};

export function getNeonSql(): NeonQueryFunction<false, false> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new MissingNeonConfigError();
  }
  if (!neonGlobal.__payoneerNeonSql || neonGlobal.__payoneerNeonUrl !== url) {
    neonGlobal.__payoneerNeonSql = neon(url);
    neonGlobal.__payoneerNeonUrl = url;
    neonGlobal.__payoneerSchemaReadyPromise = null;
  }
  return neonGlobal.__payoneerNeonSql;
}

export async function ensureNeonSchema(): Promise<void> {
  if (!hasDatabaseUrl()) {
    throw new MissingNeonConfigError();
  }
  if (neonGlobal.__payoneerSchemaReadyPromise) {
    return neonGlobal.__payoneerSchemaReadyPromise;
  }

  neonGlobal.__payoneerSchemaReadyPromise = (async () => {
    const sql = getNeonSql();

    // Fast path: 1-query check across cold workers when schema v5 is already present
    try {
      const fastCheck = await sql`
        SELECT value FROM portal_meta WHERE key = ${SCHEMA_META_KEY} LIMIT 1;
      `;
      if (fastCheck.length > 0 && fastCheck[0]?.value === "done") {
        return;
      }
    } catch {
      // portal_meta does not exist yet — run full initialization below
    }

    await sql`
      CREATE TABLE IF NOT EXISTS portal_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        is_demo BOOLEAN NOT NULL DEFAULT FALSE,
        webhook_secret TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS admin_users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_super_admin BOOLEAN NOT NULL DEFAULT TRUE,
        workspace_id TEXT NOT NULL DEFAULT 'ws-sunny',
        totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        totp_secret TEXT,
        backup_codes_hash_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        require_passkey_after_password BOOLEAN NOT NULL DEFAULT FALSE,
        passkey_bypasses_totp BOOLEAN NOT NULL DEFAULT TRUE,
        session_version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;

    // Safe non-destructive schema upgrades on existing tables
    await sql`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT TRUE;`;
    await sql`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws-sunny';`;
    await sql`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE;`;
    await sql`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS totp_secret TEXT;`;
    await sql`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS backup_codes_hash_json JSONB NOT NULL DEFAULT '[]'::jsonb;`;
    await sql`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS require_passkey_after_password BOOLEAN NOT NULL DEFAULT FALSE;`;
    await sql`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS passkey_bypasses_totp BOOLEAN NOT NULL DEFAULT TRUE;`;
    await sql`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1;`;

    await sql`
      CREATE TABLE IF NOT EXISTS login_rate_limits (
        key TEXT PRIMARY KEY,
        attempts INTEGER NOT NULL DEFAULT 0,
        reset_at TIMESTAMPTZ NOT NULL
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS webhook_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        payoneer_ref TEXT NOT NULL DEFAULT '',
        invoice_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS admin_passkeys (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        rp_id TEXT NOT NULL DEFAULT 'localhost',
        device_name TEXT NOT NULL,
        public_key_b64 TEXT NOT NULL,
        counter INTEGER NOT NULL DEFAULT 0,
        transports_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        device_type TEXT NOT NULL DEFAULT 'multiDevice',
        backed_up BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_used_at TIMESTAMPTZ
      );
    `;
    await sql`ALTER TABLE admin_passkeys ADD COLUMN IF NOT EXISTS rp_id TEXT NOT NULL DEFAULT 'localhost';`;

    await sql`
      CREATE TABLE IF NOT EXISTS webauthn_challenges (
        id TEXT PRIMARY KEY,
        challenge TEXT NOT NULL,
        kind TEXT NOT NULL,
        user_id TEXT,
        expires_at TIMESTAMPTZ NOT NULL
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS issuer_profile (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'ws-sunny',
        full_name TEXT NOT NULL,
        address_line TEXT NOT NULL,
        pin_code TEXT NOT NULL,
        city_state_country TEXT NOT NULL,
        contact_whatsapp TEXT NOT NULL,
        default_currency TEXT NOT NULL DEFAULT 'CAD',
        default_hourly_rate NUMERIC(10, 2) NOT NULL DEFAULT 30.00,
        payoneer_email TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;
    await sql`ALTER TABLE issuer_profile ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws-sunny';`;

    await sql`
      CREATE TABLE IF NOT EXISTS companies (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'ws-sunny',
        name TEXT NOT NULL,
        country TEXT NOT NULL DEFAULT 'Canada',
        default_currency TEXT NOT NULL DEFAULT 'CAD',
        default_rate NUMERIC(10, 2) NOT NULL DEFAULT 30.00,
        contact_name TEXT NOT NULL DEFAULT '',
        contact_email TEXT NOT NULL DEFAULT '',
        billing_address TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'ws-sunny',
        company_id TEXT,
        invoice_number INTEGER NOT NULL,
        submitted_date TEXT NOT NULL,
        client_company TEXT NOT NULL,
        client_country TEXT NOT NULL,
        payable_to TEXT NOT NULL,
        project_name TEXT NOT NULL,
        project_url TEXT NOT NULL DEFAULT '',
        currency TEXT NOT NULL DEFAULT 'CAD',
        items_json JSONB NOT NULL,
        total_hours NUMERIC(10, 2) NOT NULL,
        total_amount NUMERIC(12, 2) NOT NULL,
        payment_status TEXT NOT NULL DEFAULT 'pending',
        payment_method TEXT NOT NULL DEFAULT 'Payoneer',
        payoneer_ref TEXT NOT NULL DEFAULT '',
        payment_received_date TEXT,
        received_inr_amount NUMERIC(12, 2),
        verification_method TEXT NOT NULL DEFAULT 'unverified',
        verified_at TIMESTAMPTZ,
        verified_by TEXT,
        proof_id TEXT,
        ocr_extracted_text TEXT NOT NULL DEFAULT '',
        ocr_match_json JSONB,
        notes TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;
    await sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws-sunny';`;
    await sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS company_id TEXT;`;
    await sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS verification_method TEXT NOT NULL DEFAULT 'unverified';`;
    await sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;`;
    await sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS verified_by TEXT;`;
    await sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS proof_id TEXT;`;
    await sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS ocr_extracted_text TEXT NOT NULL DEFAULT '';`;
    await sql`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS ocr_match_json JSONB;`;

    await sql`
      CREATE TABLE IF NOT EXISTS invoice_proofs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        image_data_url TEXT NOT NULL,
        extracted_text TEXT NOT NULL DEFAULT '',
        extracted_payoneer_id TEXT NOT NULL DEFAULT '',
        match_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        uploaded_by TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `;

    // Seed primary workspace ws-sunny
    const wsCheck = await sql`SELECT COUNT(*)::int AS cnt FROM workspaces WHERE id = 'ws-sunny';`;
    if ((wsCheck[0]?.cnt ?? 0) === 0) {
      const secret = crypto.randomBytes(24).toString("hex");
      await sql`
        INSERT INTO workspaces (id, slug, display_name, is_demo, webhook_secret)
        VALUES ('ws-sunny', 'sunny-thakur', 'Sunny Thakur (Primary)', FALSE, ${secret})
        ON CONFLICT (id) DO NOTHING;
      `;
    }

    // Seed default admin if empty
    const adminSeedCheck = await sql`SELECT COUNT(*)::int AS cnt FROM admin_users;`;
    if ((adminSeedCheck[0]?.cnt ?? 0) === 0) {
      const creds = hashPassword("123456");
      await sql`
        INSERT INTO admin_users (id, username, full_name, password_salt, password_hash, is_super_admin, workspace_id)
        VALUES ('usr-sunny-admin', 'admin', 'Sunny Thakur', ${creds.salt}, ${creds.hash}, TRUE, 'ws-sunny')
        ON CONFLICT (username) DO NOTHING;
      `;
    }

    // Ensure primary issuer_profile exists for ws-sunny
    const profileCheck = await sql`SELECT COUNT(*)::int AS cnt FROM issuer_profile WHERE workspace_id = 'ws-sunny';`;
    if ((profileCheck[0]?.cnt ?? 0) === 0) {
      await sql`
        INSERT INTO issuer_profile (
          id, workspace_id, full_name, address_line, pin_code, city_state_country,
          contact_whatsapp, default_currency, default_hourly_rate, payoneer_email
        )
        VALUES (
          'ws-sunny',
          'ws-sunny',
          'Sunny Thakur',
          'Village Kaithunda PO Mehla',
          '176311',
          'Chamba, Himachal Pradesh India',
          '+ 917307275732',
          'CAD',
          30.00,
          ''
        )
        ON CONFLICT (id) DO NOTHING;
      `;
    }

    // Seed Sorted Media company + Sample Invoice #2 once
    const metaCheck = await sql`SELECT value FROM portal_meta WHERE key = 'initial_seed_v2';`;
    if (metaCheck.length === 0) {
      const compCount = await sql`SELECT COUNT(*)::int AS cnt FROM companies WHERE workspace_id = 'ws-sunny';`;
      if ((compCount[0]?.cnt ?? 0) === 0) {
        await sql`
          INSERT INTO companies (
            id, workspace_id, name, country, default_currency, default_rate, contact_name, contact_email
          )
          VALUES (
            'comp-sorted-media',
            'ws-sunny',
            'Sorted Media',
            'Canada',
            'CAD',
            30.00,
            '',
            ''
          )
          ON CONFLICT (id) DO NOTHING;
        `;
      }

      const invCount = await sql`SELECT COUNT(*)::int AS cnt FROM invoices WHERE workspace_id = 'ws-sunny';`;
      if ((invCount[0]?.cnt ?? 0) === 0) {
        const sampleItems: InvoiceLineItem[] = [
          {
            id: "item-cnpea-1",
            projectTitle: "CNPEA Project",
            description: "Pages design and development",
            hoursQty: 35,
            rate: 30,
          },
        ];
        await sql`
          INSERT INTO invoices (
            id, workspace_id, company_id, invoice_number, submitted_date,
            client_company, client_country, payable_to, project_name, project_url,
            currency, items_json, total_hours, total_amount, payment_status,
            payment_method, payoneer_ref, notes
          )
          VALUES (
            'inv-sample-2',
            'ws-sunny',
            'comp-sorted-media',
            2,
            '2026/02/02',
            'Sorted Media',
            'Canada',
            'Sunny Thakur',
            'CNPEA Project',
            'https://cnpea.wpengine.com/',
            'CAD',
            ${JSON.stringify(sampleItems)}::jsonb,
            35.00,
            1050.00,
            'pending',
            'Payoneer',
            '',
            'Sample invoice imported from template.'
          )
          ON CONFLICT (id) DO NOTHING;
        `;
      } else {
        await sql`
          UPDATE invoices
          SET company_id = COALESCE(company_id, 'comp-sorted-media')
          WHERE workspace_id = 'ws-sunny' AND LOWER(client_company) = 'sorted media';
        `;
      }

      await sql`
        INSERT INTO portal_meta (key, value)
        VALUES ('initial_seed_v2', 'done')
        ON CONFLICT (key) DO NOTHING;
      `;
    }

    await sql`
      INSERT INTO portal_meta (key, value)
      VALUES (${SCHEMA_META_KEY}, 'done')
      ON CONFLICT (key) DO UPDATE SET value = 'done';
    `;
  })().catch((err) => {
    neonGlobal.__payoneerSchemaReadyPromise = null;
    throw err;
  });

  return neonGlobal.__payoneerSchemaReadyPromise;
}

export interface DbAdminRow {
  id: string;
  username: string;
  full_name: string;
  password_salt: string;
  password_hash: string;
  is_super_admin: boolean;
  workspace_id: string;
  totp_enabled: boolean;
  totp_secret: string | null;
  backup_codes_hash_json: string[];
  require_passkey_after_password: boolean;
  passkey_bypasses_totp: boolean;
  session_version: number;
  created_at: string;
}

const MAX_FAILED_ATTEMPTS = 6;
const RATE_WINDOW_MS = 10 * 60 * 1000;

export async function checkDbLoginRateLimit(key: string): Promise<{
  allowed: boolean;
  retryAfterSeconds?: number;
}> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT attempts, reset_at FROM login_rate_limits WHERE key = ${key} LIMIT 1;
  `;
  if (rows.length === 0) return { allowed: true };
  const r = rows[0] as { attempts: number; reset_at: string };
  const resetMs = new Date(r.reset_at).getTime();
  if (resetMs <= Date.now()) {
    return { allowed: true };
  }
  if (Number(r.attempts) >= MAX_FAILED_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((resetMs - Date.now()) / 1000)),
    };
  }
  return { allowed: true };
}

export async function recordDbFailedLogin(key: string): Promise<void> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const nextReset = new Date(Date.now() + RATE_WINDOW_MS).toISOString();
  await sql`
    INSERT INTO login_rate_limits (key, attempts, reset_at)
    VALUES (${key}, 1, ${nextReset})
    ON CONFLICT (key) DO UPDATE SET
      attempts = CASE
        WHEN login_rate_limits.reset_at <= NOW() THEN 1
        ELSE login_rate_limits.attempts + 1
      END,
      reset_at = CASE
        WHEN login_rate_limits.reset_at <= NOW() THEN ${nextReset}::timestamptz
        ELSE login_rate_limits.reset_at
      END;
  `;
}

export async function clearDbLoginRateLimit(key: string): Promise<void> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  await sql`DELETE FROM login_rate_limits WHERE key = ${key};`;
}

export async function findAdminByUsername(
  username: string
): Promise<DbAdminRow | null> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT id, username, full_name, password_salt, password_hash,
           is_super_admin, workspace_id, totp_enabled, totp_secret,
           backup_codes_hash_json, require_passkey_after_password,
           passkey_bypasses_totp, session_version, created_at
    FROM admin_users
    WHERE LOWER(username) = LOWER(${username})
    LIMIT 1;
  `;
  if (rows.length === 0) return null;
  return rows[0] as DbAdminRow;
}

export async function findAdminById(id: string): Promise<DbAdminRow | null> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT id, username, full_name, password_salt, password_hash,
           is_super_admin, workspace_id, totp_enabled, totp_secret,
           backup_codes_hash_json, require_passkey_after_password,
           passkey_bypasses_totp, session_version, created_at
    FROM admin_users
    WHERE id = ${id}
    LIMIT 1;
  `;
  if (rows.length === 0) return null;
  return rows[0] as DbAdminRow;
}

export async function requireAuthenticatedContext(): Promise<{
  user: AdminUserPublic;
  activeWorkspaceId: string;
} | null> {
  if (!hasDatabaseUrl()) return null;
  const session = await getAdminSession();
  if (!session) return null;

  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT id, username, full_name, is_super_admin, workspace_id,
           totp_enabled, require_passkey_after_password,
           passkey_bypasses_totp, session_version, created_at
    FROM admin_users
    WHERE id = ${session.userId} AND username = ${session.username}
    LIMIT 1;
  `;
  if (rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  const currentSv = Number(r.session_version) || 1;
  if (currentSv !== (session.sv ?? 1)) {
    return null;
  }

  const user = mapAdminUserPublic(r);

  let activeWorkspaceId = user.workspaceId;
  if (user.isSuperAdmin && session.activeWorkspaceId) {
    const wsExists = await sql`
      SELECT id FROM workspaces WHERE id = ${session.activeWorkspaceId} LIMIT 1;
    `;
    if (wsExists.length > 0) {
      activeWorkspaceId = session.activeWorkspaceId;
    }
  }

  return { user, activeWorkspaceId };
}

export interface DbPasskeyRow {
  id: string;
  user_id: string;
  rp_id: string;
  device_name: string;
  public_key_b64: string;
  counter: number;
  transports_json: string[];
  device_type: string;
  backed_up: boolean;
  created_at: string;
  last_used_at: string | null;
}

export function mapAdminUserPublic(r: Record<string, unknown>): AdminUserPublic {
  return {
    id: String(r.id),
    username: String(r.username),
    fullName: String(r.full_name),
    isSuperAdmin: Boolean(r.is_super_admin),
    workspaceId: String(r.workspace_id || "ws-sunny"),
    totpEnabled: Boolean(r.totp_enabled),
    requirePasskeyAfterPassword: Boolean(r.require_passkey_after_password),
    passkeyBypassesTotp: r.passkey_bypasses_totp !== false,
    sessionVersion: Number(r.session_version) || 1,
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

function mapPasskeyPublic(r: Record<string, unknown>): PasskeyDevicePublic {
  return {
    id: String(r.id),
    deviceName: String(r.device_name),
    rpId: String(r.rp_id || "localhost"),
    deviceType: String(r.device_type || "multiDevice"),
    backedUp: Boolean(r.backed_up),
    createdAt: new Date(String(r.created_at)).toISOString(),
    lastUsedAt: r.last_used_at
      ? new Date(String(r.last_used_at)).toISOString()
      : null,
  };
}

function mapWorkspaceRow(r: Record<string, unknown>): WorkspaceSummary {
  return {
    id: String(r.id),
    slug: String(r.slug),
    displayName: String(r.display_name),
    isDemo: Boolean(r.is_demo),
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

function mapIssuerProfileRow(
  r: Record<string, unknown>,
  fallbackWorkspaceId: string
): IssuerProfile {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id || fallbackWorkspaceId),
    fullName: String(r.full_name),
    addressLine: String(r.address_line),
    pinCode: String(r.pin_code),
    cityStateCountry: String(r.city_state_country),
    contactWhatsapp: String(r.contact_whatsapp),
    defaultCurrency: (String(r.default_currency) || "CAD") as CurrencyCode,
    defaultHourlyRate: Number(r.default_hourly_rate) || 30,
    payoneerEmail: String(r.payoneer_email || ""),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

function mapCompanyRow(r: Record<string, unknown>): ClientCompany {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    name: String(r.name),
    country: String(r.country || "Canada"),
    defaultCurrency: (String(r.default_currency) || "CAD") as CurrencyCode,
    defaultRate: Number(r.default_rate) || 30,
    contactName: String(r.contact_name || ""),
    contactEmail: String(r.contact_email || ""),
    billingAddress: String(r.billing_address || ""),
    notes: String(r.notes || ""),
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

export async function listUserPasskeys(
  userId: string
): Promise<PasskeyDevicePublic[]> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT id, device_name, rp_id, device_type, backed_up, created_at, last_used_at
    FROM admin_passkeys
    WHERE user_id = ${userId}
    ORDER BY created_at DESC;
  `;
  return rows.map((row) => mapPasskeyPublic(row as Record<string, unknown>));
}

export async function listUserPasskeySecrets(
  userId: string,
  rpId?: string
): Promise<DbPasskeyRow[]> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = rpId
    ? await sql`SELECT * FROM admin_passkeys WHERE user_id = ${userId} AND rp_id = ${rpId};`
    : await sql`SELECT * FROM admin_passkeys WHERE user_id = ${userId};`;
  return rows as DbPasskeyRow[];
}

export async function findPasskeyById(
  credentialId: string
): Promise<DbPasskeyRow | null> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT * FROM admin_passkeys WHERE id = ${credentialId} LIMIT 1;
  `;
  if (rows.length === 0) return null;
  return rows[0] as DbPasskeyRow;
}

export async function listWorkspacesForUser(
  user: AdminUserPublic
): Promise<WorkspaceSummary[]> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = user.isSuperAdmin
    ? await sql`SELECT * FROM workspaces ORDER BY is_demo ASC, created_at ASC;`
    : await sql`SELECT * FROM workspaces WHERE id = ${user.workspaceId} LIMIT 1;`;

  return rows.map((row) => mapWorkspaceRow(row as Record<string, unknown>));
}

export async function getIssuerProfile(
  workspaceId: string
): Promise<IssuerProfile> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT * FROM issuer_profile
    ORDER BY (workspace_id = ${workspaceId}) DESC
    LIMIT 1;
  `;
  if (rows.length === 0) {
    throw new Error("Issuer profile not found.");
  }
  return mapIssuerProfileRow(rows[0] as Record<string, unknown>, workspaceId);
}

export async function listCompanies(
  workspaceId: string
): Promise<ClientCompany[]> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT * FROM companies
    WHERE workspace_id = ${workspaceId}
    ORDER BY name ASC;
  `;
  return rows.map((row) => mapCompanyRow(row as Record<string, unknown>));
}

/**
 * Loads the complete dashboard bootstrap payload in a single Neon HTTP transaction
 * once the user record has already been verified (e.g., right after Face ID / login).
 */
export async function loadBootstrapForUser(
  user: AdminUserPublic,
  requestedWorkspaceId?: string
): Promise<BootstrapPayload> {
  await ensureNeonSchema();
  const sql = getNeonSql();

  const workspaceId = requestedWorkspaceId || user.workspaceId;
  const [[wsRows, pkRows, profRows, compRows, invRows], fxRates] =
    await Promise.all([
      sql.transaction([
        user.isSuperAdmin
          ? sql`SELECT * FROM workspaces ORDER BY is_demo ASC, created_at ASC;`
          : sql`SELECT * FROM workspaces WHERE id = ${user.workspaceId} LIMIT 1;`,
        sql`
          SELECT id, device_name, rp_id, device_type, backed_up, created_at, last_used_at
          FROM admin_passkeys
          WHERE user_id = ${user.id}
          ORDER BY created_at DESC;
        `,
        sql`
          SELECT * FROM issuer_profile
          ORDER BY (workspace_id = ${workspaceId}) DESC
          LIMIT 1;
        `,
        sql`
          SELECT * FROM companies
          WHERE workspace_id = ${workspaceId}
          ORDER BY name ASC;
        `,
        sql`
          SELECT * FROM invoices
          WHERE workspace_id = ${workspaceId}
          ORDER BY invoice_number DESC, created_at DESC;
        `,
      ]),
      getLiveFxRates(),
    ]);

  if (profRows.length === 0) {
    throw new Error("Issuer profile not found.");
  }

  const workspaces = wsRows.map((row) =>
    mapWorkspaceRow(row as Record<string, unknown>)
  );
  const activeWorkspace =
    workspaces.find((w) => w.id === workspaceId) || workspaces[0];

  return {
    user,
    activeWorkspace,
    workspaces,
    profile: mapIssuerProfileRow(
      profRows[0] as Record<string, unknown>,
      workspaceId
    ),
    companies: compRows.map((row) =>
      mapCompanyRow(row as Record<string, unknown>)
    ),
    invoices: invRows.map((row) =>
      mapInvoiceRow(row as Record<string, unknown>)
    ),
    passkeys: pkRows.map((row) =>
      mapPasskeyPublic(row as Record<string, unknown>)
    ),
    fxRates,
  };
}

/**
 * Loads full authenticated dashboard payload on page load or /api/bootstrap
 * in 2 batched Neon transactions instead of 7+ sequential HTTP calls.
 */
export async function loadBootstrapForSession(): Promise<BootstrapPayload | null> {
  if (!hasDatabaseUrl()) return null;
  const session = await getAdminSession();
  if (!session) return null;

  await ensureNeonSchema();
  const sql = getNeonSql();

  const [userRows, wsRows, pkRows] = await sql.transaction([
    sql`
      SELECT id, username, full_name, is_super_admin, workspace_id,
             totp_enabled, require_passkey_after_password,
             passkey_bypasses_totp, session_version, created_at
      FROM admin_users
      WHERE id = ${session.userId} AND username = ${session.username}
      LIMIT 1;
    `,
    sql`SELECT * FROM workspaces ORDER BY is_demo ASC, created_at ASC;`,
    sql`
      SELECT id, device_name, rp_id, device_type, backed_up, created_at, last_used_at
      FROM admin_passkeys
      WHERE user_id = ${session.userId}
      ORDER BY created_at DESC;
    `,
  ]);

  if (userRows.length === 0) return null;
  const rawUser = userRows[0] as Record<string, unknown>;
  if ((Number(rawUser.session_version) || 1) !== (session.sv ?? 1)) {
    return null;
  }
  const user = mapAdminUserPublic(rawUser);
  const allWorkspaces = wsRows.map((row) =>
    mapWorkspaceRow(row as Record<string, unknown>)
  );
  const workspaces = user.isSuperAdmin
    ? allWorkspaces
    : allWorkspaces.filter((w) => w.id === user.workspaceId);

  const activeWorkspace =
    (user.isSuperAdmin &&
      session.activeWorkspaceId &&
      workspaces.find((w) => w.id === session.activeWorkspaceId)) ||
    workspaces.find((w) => w.id === user.workspaceId) ||
    workspaces[0];

  if (!activeWorkspace) {
    throw new Error("Workspace not found.");
  }

  const [[profRows, compRows, invRows], fxRates] = await Promise.all([
    sql.transaction([
      sql`
        SELECT * FROM issuer_profile
        ORDER BY (workspace_id = ${activeWorkspace.id}) DESC
        LIMIT 1;
      `,
      sql`
        SELECT * FROM companies
        WHERE workspace_id = ${activeWorkspace.id}
        ORDER BY name ASC;
      `,
      sql`
        SELECT * FROM invoices
        WHERE workspace_id = ${activeWorkspace.id}
        ORDER BY invoice_number DESC, created_at DESC;
      `,
    ]),
    getLiveFxRates(),
  ]);

  if (profRows.length === 0) {
    throw new Error("Issuer profile not found.");
  }

  return {
    user,
    activeWorkspace,
    workspaces,
    profile: mapIssuerProfileRow(
      profRows[0] as Record<string, unknown>,
      activeWorkspace.id
    ),
    companies: compRows.map((row) =>
      mapCompanyRow(row as Record<string, unknown>)
    ),
    invoices: invRows.map((row) =>
      mapInvoiceRow(row as Record<string, unknown>)
    ),
    passkeys: pkRows.map((row) =>
      mapPasskeyPublic(row as Record<string, unknown>)
    ),
    fxRates,
  };
}

function mapInvoiceRow(r: Record<string, unknown>): InvoiceRecord {
  const parsedItems =
    typeof r.items_json === "string"
      ? (JSON.parse(r.items_json) as InvoiceLineItem[])
      : ((r.items_json as InvoiceLineItem[]) || []);

  const parsedMatch =
    r.ocr_match_json && typeof r.ocr_match_json === "string"
      ? (JSON.parse(r.ocr_match_json) as OcrMatchReport)
      : ((r.ocr_match_json as OcrMatchReport | null) || null);

  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id || "ws-sunny"),
    companyId: r.company_id ? String(r.company_id) : null,
    invoiceNumber: Number(r.invoice_number) || 1,
    submittedDate: String(r.submitted_date),
    clientCompany: String(r.client_company),
    clientCountry: String(r.client_country),
    payableTo: String(r.payable_to),
    projectName: String(r.project_name),
    projectUrl: String(r.project_url || ""),
    currency: (String(r.currency) || "CAD") as CurrencyCode,
    items: parsedItems,
    totalHours: Number(r.total_hours) || 0,
    totalAmount: Number(r.total_amount) || 0,
    paymentStatus: (String(r.payment_status) || "pending") as PaymentStatus,
    paymentMethod: String(r.payment_method || "Payoneer"),
    payoneerRef: String(r.payoneer_ref || ""),
    paymentReceivedDate: r.payment_received_date
      ? String(r.payment_received_date)
      : null,
    receivedInrAmount:
      r.received_inr_amount !== null && r.received_inr_amount !== undefined
        ? Number(r.received_inr_amount)
        : null,
    verificationMethod: (String(r.verification_method) ||
      "unverified") as VerificationMethod,
    verifiedAt: r.verified_at ? new Date(String(r.verified_at)).toISOString() : null,
    verifiedBy: r.verified_by ? String(r.verified_by) : null,
    proofId: r.proof_id ? String(r.proof_id) : null,
    ocrExtractedText: String(r.ocr_extracted_text || ""),
    ocrMatchReport: parsedMatch,
    notes: String(r.notes || ""),
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

export async function listInvoices(
  workspaceId: string
): Promise<InvoiceRecord[]> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT * FROM invoices
    WHERE workspace_id = ${workspaceId}
    ORDER BY invoice_number DESC, created_at DESC;
  `;
  return rows.map((row) => mapInvoiceRow(row as Record<string, unknown>));
}

export async function getInvoiceById(
  id: string,
  workspaceId: string
): Promise<InvoiceRecord | null> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT * FROM invoices
    WHERE id = ${id} AND workspace_id = ${workspaceId}
    LIMIT 1;
  `;
  if (rows.length === 0) return null;
  return mapInvoiceRow(rows[0] as Record<string, unknown>);
}
