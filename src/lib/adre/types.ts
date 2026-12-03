/** Tipos públicos do ADRE (Autonomous Diagnostic & Repair Engine). */

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type Confidence = "confirmed" | "probable" | "hypothesis" | "unknown";

export type IncidentCategory =
  | "javascript"
  | "promise"
  | "resource"
  | "component"
  | "http"
  | "api-shape"
  | "navigation"
  | "interaction"
  | "performance"
  | "responsive"
  | "state"
  | "render";

export type IncidentStatus = "open" | "investigating" | "validating" | "fixed" | "regressed" | "ignored";

export type EvidenceKind = "message" | "stack" | "http" | "timing" | "dom" | "context" | "check";

export type Evidence = { kind: EvidenceKind; detail: string; at: number };

export type RootCause = {
  statement: string;
  confidence: Confidence;
  alternatives: string[];
  unknowns: string[];
};

export type RepairAttempt = {
  at: number;
  diagnosis: string;
  action: string;
  outcome: "worked" | "failed" | "unknown";
  notes?: string;
};

export type ValidationCheck = { id: string; ok: boolean; detail: string };

export type ValidationResult = {
  startedAt: number;
  finishedAt: number | null;
  checks: ValidationCheck[];
  recurring: boolean;
  newRelevant: number;
  performanceOk: boolean | null;
  verdict: "pending" | "passed" | "failed";
  notes: string[];
};

export type Incident = {
  id: string;
  fingerprint: string;
  category: IncidentCategory;
  severity: Severity;
  title: string;
  message: string;
  stack: string | null;
  file: string | null;
  line: number | null;
  component: string | null;
  page: string;
  section: string;
  tab: string;
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number;
  count: number;
  status: IncidentStatus;
  evidence: Evidence[];
  expected: string;
  observed: string;
  dependencies: string[];
  rootCause: RootCause;
  impact: string;
  attempts: RepairAttempt[];
  validations: ValidationResult[];
  prompt: string;
};

export type ContextResolvers = {
  page?: () => string;
  section?: () => string;
  tab?: () => string;
};

export type IncidentDraft = {
  category: IncidentCategory;
  message: string;
  stack?: string | null;
  status?: number;
  url?: string;
  method?: string;
  component?: string | null;
  severity?: Severity;
  expected?: string;
  observed?: string;
  evidence?: Evidence[];
  at?: number;
};
