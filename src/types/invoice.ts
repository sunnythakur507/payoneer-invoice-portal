export type CurrencyCode = "USD" | "CAD" | "INR" | "GBP" | "EUR";

export type PaymentStatus = "pending" | "payoneer_processing" | "completed";

export type VerificationMethod =
  | "unverified"
  | "ocr_auto"
  | "manual_admin"
  | "webhook_payoneer";

export interface OcrMatchReport {
  companyMatched: boolean;
  invoiceNumberMatched: boolean;
  amountMatched: boolean;
  payoneerStatusMatched: boolean;
  extractedPayoneerId: string;
  confidenceScore: number;
  autoVerified: boolean;
  summary: string;
}

export interface InvoiceLineItem {
  id: string;
  projectTitle: string;
  description: string;
  hoursQty: number;
  rate: number;
}

export interface ClientCompany {
  id: string;
  workspaceId: string;
  name: string;
  country: string;
  defaultCurrency: CurrencyCode;
  defaultRate: number;
  contactName: string;
  contactEmail: string;
  billingAddress: string;
  notes: string;
  createdAt: string;
}

export interface InvoiceRecord {
  id: string;
  workspaceId: string;
  companyId: string | null;
  invoiceNumber: number;
  submittedDate: string; // YYYY/MM/DD
  clientCompany: string;
  clientCountry: string;
  payableTo: string;
  projectName: string;
  projectUrl: string;
  currency: CurrencyCode;
  items: InvoiceLineItem[];
  totalHours: number;
  totalAmount: number;
  paymentStatus: PaymentStatus;
  paymentMethod: string;
  payoneerRef: string;
  paymentReceivedDate: string | null;
  receivedInrAmount: number | null;
  verificationMethod: VerificationMethod;
  verifiedAt: string | null;
  verifiedBy: string | null;
  proofId: string | null;
  ocrExtractedText: string;
  ocrMatchReport: OcrMatchReport | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface IssuerProfile {
  id: string;
  workspaceId: string;
  fullName: string;
  addressLine: string;
  pinCode: string;
  cityStateCountry: string;
  contactWhatsapp: string;
  defaultCurrency: CurrencyCode;
  defaultHourlyRate: number;
  payoneerEmail: string;
  updatedAt: string;
}

export interface WorkspaceSummary {
  id: string;
  slug: string;
  displayName: string;
  isDemo: boolean;
  createdAt: string;
}

export interface FxRatesSnapshot {
  toInr: Record<CurrencyCode, number>;
  source: "live" | "fallback";
  updatedAt: string;
}

export interface PasskeyDevicePublic {
  id: string;
  deviceName: string;
  rpId: string;
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AdminUserPublic {
  id: string;
  username: string;
  fullName: string;
  isSuperAdmin: boolean;
  workspaceId: string;
  totpEnabled: boolean;
  requirePasskeyAfterPassword: boolean;
  passkeyBypassesTotp: boolean;
  sessionVersion: number;
  createdAt: string;
}

export interface BootstrapPayload {
  user: AdminUserPublic;
  activeWorkspace: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
  profile: IssuerProfile;
  companies: ClientCompany[];
  invoices: InvoiceRecord[];
  passkeys: PasskeyDevicePublic[];
  fxRates: FxRatesSnapshot;
}
