// Lucro individual da aba Sorte: custo esperado por giro, margem por rodada,
// desconto seguro na compra de giros, prêmios esperados por quantidade de giros
// e resultado real do jogo. Funções puras: servem ao servidor local e à borda.

import {
  SORTE_CREDIT_CENTS,
  SORTE_CREDIT_PACKS,
  SORTE_KIND_LABELS,
  formatSorteChance,
  isSortePrizeKind,
  isSorteQuantityKind,
  sorteChance,
  sorteWeightTotal,
  type SortePrizeKind,
  type SorteSlice,
} from "./sorte-core";

export type SorteCatalogPackage = {
  slug: string;
  name: string;
  quantity: number;
  costCents: number;
};

export type SorteSpinGroup = {
  prizeKey: string;
  kind: string;
  label: string;
  count: number;
};

export type SorteProfitInput = {
  slices: SorteSlice[];
  catalog: SorteCatalogPackage[];
  spinGroups: SorteSpinGroup[];
  totals: { spins: number; players: number; winning: number; today: number; week: number };
  prizes: { pending: number; delivered: number; cancelled: number };
  purchases: { count: number; credits: number; totalCents: number; paidCredits: number; paidCents: number };
  walletCredits: number;
  /** Preço de 1 crédito salvo no painel (centavos). Padrão: R$ 1,88. */
  creditCents?: number;
  /** Pacotes de crédito salvos no painel. Padrão: 1, 3, 5, 10 e 25. */
  packs?: number[];
};

export type SorteKindProfit = {
  kind: SortePrizeKind;
  kindLabel: string;
  slices: number;
  chance: number;
  chancePercent: number;
  chanceLabel: string;
  unitCostCents: number | null;
  unitCost: string | null;
  expectedCostCents: number;
  expectedCost: string;
  realSpins: number;
  realCostCents: number;
  realCost: string;
  realUnknown: number;
};

export type SorteProfit = {
  creditCents: number;
  creditPrice: string;
  slices: number;
  totalWeight: number;
  expectedCostCents: number;
  expectedCost: string;
  expectedProfitCents: number;
  expectedProfit: string;
  expectedMarginPercent: number;
  maxDiscountPercent: number;
  unknownCostSlices: number;
  odds: { secreto: string; social: string; jogarDeNovo: string; perdeu: string };
  kinds: SorteKindProfit[];
  packs: Array<{
    credits: number;
    priceCents: number;
    price: string;
    costCents: number;
    cost: string;
    profitCents: number;
    profit: string;
    marginPercent: number;
    maxDiscountPercent: number;
    discount10PriceCents: number;
    discount10Price: string;
    discount10ProfitCents: number;
    discount10Profit: string;
    discount10MarginPercent: number;
  }>;
  rounds: Array<{
    spins: number;
    socialExpected: number;
    secretExpected: number;
    replayExpected: number;
    loseExpected: number;
    anySocialChancePercent: number;
    anySecretChancePercent: number;
    costCents: number;
    cost: string;
    revenueCents: number;
    revenue: string;
    profitCents: number;
    profit: string;
    marginPercent: number;
  }>;
  real: {
    spins: number;
    winningSpins: number;
    winRatePercent: number;
    spinsToday: number;
    spins7d: number;
    players: number;
    replaySpins: number;
    billableSpins: number;
    revenueCents: number;
    revenue: string;
    prizeCostCents: number;
    prizeCost: string;
    unknownCostWins: number;
    profitCents: number;
    profit: string;
    marginPercent: number;
    purchases: number;
    creditsBought: number;
    creditsPaid: number;
    creditsPending: number;
    purchasedCents: number;
    purchased: string;
    paidCents: number;
    paid: string;
    pendingCents: number;
    pending: string;
    avgTicketCents: number;
    avgTicket: string;
    walletCredits: number;
    walletLiabilityCents: number;
    walletLiability: string;
    walletExpectedCostCents: number;
    walletExpectedCost: string;
    walletExpectedProfitCents: number;
    walletExpectedProfit: string;
    pendingPrizes: number;
    deliveredPrizes: number;
    cancelledPrizes: number;
  };
};

const ROUND_VOLUMES = [1, 3, 5, 10, 25, 50, 100];
const SOCIAL_KINDS: SortePrizeKind[] = ["seguidores", "curtidas", "visualizacoes"];

const brl = (cents: number) => {
  const value = (Number(cents) || 0) / 100;
  if (value === 0) return "R$ 0,00";
  if (Math.abs(value) < 0.01) {
    // Valores muito pequenos (ex.: custo esperado de um prêmio raro) ganham mais casas.
    const digits = Math.min(10, Math.max(2, Math.ceil(-Math.log10(Math.abs(value))) + 2));
    return value.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      minimumFractionDigits: 2,
      maximumFractionDigits: digits,
    });
  }
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
};

const pct = (value: number) => Math.round(value * 1000) / 10;

/** Categoria do catálogo que corresponde ao tipo de prêmio (seguidores, curtidas, visualizações). */
export function sorteCategoryKind(slug: string, name: string): SortePrizeKind | null {
  const text = `${slug ?? ""} ${name ?? ""}`.toLowerCase();
  if (/seguidor/.test(text)) return "seguidores";
  if (/curtid/.test(text)) return "curtidas";
  if (/visualiza/.test(text)) return "visualizacoes";
  return null;
}

/** Quantidade do prêmio a partir do nome ("1.000 curtidas" -> 1000). */
function amountFromLabel(label: string): number | null {
  const match = /(\d[\d.]*)/.exec(String(label ?? ""));
  if (!match) return null;
  const value = Number(match[1].replace(/\./g, ""));
  return Number.isFinite(value) && value > 0 ? value : null;
}

type CostTable = {
  exact: Map<string, number>;
  unit: Partial<Record<SortePrizeKind, number>>;
};

function buildCostTable(catalog: SorteCatalogPackage[]): CostTable {
  const exact = new Map<string, number>();
  const sums: Partial<Record<SortePrizeKind, { cost: number; qty: number }>> = {};
  for (const pkg of catalog) {
    const kind = sorteCategoryKind(pkg.slug, pkg.name);
    if (!kind) continue;
    const quantity = Number(pkg.quantity);
    const cost = Number(pkg.costCents);
    if (!(quantity > 0) || !Number.isFinite(cost) || cost < 0) continue;
    exact.set(`${kind}:${quantity}`, cost);
    const acc = sums[kind] ?? { cost: 0, qty: 0 };
    acc.cost += cost;
    acc.qty += quantity;
    sums[kind] = acc;
  }
  const unit: Partial<Record<SortePrizeKind, number>> = {};
  for (const kind of SOCIAL_KINDS) {
    const acc = sums[kind];
    if (acc && acc.qty > 0) unit[kind] = acc.cost / acc.qty;
  }
  return { exact, unit };
}

/** Custo estimado (em centavos) de entregar um prêmio. `null` = sem custo conhecido. */
function prizeCostCents(table: CostTable, kind: SortePrizeKind, amount: number | null): number | null {
  if (kind === "perdeu" || kind === "jogar-de-novo") return 0;
  if (kind === "secreto") return null;
  if (!isSorteQuantityKind(kind)) return null;
  if (amount !== null) {
    const exact = table.exact.get(`${kind}:${amount}`);
    if (exact !== undefined) return Math.ceil(exact);
  }
  const unit = table.unit[kind];
  if (!unit) return null;
  if (amount === null) return null;
  return Math.ceil(unit * amount);
}

export function buildSorteProfit(input: SorteProfitInput): SorteProfit {
  const creditCents =
    Number.isFinite(input.creditCents) && Number(input.creditCents) > 0 ? Number(input.creditCents) : SORTE_CREDIT_CENTS;
  const packsInput = input.packs && input.packs.length > 0 ? input.packs : [...SORTE_CREDIT_PACKS];
  const slices = input.slices;
  const totalWeight = sorteWeightTotal(slices);
  const table = buildCostTable(input.catalog ?? []);

  // ---------- custo esperado por giro (pela roleta configurada) ----------
  const byKind = new Map<SortePrizeKind, { weight: number; slices: number; expectedCost: number; costSum: number; costCount: number }>();
  let expectedCost = 0;
  let unknownCostSlices = 0;
  for (const slice of slices) {
    const chance = sorteChance(slice.weight, totalWeight);
    const cost = prizeCostCents(table, slice.kind, slice.amount);
    if (cost === null) unknownCostSlices += 1;
    const costValue = cost ?? 0;
    expectedCost += chance * costValue;
    const entry = byKind.get(slice.kind) ?? { weight: 0, slices: 0, expectedCost: 0, costSum: 0, costCount: 0 };
    entry.weight += Number.isFinite(slice.weight) && slice.weight > 0 ? slice.weight : 0;
    entry.slices += 1;
    entry.expectedCost += chance * costValue;
    if (cost !== null) {
      entry.costSum += cost;
      entry.costCount += 1;
    }
    byKind.set(slice.kind, entry);
  }
  const expectedCostCents = expectedCost;
  const expectedProfitCents = creditCents - expectedCostCents;
  const expectedMarginPercent = creditCents > 0 ? pct(expectedProfitCents / creditCents) : 0;
  const maxDiscountPercent =
    creditCents > 0 ? Math.max(0, Math.floor((1 - expectedCostCents / creditCents) * 1000) / 10) : 0;

  // ---------- giros reais agrupados ----------
  const realByKind = new Map<SortePrizeKind, { spins: number; cost: number; unknown: number }>();
  let replaySpins = 0;
  let allSpins = 0;
  let realCostTotal = 0;
  let unknownCostWins = 0;
  for (const group of input.spinGroups ?? []) {
    const kind: SortePrizeKind = isSortePrizeKind(group.kind) ? group.kind : "perdeu";
    const count = Math.max(0, Number(group.count) || 0);
    allSpins += count;
    if (kind === "jogar-de-novo") replaySpins += count;
    const slice = slices.find((item) => item.id === group.prizeKey);
    const amount = slice && slice.amount !== null ? slice.amount : kind === "secreto" ? null : amountFromLabel(group.label);
    const cost = prizeCostCents(table, kind, amount);
    const entry = realByKind.get(kind) ?? { spins: 0, cost: 0, unknown: 0 };
    entry.spins += count;
    if (cost === null) {
      entry.unknown += count;
      unknownCostWins += count;
    } else {
      entry.cost += cost * count;
      realCostTotal += cost * count;
    }
    realByKind.set(kind, entry);
  }

  // ---------- custo por tipo de prêmio ----------
  const kinds: SorteKindProfit[] = (Object.keys(SORTE_KIND_LABELS) as SortePrizeKind[]).map((kind) => {
    const entry = byKind.get(kind);
    const chance = totalWeight > 0 && entry ? entry.weight / totalWeight : 0;
    const real = realByKind.get(kind) ?? { spins: 0, cost: 0, unknown: 0 };
    const unitCost = entry && entry.costCount > 0 ? Math.round(entry.costSum / entry.costCount) : kind === "perdeu" || kind === "jogar-de-novo" ? 0 : null;
    const expectedCostKind = entry?.expectedCost ?? 0;
    return {
      kind,
      kindLabel: SORTE_KIND_LABELS[kind],
      slices: entry?.slices ?? 0,
      chance,
      chancePercent: pct(chance),
      chanceLabel: formatSorteChance(chance),
      unitCostCents: unitCost,
      unitCost: unitCost === null ? null : brl(unitCost),
      expectedCostCents: expectedCostKind,
      expectedCost: brl(expectedCostKind),
      realSpins: real.spins,
      realCostCents: Math.round(real.cost),
      realCost: brl(real.cost),
      realUnknown: real.unknown,
    };
  });

  // ---------- chances por grupo ----------
  const share = (pred: (kind: SortePrizeKind) => boolean) => {
    if (!(totalWeight > 0)) return 0;
    let sum = 0;
    for (const [kind, entry] of byKind) if (pred(kind)) sum += entry.weight;
    return sum / totalWeight;
  };
  const pSocial = share((k) => k === "seguidores" || k === "curtidas" || k === "visualizacoes");
  const pSecret = share((k) => k === "secreto");
  const pReplay = share((k) => k === "jogar-de-novo");
  const pLose = share((k) => k === "perdeu");
  const odds = {
    secreto: formatSorteChance(pSecret),
    social: formatSorteChance(pSocial),
    jogarDeNovo: formatSorteChance(pReplay),
    perdeu: formatSorteChance(pLose),
  };

  // ---------- pacotes de crédito: margem e desconto seguro ----------
  const packs = packsInput.map((credits) => {
    const priceCents = credits * creditCents;
    const costCents = credits * expectedCostCents;
    const profitCents = priceCents - costCents;
    const marginPercent = priceCents > 0 ? pct(profitCents / priceCents) : 0;
    const discount = maxDiscountPercent;
    const discount10PriceCents = Math.round(priceCents * 0.9);
    const discount10ProfitCents = discount10PriceCents - costCents;
    return {
      credits,
      priceCents,
      price: brl(priceCents),
      costCents,
      cost: brl(costCents),
      profitCents,
      profit: brl(profitCents),
      marginPercent,
      maxDiscountPercent: discount,
      discount10PriceCents,
      discount10Price: brl(discount10PriceCents),
      discount10ProfitCents,
      discount10Profit: brl(discount10ProfitCents),
      discount10MarginPercent: discount10PriceCents > 0 ? pct(discount10ProfitCents / discount10PriceCents) : 0,
    };
  });

  // ---------- prêmios e margem por quantidade de rodadas ----------
  const rounds = ROUND_VOLUMES.map((n) => {
    const costCents = n * expectedCostCents;
    const revenueCents = n * creditCents;
    const profitCents = revenueCents - costCents;
    return {
      spins: n,
      socialExpected: pSocial * n,
      secretExpected: pSecret * n,
      replayExpected: pReplay * n,
      loseExpected: pLose * n,
      anySocialChancePercent: pSocial > 0 ? pct(1 - Math.pow(1 - pSocial, n)) : 0,
      anySecretChancePercent: pSecret > 0 ? pct(1 - Math.pow(1 - pSecret, n)) : 0,
      costCents,
      cost: brl(costCents),
      revenueCents,
      revenue: brl(revenueCents),
      profitCents,
      profit: brl(profitCents),
      marginPercent: revenueCents > 0 ? pct(profitCents / revenueCents) : 0,
    };
  });

  // ---------- resultado real ----------
  const spins = Math.max(0, Number(input.totals?.spins ?? allSpins) || 0);
  const billableSpins = Math.max(0, spins - replaySpins);
  const revenueCents = billableSpins * creditCents;
  const realPrizeCostCents = Math.round(realCostTotal);
  const profitCents = revenueCents - realPrizeCostCents;
  const purchases = input.purchases ?? { count: 0, credits: 0, totalCents: 0, paidCredits: 0, paidCents: 0 };
  const creditsPending = Math.max(0, purchases.credits - purchases.paidCredits);
  const pendingCents = Math.max(0, purchases.totalCents - purchases.paidCents);
  const walletCredits = Math.max(0, Number(input.walletCredits) || 0);
  const winning = Math.max(0, Number(input.totals?.winning) || 0);

  const real: SorteProfit["real"] = {
    spins,
    winningSpins: winning,
    winRatePercent: spins > 0 ? pct(winning / spins) : 0,
    spinsToday: Math.max(0, Number(input.totals?.today) || 0),
    spins7d: Math.max(0, Number(input.totals?.week) || 0),
    players: Math.max(0, Number(input.totals?.players) || 0),
    replaySpins,
    billableSpins,
    revenueCents,
    revenue: brl(revenueCents),
    prizeCostCents: realPrizeCostCents,
    prizeCost: brl(realPrizeCostCents),
    unknownCostWins,
    profitCents,
    profit: brl(profitCents),
    marginPercent: revenueCents > 0 ? pct(profitCents / revenueCents) : 0,
    purchases: Math.max(0, Number(purchases.count) || 0),
    creditsBought: Math.max(0, Number(purchases.credits) || 0),
    creditsPaid: Math.max(0, Number(purchases.paidCredits) || 0),
    creditsPending,
    purchasedCents: Math.max(0, Number(purchases.totalCents) || 0),
    purchased: brl(purchases.totalCents),
    paidCents: Math.max(0, Number(purchases.paidCents) || 0),
    paid: brl(purchases.paidCents),
    pendingCents,
    pending: brl(pendingCents),
    avgTicketCents: purchases.count > 0 ? Math.round(purchases.totalCents / purchases.count) : 0,
    avgTicket: brl(purchases.count > 0 ? purchases.totalCents / purchases.count : 0),
    walletCredits,
    walletLiabilityCents: walletCredits * creditCents,
    walletLiability: brl(walletCredits * creditCents),
    walletExpectedCostCents: walletCredits * expectedCostCents,
    walletExpectedCost: brl(walletCredits * expectedCostCents),
    walletExpectedProfitCents: walletCredits * expectedProfitCents,
    walletExpectedProfit: brl(walletCredits * expectedProfitCents),
    pendingPrizes: Math.max(0, Number(input.prizes?.pending) || 0),
    deliveredPrizes: Math.max(0, Number(input.prizes?.delivered) || 0),
    cancelledPrizes: Math.max(0, Number(input.prizes?.cancelled) || 0),
  };

  return {
    creditCents,
    creditPrice: brl(creditCents),
    slices: slices.length,
    totalWeight,
    expectedCostCents,
    expectedCost: brl(expectedCostCents),
    expectedProfitCents,
    expectedProfit: brl(expectedProfitCents),
    expectedMarginPercent,
    maxDiscountPercent,
    unknownCostSlices,
    odds,
    kinds,
    packs,
    rounds,
    real,
  };
}
