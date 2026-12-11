export { startPAUGE, stopPAUGE, getPAUGE, configurePAUGE, PaugeEngine } from "./engine";
export type { PaugeSnapshot } from "./engine";
export { PaugeAssistant } from "./ui";
export { DEFAULT_PAUGE_CONFIG, mergePaugeConfig } from "./config";
export type { PaugeConfig, PaugeOverrides } from "./config";
export { postsallay_GUIDES } from "./guides";
export { ActivityMonitor, repeatedTarget } from "./activity";
export type { ActivityConfig, ProcessDefinition } from "./activity";
export { assess } from "./detector";
export { canOffer, criticalZone } from "./controller";
export type { Decision, PageContext } from "./controller";
export { AssistanceMemory, safeStorage } from "./memory";
export type { OfferCheck } from "./memory";
export { pickMessage, quickRepliesFor, MESSAGE_VARIANTS } from "./responses";
export { guidanceFor, discoverActions } from "./guidance";
export type { GuidanceOptions } from "./guidance";
export type {
  Assessment,
  AssistanceTopic,
  FormSignal,
  Guidance,
  Guide,
  QuickReply,
  Signals,
  Intervention,
  HistoryEntry,
  ProcessSignal,
  Reason,
} from "./types";
