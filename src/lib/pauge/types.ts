/** Tipos públicos do PAUGE (Proactive Assistance & User Guidance Engine). */

export type AssistanceTopic =
  | "dwell"
  | "repeated-click"
  | "idle"
  | "oscillation"
  | "abandoned-form"
  | "error"
  | "process"
  | "focus-loop";

export type Reason = { id: string; label: string; weight: number };

export type FormSignal = {
  active: boolean;
  dirty: boolean;
  abandoned: boolean;
  submitted: boolean;
  fields: number;
  lastInputAt: number;
  startedAt: number;
  /** Rótulos dos campos obrigatórios visíveis (texto da tela, sem valores). */
  requiredLabels: string[];
};

export type ProcessSignal = { id: string; label: string; step: string | null; interrupted: boolean };

export type Signals = {
  now: number;
  page: string;
  section: string;
  tab: string;
  visible: boolean;
  dwellMs: number;
  idleMs: number;
  lastActivityAt: number;
  repeatedClicks: { target: string; count: number };
  sectionSwitches: number;
  focusLoops: number;
  form: FormSignal;
  errors: { count: number; severity: "critical" | "high" | "medium" | "low" | "info"; message: string; confidence: string } | null;
  process: ProcessSignal | null;
};

export type Assessment = {
  topic: AssistanceTopic | null;
  confidence: number;
  reasons: Reason[];
  summary: string;
};

export type QuickReply = {
  label: string;
  intent: "explain" | "next" | "dismiss" | "disable";
};

export type Intervention = {
  id: string;
  topic: AssistanceTopic;
  section: string;
  message: string;
  quickReplies: QuickReply[];
  createdAt: number;
};

export type GuideAction = { label: string; href: string };

export type Guide = {
  title: string;
  explanation: string;
  steps: string[];
  actions?: GuideAction[];
};

export type Guidance = Guide & {
  topic: AssistanceTopic;
  source: "cadastrado" | "evidência real";
  honest?: string;
};

export type HistoryEntry = {
  at: number;
  topic: AssistanceTopic;
  section: string;
  message: string;
  outcome: "offered" | "dismissed" | "accepted" | "asked";
  reply?: string;
};
