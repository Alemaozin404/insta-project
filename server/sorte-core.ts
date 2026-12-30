// Regras da aba Sorte: prêmios da roleta, raridade dos sorteios e pacotes de
// crédito. As funções aqui são puras para poderem ser usadas no servidor local
// e na borda (D1) sem diferença de comportamento.

/** Cada crédito custa R$ 1,88 (25% abaixo de R$ 2,50). */
export const SORTE_CREDIT_CENTS = 188;

/** Pacotes de crédito que o cliente pode comprar (padrão do sistema). */
export const SORTE_CREDIT_PACKS = [1, 3, 5, 10, 25] as const;
export type SorteCreditPack = (typeof SORTE_CREDIT_PACKS)[number];

/** Chaves de configuração do preço do crédito e dos pacotes (plataforma). */
export const SORTE_SETTING_CREDIT_CENTS = "sorte_credit_cents";
export const SORTE_SETTING_PACKS = "sorte_credit_packs";

/** Máximo de pacotes e maior quantidade aceita por pacote. */
export const SORTE_MAX_PACKS = 8;
export const SORTE_MAX_PACK_CREDITS = 1000;

/**
 * Multiplicador do peso das fatias de visualizações. Cada fatia de
 * visualizações tem 3 vezes o peso de uma fatia social comum, o que deixa
 * esse prêmio mais fácil de sair na roleta.
 */
export const SORTE_VIEWS_BOOST = 3;

/** Preço válido de 1 crédito em centavos (R$ 0,01 a R$ 10.000,00) ou null. */
export function parseSorteCreditCents(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const cents = Math.round(Number(value));
  if (!Number.isFinite(cents) || cents < 1 || cents > 1_000_000) return null;
  return cents;
}

/** Lista de pacotes válida (1 a 8 quantidades, cada uma de 1 a 1000) ou null. */
export function parseSorteCreditPacks(value: unknown): number[] | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = Array.isArray(value) ? value : String(value).split(",");
  const packs: number[] = [];
  for (const item of raw) {
    const text = String(item ?? "").trim();
    if (!text) continue;
    const credits = Math.trunc(Number(text));
    if (!Number.isFinite(credits) || credits < 1 || credits > SORTE_MAX_PACK_CREDITS) return null;
    if (!packs.includes(credits)) packs.push(credits);
  }
  if (packs.length < 1 || packs.length > SORTE_MAX_PACKS) return null;
  return packs;
}

/** Preço do crédito e pacotes salvos no painel; usa o padrão quando não há nada válido. */
export function sorteCreditConfig(settings: Record<string, string | undefined>): {
  creditCents: number;
  packs: number[];
} {
  return {
    creditCents: parseSorteCreditCents(settings[SORTE_SETTING_CREDIT_CENTS]) ?? SORTE_CREDIT_CENTS,
    packs: parseSorteCreditPacks(settings[SORTE_SETTING_PACKS]) ?? [...SORTE_CREDIT_PACKS],
  };
}

export function isSorteCreditPack(value: unknown, packs: readonly number[] = SORTE_CREDIT_PACKS): boolean {
  return packs.includes(Math.trunc(Number(value)));
}

/** Mês corrente no fuso de São Paulo (AAAA-MM), chave dos giros grátis do plano. */
export function sortePlanPeriod(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(date);
}

/** Dia corrente no fuso de São Paulo (AAAA-MM-DD), chave do giro grátis diário. */
export function sorteDayPeriod(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Status de entrega de um giro premiado (painel administrativo). */
export const SORTE_FULFILLMENT_STATUSES = ["pending", "delivered", "cancelled"] as const;
export type SorteFulfillmentStatus = (typeof SORTE_FULFILLMENT_STATUSES)[number];

export const SORTE_FULFILLMENT_LABELS: Record<SorteFulfillmentStatus, string> = {
  pending: "A entregar",
  delivered: "Entregue",
  cancelled: "Cancelado",
};

export function isSorteFulfillmentStatus(value: unknown): value is SorteFulfillmentStatus {
  return (SORTE_FULFILLMENT_STATUSES as readonly string[]).includes(String(value ?? ""));
}

/** Fatia do prêmio secreto (secret-1, secret-2, secret-3) ou null. */
export function sorteSecretSlot(prizeKey: string): number | null {
  const match = /^secret-(\d)$/.exec(String(prizeKey ?? ""));
  if (!match) return null;
  const slot = Number(match[1]);
  return slot >= 1 && slot <= 3 ? slot : null;
}

export function sorteCreditsTotalCents(credits: number, creditCents: number = SORTE_CREDIT_CENTS): number {
  const unit = Number.isFinite(creditCents) && creditCents > 0 ? creditCents : SORTE_CREDIT_CENTS;
  return Math.max(0, Math.floor(Number(credits) || 0)) * unit;
}

/** Oferta exclusiva de assinante: pacote de créditos com desconto depois de "Perdeu a vez". */
export const SORTE_SETTING_SUB_OFFER_ENABLED = "sorte_sub_offer_enabled";
export const SORTE_SETTING_SUB_OFFER_PERCENT = "sorte_sub_offer_percent";
export const SORTE_SETTING_SUB_OFFER_CREDITS = "sorte_sub_offer_credits";

export const SORTE_SUB_OFFER_DEFAULT_PERCENT = 30;
export const SORTE_SUB_OFFER_DEFAULT_CREDITS = 5;

export type SorteSubOfferConfig = {
  enabled: boolean;
  percent: number;
  credits: number;
};

/** Desconto válido da oferta (1% a 90%) ou null. */
export function parseSorteSubOfferPercent(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const percent = Math.round(Number(value));
  if (!Number.isFinite(percent) || percent < 1 || percent > 90) return null;
  return percent;
}

/** Quantidade de créditos da oferta (1 a 1000) ou null. */
export function parseSorteSubOfferCredits(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const credits = Math.trunc(Number(value));
  if (!Number.isFinite(credits) || credits < 1 || credits > SORTE_MAX_PACK_CREDITS) return null;
  return credits;
}

/** Configuração da oferta de assinante salva no painel; usa o padrão quando falta algo. */
export function sorteSubOfferConfig(settings: Record<string, string | undefined>): SorteSubOfferConfig {
  const rawEnabled = settings[SORTE_SETTING_SUB_OFFER_ENABLED];
  const enabled = rawEnabled === undefined || rawEnabled === "" ? true : rawEnabled === "1" || rawEnabled === "true";
  return {
    enabled,
    percent: parseSorteSubOfferPercent(settings[SORTE_SETTING_SUB_OFFER_PERCENT]) ?? SORTE_SUB_OFFER_DEFAULT_PERCENT,
    credits: parseSorteSubOfferCredits(settings[SORTE_SETTING_SUB_OFFER_CREDITS]) ?? SORTE_SUB_OFFER_DEFAULT_CREDITS,
  };
}

/** Preço do pacote da oferta: valor cheio e valor com desconto, em centavos. */
export function sorteSubOfferPrice(
  credits: number,
  percent: number,
  creditCents: number = SORTE_CREDIT_CENTS,
): { originalCents: number; totalCents: number } {
  const originalCents = sorteCreditsTotalCents(credits, creditCents);
  const off = Math.max(0, Math.min(90, Math.round(Number(percent) || 0)));
  const totalCents = originalCents > 0 ? Math.max(1, Math.round((originalCents * (100 - off)) / 100)) : 0;
  return { originalCents, totalCents };
}

export type SortePrizeKind =
  | "seguidores"
  | "curtidas"
  | "visualizacoes"
  | "perdeu"
  | "jogar-de-novo"
  | "secreto";

export const SORTE_PRIZE_KINDS: SortePrizeKind[] = [
  "seguidores",
  "curtidas",
  "visualizacoes",
  "secreto",
  "jogar-de-novo",
  "perdeu",
];

export const SORTE_KIND_LABELS: Record<SortePrizeKind, string> = {
  seguidores: "Seguidores",
  curtidas: "Curtidas",
  visualizacoes: "Visualizações",
  secreto: "Prêmio secreto",
  "jogar-de-novo": "Jogue de novo",
  perdeu: "Perdeu a vez",
};

export function isSortePrizeKind(value: unknown): value is SortePrizeKind {
  return (SORTE_PRIZE_KINDS as readonly string[]).includes(String(value ?? ""));
}

/** Tipos de prêmio que entregam quantidade (seguidores, curtidas, visualizações). */
export function isSorteQuantityKind(kind: SortePrizeKind): boolean {
  return kind === "seguidores" || kind === "curtidas" || kind === "visualizacoes";
}

export type SortePrize = {
  key: string;
  kind: SortePrizeKind;
  label: string;
  short: string;
  amount: number | null;
};

/**
 * Fatia configurável da roleta. `weight` é o peso em % digitado no painel:
 * a chance real da fatia é `weight` dividido pela soma dos pesos de todas as fatias.
 */
export type SorteSlice = {
  id: string;
  kind: SortePrizeKind;
  label: string;
  short: string;
  amount: number | null;
  weight: number;
};

const FOLLOWER_AMOUNTS = [10, 25, 50, 75, 100, 150, 200, 250, 300, 350, 400, 450, 500];
const VIEW_AMOUNTS = [100, 200, 300, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000];
const LIKE_AMOUNTS = [100, 200, 300, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000];

function numberBR(value: number): string {
  return value.toLocaleString("pt-BR");
}

/** Meta de giros que libera um prêmio de quantidade. */
export type SorteGoal = {
  spins: number;
  kind: "visualizacoes";
  amount: number;
};

/** Metas de giros da aba Sorte: 10 giros = 1.000 visualizações; 20 giros = 5.000 visualizações. */
export const SORTE_GOALS: readonly SorteGoal[] = [
  { spins: 10, kind: "visualizacoes", amount: 1000 },
  { spins: 20, kind: "visualizacoes", amount: 5000 },
];

/** Chave da fatia de prêmio de meta (goal-10, goal-20...). */
export function sorteGoalKey(spins: number): string {
  return `goal-${spins}`;
}

/** Texto do prêmio da meta: "1.000 visualizações". */
export function sorteGoalLabel(goal: SorteGoal): string {
  return `${numberBR(goal.amount)} visualizações`;
}

/** Os 100 prêmios da roleta padrão. 50 perdeu a vez, 10 jogue de novo, 37 sociais e 3 secretos. */
function buildPrizes(): {
  lose: SortePrize[];
  replay: SortePrize[];
  social: SortePrize[];
  secret: SortePrize[];
} {
  const lose = Array.from({ length: 50 }, (_, i) => ({
    key: `lose-${String(i + 1).padStart(2, "0")}`,
    kind: "perdeu" as const,
    label: "Perdeu a vez",
    short: "PERDEU",
    amount: null,
  }));
  const replay = Array.from({ length: 10 }, (_, i) => ({
    key: `replay-${String(i + 1).padStart(2, "0")}`,
    kind: "jogar-de-novo" as const,
    label: "Jogue de novo",
    short: "DE NOVO",
    amount: null,
  }));
  const followers: SortePrize[] = FOLLOWER_AMOUNTS.map((amount) => ({
    key: `followers-${amount}`,
    kind: "seguidores",
    label: `${numberBR(amount)} seguidores`,
    short: `${numberBR(amount)} seg.`,
    amount,
  }));
  const views: SortePrize[] = VIEW_AMOUNTS.map((amount) => ({
    key: `views-${amount}`,
    kind: "visualizacoes",
    label: `${numberBR(amount)} visualizações`,
    short: `${numberBR(amount)} views`,
    amount,
  }));
  const likes: SortePrize[] = LIKE_AMOUNTS.map((amount) => ({
    key: `likes-${amount}`,
    kind: "curtidas",
    label: `${numberBR(amount)} curtidas`,
    short: `${numberBR(amount)} curtidas`,
    amount,
  }));
  const secret: SortePrize[] = Array.from({ length: 3 }, (_, i) => ({
    key: `secret-${i + 1}`,
    kind: "secreto" as const,
    label: "Prêmio secreto",
    short: "SECRETO",
    amount: null,
  }));
  return { lose, replay, social: [...followers, ...views, ...likes], secret };
}

const GROUPS = buildPrizes();

/**
 * Ordem das fatias na roleta: os prêmios raros ficam espalhados e as fatias
 * comuns se alternam, para que a roda não fique com blocos de uma cor só.
 */
function buildWheel(): SortePrize[] {
  const slots: Array<SortePrize | null> = Array.from({ length: 100 }, () => null);

  const secretPositions = [7, 40, 73];
  secretPositions.forEach((position, i) => {
    slots[position] = GROUPS.secret[i];
  });

  for (let i = 0; i < GROUPS.social.length; i += 1) {
    let position = Math.round(((i + 0.5) * 100) / GROUPS.social.length);
    while (position >= 100 || slots[position]) position = (position + 1) % 100;
    slots[position] = GROUPS.social[i];
  }

  const empty: number[] = [];
  for (let i = 0; i < 100; i += 1) if (!slots[i]) empty.push(i);
  let loseIndex = 0;
  let replayIndex = 0;
  empty.forEach((position, index) => {
    if (index % 6 === 5) {
      slots[position] = GROUPS.replay[replayIndex++ % GROUPS.replay.length];
    } else {
      slots[position] = GROUPS.lose[loseIndex++ % GROUPS.lose.length];
    }
  });

  return slots as SortePrize[];
}

/** As 100 fatias da roleta padrão, na ordem em que aparecem na tela. */
export const SORTE_WHEEL: SortePrize[] = buildWheel();

/** Índice da fatia do prêmio na roleta padrão. */
export function sorteSector(prizeKey: string): number {
  const index = SORTE_WHEEL.findIndex((prize) => prize.key === prizeKey);
  return index < 0 ? 0 : index;
}

// Raridade dos sorteios padrão, em bilhetes de um total de 10^13:
// - secretos: 10 bilhetes = 1 em 1 trilhão (somando os 3);
// - seguidores/curtidas/views: 100.000 bilhetes = 1 em 100 milhões (somando os 37);
// - jogue de novo: 2 trilhões = 1 em 5;
// - perdeu a vez: o restante (cerca de 4 em 5).
const TOTAL_TICKS = 10_000_000_000_000;
const SECRET_TICKS = 10;
const SOCIAL_TICKS = 100_000;
const REPLAY_TICKS = 2_000_000_000_000;
/** 1 bilhete em 10^13 vale 1e-11 %. */
const PCT_PER_TICK = 1e-11;

/**
 * Roleta padrão com os pesos em % (soma 100). É usada quando o admin ainda não
 * salvou uma roleta própria e como ponto de partida ao restaurar o padrão.
 */
export const DEFAULT_SORTE_SLICES: SorteSlice[] = (() => {
  const weights = new Map<string, number>();
  GROUPS.secret.forEach((prize, i) => weights.set(prize.key, (i === 0 ? 4 : 3) * PCT_PER_TICK));
  const socialTicks = SOCIAL_TICKS / GROUPS.social.length;
  for (const prize of GROUPS.social) {
    const ticks = prize.kind === "visualizacoes" ? socialTicks * SORTE_VIEWS_BOOST : socialTicks;
    weights.set(prize.key, ticks * PCT_PER_TICK);
  }
  for (const prize of GROUPS.replay) weights.set(prize.key, (REPLAY_TICKS / GROUPS.replay.length) * PCT_PER_TICK);
  const loseTicks = TOTAL_TICKS - SECRET_TICKS - SOCIAL_TICKS - REPLAY_TICKS;
  for (const prize of GROUPS.lose) weights.set(prize.key, (loseTicks / GROUPS.lose.length) * PCT_PER_TICK);
  return SORTE_WHEEL.map((prize) => ({
    id: prize.key,
    kind: prize.kind,
    label: prize.label,
    short: prize.short,
    amount: prize.amount,
    weight: weights.get(prize.key) ?? 0,
  }));
})();

/** Soma dos pesos (em %) de uma lista de fatias. */
export function sorteWeightTotal(slices: Array<Pick<SorteSlice, "weight">>): number {
  let total = 0;
  for (const slice of slices) {
    const w = Number(slice.weight);
    if (Number.isFinite(w) && w > 0) total += w;
  }
  return total;
}

/** Chance (0 a 1) de uma fatia dentro da roleta. */
export function sorteChance(weight: number, total: number): number {
  const w = Number(weight);
  if (!Number.isFinite(w) || w <= 0 || !(total > 0)) return 0;
  return w / total;
}

/**
 * Texto amigável de uma chance (0 a 1): "80%", "1 em 5", "1 em 100 milhões",
 * "1 em 1 trilhão". Zero vira "0%".
 */
export function formatSorteChance(chance: number): string {
  if (!Number.isFinite(chance) || chance <= 0) return "0%";
  if (chance >= 0.5) {
    const pct = Number((chance * 100).toFixed(1));
    return `${pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  }
  const inv = 1 / chance;
  if (inv < 1000) {
    const value = inv < 10 ? Number(inv.toFixed(1)) : Math.round(inv);
    return `1 em ${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}`;
  }
  const scales: Array<[number, string, string]> = [
    [1e12, "trilhão", "trilhões"],
    [1e9, "bilhão", "bilhões"],
    [1e6, "milhão", "milhões"],
    [1e3, "mil", "mil"],
  ];
  for (const [scale, singular, plural] of scales) {
    if (inv >= scale) {
      const raw = inv / scale;
      const value = raw >= 100 ? Math.round(raw) : Number(raw.toFixed(1));
      const text = value.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
      return `1 em ${text} ${value === 1 ? singular : plural}`;
    }
  }
  return `1 em ${Math.round(inv).toLocaleString("pt-BR")}`;
}

/** Textos de chance por grupo, calculados a partir dos pesos atuais da roleta. */
export function sorteOddsFromSlices(slices: SorteSlice[]): {
  secreto: string;
  social: string;
  jogarDeNovo: string;
  perdeu: string;
} {
  const total = sorteWeightTotal(slices);
  const share = (pred: (kind: SortePrizeKind) => boolean) =>
    total > 0
      ? slices.reduce((sum, slice) => {
          const w = Number(slice.weight);
          return pred(slice.kind) && Number.isFinite(w) && w > 0 ? sum + w : sum;
        }, 0) / total
      : 0;
  return {
    secreto: formatSorteChance(share((k) => k === "secreto")),
    social: formatSorteChance(share((k) => k === "seguidores" || k === "curtidas" || k === "visualizacoes")),
    jogarDeNovo: formatSorteChance(share((k) => k === "jogar-de-novo")),
    perdeu: formatSorteChance(share((k) => k === "perdeu")),
  };
}

/** Textos de chance da roleta padrão (compatibilidade). */
export const SORTE_ODDS = sorteOddsFromSlices(DEFAULT_SORTE_SLICES);

/** Número aleatório de 64 bits (criptográfico). */
export function sorteRandom64(): bigint {
  const words = new Uint32Array(2);
  crypto.getRandomValues(words);
  return (BigInt(words[0]) << 32n) | BigInt(words[1]);
}

/**
 * Escolhe a fatia de um giro por peso. Usa 53 bits de aleatoriedade (precisão
 * de 1 em 9 quatrilhões), suficiente para prêmios de 1 em trilhão. Fatias com
 * peso 0 nunca saem. Se todas tiverem peso 0, devolve a primeira.
 */
export function pickSorteFromSlices(slices: SorteSlice[], random: bigint = sorteRandom64()): SorteSlice {
  const total = sorteWeightTotal(slices);
  if (slices.length === 0) throw new Error("A roleta não tem fatias.");
  if (!(total > 0)) return slices[0];
  const unit = Number(random >> 11n) / 9007199254740992;
  let target = unit * total;
  let last: SorteSlice | null = null;
  for (const slice of slices) {
    const w = Number(slice.weight);
    if (!Number.isFinite(w) || w <= 0) continue;
    last = slice;
    if (target < w) return slice;
    target -= w;
  }
  return last ?? slices[0];
}

/** Escolhe o prêmio da roleta padrão (compatibilidade). */
export function pickSortePrize(random: bigint = sorteRandom64()): SortePrize {
  const slice = pickSorteFromSlices(DEFAULT_SORTE_SLICES, random);
  return { key: slice.id, kind: slice.kind, label: slice.label, short: slice.short, amount: slice.amount };
}

/** Todos os prêmios possíveis, sem repetir, para a lista da aba. */
export const SORTE_PRIZES: SortePrize[] = [
  ...GROUPS.secret,
  ...GROUPS.social,
  ...GROUPS.replay.slice(0, 1),
  ...GROUPS.lose.slice(0, 1),
];
