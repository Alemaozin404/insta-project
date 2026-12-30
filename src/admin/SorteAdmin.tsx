import { useEffect, useMemo, useState } from "react";
import { api, dateTimeBR } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Select, Textarea, Toggle } from "@/components/ui";
import {
  SORTE_KIND_LABELS,
  formatSorteChance,
  isSorteQuantityKind,
  parseSorteSubOfferCredits,
  parseSorteSubOfferPercent,
  sorteSubOfferPrice,
  type SortePrizeKind,
  type SorteSubOfferConfig,
} from "../../server/sorte-core";
import {
  AdminError,
  AdminLoading,
  AdminSection,
  ConfirmAction,
  StatCard,
  useAdminData,
  useSaver,
} from "./shared";

type SecretPrize = { slot: number; label: string; description: string; updatedAt: string | null };

type Spin = {
  id: string;
  prizeKey: string;
  kind: string;
  label: string;
  status: "pending" | "delivered" | "cancelled";
  statusLabel: string;
  note: string | null;
  createdAt: string;
  fulfilledAt: string | null;
  userName: string;
  userEmail: string;
  userInstagram: string | null;
};

type RecentSpin = {
  id: string;
  prizeKey: string;
  kind: string;
  label: string;
  status: string;
  createdAt: string;
  userName: string;
  userEmail: string;
};

type GameSlice = {
  id: string;
  position: number;
  kind: SortePrizeKind;
  kindLabel: string;
  label: string;
  short: string;
  amount: number | null;
  weight: number;
  chance: number;
  chanceLabel: string;
};

type SorteGame = {
  slices: GameSlice[];
  totalWeight: number;
  odds: { secreto: string; social: string; jogarDeNovo: string; perdeu: string };
  kinds: { value: SortePrizeKind; label: string }[];
  credits: { creditCents: number; creditPrice: string; packs: number[] };
  subOffer?: SorteSubOfferConfig;
};

type SorteAdminPayload = {
  summary: { total: number; pending: number; delivered: number; secret: number };
  results?: {
    totalSpins: number;
    players: number;
    winning: number;
    today: number;
    week: number;
    winRate: number;
    byKind: { kind: string; count: number }[];
  };
  game: SorteGame;
  recentSpins: RecentSpin[];
  statuses: { value: string; label: string }[];
  secretPrizes: SecretPrize[];
  spins: Spin[];
};

type EditSlice = {
  id: string;
  kind: SortePrizeKind;
  label: string;
  short: string;
  amount: string;
  weight: string;
};

const FILTERS = [
  { value: "all", label: "Todos" },
  { value: "pending", label: "A entregar" },
  { value: "delivered", label: "Entregues" },
  { value: "cancelled", label: "Cancelados" },
] as const;

const STATUS_TONE: Record<string, string> = {
  pending: "chip chip-flame",
  delivered: "chip chip-green",
  cancelled: "chip chip-muted",
};

const KIND_OPTIONS: { value: SortePrizeKind; label: string }[] = (
  Object.keys(SORTE_KIND_LABELS) as SortePrizeKind[]
).map((value) => ({ value, label: SORTE_KIND_LABELS[value] }));

function parseWeight(text: string): number {
  const normalized = text.trim().replace(/\s/g, "").replace(",", ".");
  if (!normalized) return NaN;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : NaN;
}

function formatWeight(value: number): string {
  if (!Number.isFinite(value)) return "";
  return String(Number(value.toPrecision(10))).replace(".", ",");
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** Texto "1, 3, 5" vira lista de quantidades válidas (1 a 8 pacotes, 1 a 1000 giros) ou null. */
function parsePacksText(text: string): number[] | null {
  const packs: number[] = [];
  for (const part of text.split(/[,;]/)) {
    const item = part.trim();
    if (!item) continue;
    const value = Number(item);
    if (!Number.isInteger(value) || value < 1 || value > 1000) return null;
    if (!packs.includes(value)) packs.push(value);
  }
  if (packs.length < 1 || packs.length > 8) return null;
  return packs;
}

/** Preço digitado em reais (aceita vírgula ou ponto) em centavos, ou null. */
function parsePriceCents(text: string): number | null {
  const value = parseWeight(text);
  if (!Number.isFinite(value) || value < 0.01 || value > 10000) return null;
  return Math.round(value * 100);
}

/** Nome e nome curto padrão de um prêmio de quantidade. */
function quantityText(kind: SortePrizeKind, amount: number): { label: string; short: string } {
  const text = amount.toLocaleString("pt-BR");
  if (kind === "seguidores") return { label: `${text} seguidores`, short: `${text} seg.` };
  if (kind === "visualizacoes") return { label: `${text} visualizações`, short: `${text} views` };
  return { label: `${text} curtidas`, short: `${text} curtidas` };
}

function toEditSlice(slice: GameSlice): EditSlice {
  return {
    id: slice.id,
    kind: slice.kind,
    label: slice.label,
    short: slice.short,
    amount: slice.amount === null ? "" : String(slice.amount),
    weight: formatWeight(slice.weight),
  };
}

const slicesEqual = (a: EditSlice[], b: EditSlice[]) =>
  a.length === b.length &&
  a.every((item, i) => {
    const other = b[i];
    return (
      other &&
      item.id === other.id &&
      item.kind === other.kind &&
      item.label === other.label &&
      item.short === other.short &&
      item.amount === other.amount &&
      item.weight === other.weight
    );
  });

export default function SorteAdmin() {
  const { data, loading, error, reload } = useAdminData<SorteAdminPayload>("/admin/sorte");
  const { save, busy } = useSaver();
  const [secret, setSecret] = useState<SecretPrize[]>([]);
  const [slices, setSlices] = useState<EditSlice[]>([]);
  const [savedSlices, setSavedSlices] = useState<EditSlice[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [spinToDelete, setSpinToDelete] = useState<{ id: string; label: string; who: string } | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [bulkOpen, setBulkOpen] = useState<Record<string, boolean>>({});
  const [bulk, setBulk] = useState<Record<string, { amount: string; weight: string; total: string }>>({});
  const [creditPrice, setCreditPrice] = useState("");
  const [creditPacks, setCreditPacks] = useState("");
  const [offerEnabled, setOfferEnabled] = useState(true);
  const [offerPercent, setOfferPercent] = useState("");
  const [offerCredits, setOfferCredits] = useState("");

  useEffect(() => {
    const credits = data?.game?.credits;
    if (!credits) return;
    setCreditPrice((credits.creditCents / 100).toFixed(2).replace(".", ","));
    setCreditPacks(credits.packs.join(", "));
  }, [data?.game?.credits]);

  useEffect(() => {
    const offer = data?.game?.subOffer;
    if (!offer) return;
    setOfferEnabled(offer.enabled);
    setOfferPercent(String(offer.percent));
    setOfferCredits(String(offer.credits));
  }, [data?.game?.subOffer]);

  const parsedOfferPercent = parseSorteSubOfferPercent(offerPercent.replace(",", "."));
  const parsedOfferCredits = parseSorteSubOfferCredits(offerCredits);
  const offerDirty =
    !!data?.game?.subOffer &&
    (offerEnabled !== data.game.subOffer.enabled ||
      parsedOfferPercent === null ||
      parsedOfferCredits === null ||
      parsedOfferPercent !== data.game.subOffer.percent ||
      parsedOfferCredits !== data.game.subOffer.credits);
  const offerPreview = useMemo(() => {
    if (parsedOfferPercent === null || parsedOfferCredits === null) return null;
    const unit = data?.game?.credits?.creditCents ?? 188;
    const { originalCents, totalCents } = sorteSubOfferPrice(parsedOfferCredits, parsedOfferPercent, unit);
    return {
      credits: parsedOfferCredits,
      percent: parsedOfferPercent,
      original: brl.format(originalCents / 100),
      total: brl.format(totalCents / 100),
    };
  }, [data?.game?.credits?.creditCents, parsedOfferCredits, parsedOfferPercent]);

  const saveSubOffer = async () => {
    if (parsedOfferPercent === null) {
      return save(
        "subOffer",
        async () => Promise.reject(new Error("Informe o desconto da oferta entre 1% e 90%.")),
      );
    }
    if (parsedOfferCredits === null) {
      return save(
        "subOffer",
        async () => Promise.reject(new Error("Informe de 1 a 1000 créditos na oferta.")),
      );
    }
    await save(
      "subOffer",
      async () => {
        await api("/admin/sorte/sub-offer", {
          method: "PUT",
          body: { enabled: offerEnabled, percent: parsedOfferPercent, credits: parsedOfferCredits },
        });
        await reload();
      },
      "Oferta para assinantes salva.",
    );
  };

  const parsedPrice = parsePriceCents(creditPrice);
  const parsedPacks = parsePacksText(creditPacks);
  const creditsDirty =
    !!data?.game?.credits &&
    (parsedPrice !== data.game.credits.creditCents ||
      !parsedPacks ||
      parsedPacks.join(",") !== data.game.credits.packs.join(","));

  const saveCredits = async () => {
    if (parsedPrice === null) {
      return save(
        "credits",
        async () => Promise.reject(new Error("Informe o preço de 1 giro entre R$ 0,01 e R$ 10.000,00.")),
      );
    }
    if (!parsedPacks) {
      return save(
        "credits",
        async () => Promise.reject(new Error("Informe de 1 a 8 pacotes, com quantidades inteiras de 1 a 1000 giros.")),
      );
    }
    await save(
      "credits",
      async () => {
        await api("/admin/sorte/credits", {
          method: "PUT",
          body: { creditCents: parsedPrice, packs: parsedPacks },
        });
        await reload();
      },
      "Preço e pacotes salvos.",
    );
  };

  useEffect(() => {
    if (data?.secretPrizes) setSecret(data.secretPrizes.map((item) => ({ ...item })));
  }, [data?.secretPrizes]);

  useEffect(() => {
    if (!data?.game?.slices) return;
    const next = data.game.slices.map(toEditSlice);
    setSlices(next);
    setSavedSlices(next);
  }, [data?.game?.slices]);

  const dirty = useMemo(() => !slicesEqual(slices, savedSlices), [slices, savedSlices]);

  const parsed = useMemo(
    () =>
      slices.map((slice) => {
        const weight = parseWeight(slice.weight);
        const valid = Number.isFinite(weight) && weight >= 0;
        return { weight: valid ? weight : 0, valid };
      }),
    [slices],
  );
  const totalWeight = useMemo(() => parsed.reduce((sum, item) => sum + item.weight, 0), [parsed]);

  const liveOdds = useMemo(() => {
    const share = (pred: (kind: SortePrizeKind) => boolean) => {
      if (!(totalWeight > 0)) return "0%";
      let sum = 0;
      slices.forEach((slice, i) => {
        if (pred(slice.kind)) sum += parsed[i].weight;
      });
      return formatSorteChance(sum / totalWeight);
    };
    return {
      secreto: share((k) => k === "secreto"),
      social: share((k) => k === "seguidores" || k === "curtidas" || k === "visualizacoes"),
      jogarDeNovo: share((k) => k === "jogar-de-novo"),
      perdeu: share((k) => k === "perdeu"),
    };
  }, [slices, parsed, totalWeight]);

  const spins = useMemo(() => {
    const list = data?.spins ?? [];
    return filter === "all" ? list : list.filter((spin) => spin.status === filter);
  }, [data?.spins, filter]);

  /** Fatias agrupadas por tipo de prêmio, na ordem dos tipos. */
  const groups = useMemo(() => {
    const order = new Map<string, number>(KIND_OPTIONS.map((option, i) => [option.value as string, i]));
    const map = new Map<string, Array<{ slice: EditSlice; index: number }>>();
    slices.forEach((slice, index) => {
      const list = map.get(slice.kind) ?? [];
      list.push({ slice, index });
      map.set(slice.kind, list);
    });
    return [...map.entries()]
      .sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99))
      .map(([kind, items]) => ({
        kind: kind as SortePrizeKind,
        label: SORTE_KIND_LABELS[kind as SortePrizeKind] ?? kind,
        items,
        weight: items.reduce(
          (sum, item) => sum + (parsed[item.index].valid ? parsed[item.index].weight : 0),
          0,
        ),
      }));
  }, [slices, parsed]);

  const updateSlice = (index: number, patch: Partial<EditSlice>) =>
    setSlices((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  const removeSlice = (index: number) => setSlices((prev) => prev.filter((_, i) => i !== index));

  const moveSliceInGroup = (index: number, delta: number) =>
    setSlices((prev) => {
      const kind = prev[index]?.kind;
      if (!kind) return prev;
      let target = index + delta;
      while (target >= 0 && target < prev.length && prev[target].kind !== kind) target += delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const newSliceFor = (kind: SortePrizeKind): EditSlice => {
    if (isSorteQuantityKind(kind)) {
      const text = quantityText(kind, 100);
      return { id: "", kind, label: text.label, short: text.short, amount: "100", weight: "1" };
    }
    if (kind === "secreto") {
      return { id: "", kind, label: "Prêmio secreto", short: "SECRETO", amount: "", weight: "1" };
    }
    if (kind === "jogar-de-novo") {
      return { id: "", kind, label: "Jogue de novo", short: "DE NOVO", amount: "", weight: "1" };
    }
    return { id: "", kind, label: "Perdeu a vez", short: "PERDEU", amount: "", weight: "1" };
  };

  const addSliceOfKind = (kind: SortePrizeKind) =>
    setSlices((prev) => {
      const next = [...prev];
      const lastIndex = prev.map((slice) => slice.kind).lastIndexOf(kind);
      const slice = newSliceFor(kind);
      if (lastIndex < 0) next.push(slice);
      else next.splice(lastIndex + 1, 0, slice);
      return next;
    });

  const draftOf = (kind: string) => bulk[kind] ?? { amount: "", weight: "", total: "" };

  const setDraft = (kind: string, patch: Partial<{ amount: string; weight: string; total: string }>) =>
    setBulk((prev) => {
      const current = prev[kind] ?? { amount: "", weight: "", total: "" };
      return { ...prev, [kind]: { ...current, ...patch } };
    });

  const toggleGroup = (kind: string) =>
    setOpenGroups((prev) => ({ ...prev, [kind]: !prev[kind] }));

  const toggleBulk = (kind: string) =>
    setBulkOpen((prev) => ({ ...prev, [kind]: !prev[kind] }));

  /** Mesma quantidade para todas as fatias do tipo, com nome e nome curto atualizados. */
  const applyGroupAmount = (kind: SortePrizeKind) => {
    const value = parseWeight(draftOf(kind).amount);
    if (!Number.isFinite(value) || value <= 0) return;
    const amount = Math.trunc(value);
    const text = quantityText(kind, amount);
    setSlices((prev) =>
      prev.map((slice) => {
        if (slice.kind !== kind) return slice;
        return {
          ...slice,
          amount: String(amount),
          ...(/^\s*[\d.]+/.test(slice.label) ? text : {}),
        };
      }),
    );
  };

  /** Mesma probabilidade em todas as fatias do tipo. */
  const applyGroupWeight = (kind: SortePrizeKind) => {
    const value = parseWeight(draftOf(kind).weight);
    if (!Number.isFinite(value) || value < 0) return;
    const text = formatWeight(value);
    setSlices((prev) => prev.map((slice) => (slice.kind === kind ? { ...slice, weight: text } : slice)));
  };

  /** Probabilidade total do tipo, dividida igualmente entre as fatias. */
  const spreadGroupTotal = (kind: SortePrizeKind) => {
    const value = parseWeight(draftOf(kind).total);
    const count = slices.filter((slice) => slice.kind === kind).length;
    if (!Number.isFinite(value) || value < 0 || count === 0) return;
    const text = formatWeight(value / count);
    setSlices((prev) => prev.map((slice) => (slice.kind === kind ? { ...slice, weight: text } : slice)));
  };

  const saveWheel = async () => {
    if (slices.length === 0) {
      return save("wheel", async () => Promise.reject(new Error("A roleta precisa de pelo menos 1 fatia.")));
    }
    const payload: Array<{
      id?: string;
      kind: SortePrizeKind;
      label: string;
      short: string;
      amount: number | null;
      weight: number;
    }> = [];
    for (let i = 0; i < slices.length; i += 1) {
      const slice = slices[i];
      const n = i + 1;
      const label = slice.label.trim();
      if (!label) {
        return save("wheel", async () => Promise.reject(new Error(`Informe o nome do prêmio na fatia ${n}.`)));
      }
      if (!parsed[i].valid) {
        return save(
          "wheel",
          async () => Promise.reject(new Error(`Probabilidade inválida na fatia ${n}. Use um número maior ou igual a zero.`)),
        );
      }
      let amount: number | null = null;
      if (isSorteQuantityKind(slice.kind)) {
        const value = parseWeight(slice.amount);
        if (!Number.isFinite(value) || value <= 0) {
          return save(
            "wheel",
            async () => Promise.reject(new Error(`Informe a quantidade do prêmio na fatia ${n}.`)),
          );
        }
        amount = Math.trunc(value);
      }
      payload.push({
        id: slice.id || undefined,
        kind: slice.kind,
        label,
        short: slice.short.trim(),
        amount,
        weight: parsed[i].weight,
      });
    }
    if (!(totalWeight > 0)) {
      return save("wheel", async () => Promise.reject(new Error("A soma das probabilidades precisa ser maior que zero.")));
    }
    await save(
      "wheel",
      async () => {
        await api("/admin/sorte/wheel", { method: "PUT", body: { slices: payload } });
        await reload();
      },
      "Roleta salva.",
    );
  };

  const setSpinStatus = async (spin: Spin, status: Spin["status"]) =>
    save(
      `${spin.id}-${status}`,
      async () => {
        await api(`/admin/sorte/spins/${spin.id}`, { method: "PATCH", body: { status } });
        await reload();
      },
      status === "delivered" ? "Giro marcado como entregue." : "Status do giro atualizado.",
    );

  const deleteSpin = async () =>
    save(
      `delete-${spinToDelete?.id}`,
      async () => {
        if (!spinToDelete) return;
        await api(`/admin/sorte/spins/${spinToDelete.id}`, { method: "DELETE" });
        setSpinToDelete(null);
        await reload();
      },
      "Giro excluído.",
    );

  const saveSecrets = async () =>
    save(
      "secrets",
      async () => {
        await api("/admin/sorte/secret-prizes", {
          method: "PUT",
          body: {
            slots: secret.map((item) => ({
              slot: item.slot,
              label: item.label,
              description: item.description,
            })),
          },
        });
        await reload();
      },
      "Prêmios secretos salvos.",
    );

  if (error) return <AdminError message={error} onRetry={() => void reload()} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Aba Sorte</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Giros premiados</h1>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Controle total do jogo: edite, adicione ou remova fatias da roleta, mude as probabilidades, defina os 3
            prêmios secretos e controle ou exclua qualquer giro.
          </p>
        </div>
        <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
          <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Giros premiados" value={data?.summary.total ?? "—"} icon="gift" tone="violet" />
        <StatCard label="A entregar" value={data?.summary.pending ?? "—"} icon="clock" tone="flame" />
        <StatCard label="Entregues" value={data?.summary.delivered ?? "—"} icon="checkCircle" tone="green" />
        <StatCard label="Secretos ganhos" value={data?.summary.secret ?? "—"} icon="spark" tone="violet" />
      </div>


      <AdminSection
        title="Preço do giro e pacotes"
        description="O valor de 1 giro e as quantidades de giros que o cliente compra na aba Sorte do site. Depois de salvar, o site usa estes valores."
        action={
          <Button size="sm" loading={busy === "credits"} disabled={!creditsDirty} onClick={() => void saveCredits()}>
            Salvar preço e pacotes
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Preço de 1 giro (R$)"
            hint="De R$ 0,01 a R$ 10.000,00. O preço do pacote é a quantidade × este valor."
          >
            <Input
              value={creditPrice}
              inputMode="decimal"
              placeholder="1,88"
              onChange={(event) => setCreditPrice(event.target.value)}
            />
          </Field>
          <Field
            label="Pacotes de giros"
            hint="Quantidades separadas por vírgula. De 1 a 8 pacotes, cada um de 1 a 1000 giros."
          >
            <Input
              value={creditPacks}
              inputMode="numeric"
              placeholder="1, 3, 5, 10, 25"
              onChange={(event) => setCreditPacks(event.target.value)}
            />
          </Field>
        </div>
        {parsedPacks && parsedPrice !== null && (
          <p className="mt-2 text-[0.72rem] text-mist">
            Preços:{" "}
            {parsedPacks
              .map((credits) => `${credits} ${credits === 1 ? "giro" : "giros"} = ${brl.format((credits * parsedPrice) / 100)}`)
              .join(" · ")}
          </p>
        )}
        {creditsDirty && <p className="mt-1 text-[0.72rem] text-flame">Alterações não salvas</p>}
      </AdminSection>

      <AdminSection
        title="Oferta para assinantes"
        description="Depois de um giro com resultado “Perdeu a vez”, o assinante com plano ativo recebe uma oferta de créditos com desconto. Vale uma compra por dia e só aparece para quem é assinante."
        action={
          <Button size="sm" loading={busy === "subOffer"} disabled={!offerDirty} onClick={() => void saveSubOffer()}>
            Salvar oferta
          </Button>
        }
      >
        <div className="mb-3">
          <Toggle checked={offerEnabled} onChange={setOfferEnabled} label="Ativar oferta para assinantes" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Créditos na oferta" hint="De 1 a 1000 créditos. É o pacote que o assinante compra com desconto.">
            <Input
              value={offerCredits}
              inputMode="numeric"
              placeholder="5"
              onChange={(event) => setOfferCredits(event.target.value)}
            />
          </Field>
          <Field label="Desconto da oferta (%)" hint="De 1% a 90% sobre o preço normal dos créditos.">
            <Input
              value={offerPercent}
              inputMode="numeric"
              placeholder="30"
              onChange={(event) => setOfferPercent(event.target.value)}
            />
          </Field>
        </div>
        {offerPreview && (
          <p className="mt-2 text-[0.72rem] text-mist">
            Oferta: {offerPreview.credits} {offerPreview.credits === 1 ? "crédito" : "créditos"} de {offerPreview.original} por{" "}
            <strong className="text-bark">{offerPreview.total}</strong> ({offerPreview.percent}% de desconto).
          </p>
        )}
        {offerDirty && <p className="mt-1 text-[0.72rem] text-flame">Alterações não salvas</p>}
      </AdminSection>

      <AdminSection
        title="Roleta e probabilidades"
        description="As fatias aparecem agrupadas por tipo de prêmio. A chance real de uma fatia é a probabilidade dela dividida pela soma das probabilidades de todas as fatias. Em “Alteração geral” você muda a quantidade ou a probabilidade de todas as fatias do grupo de uma vez."
        action={
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" loading={busy === "wheel"} disabled={!dirty} onClick={() => void saveWheel()}>
              Salvar roleta
            </Button>
          </div>
        }
      >
        {loading || !data ? (
          <AdminLoading rows={3} />
        ) : (
          <>
            <div className="mb-4 grid gap-2 rounded-xl border border-vetiver/8 bg-vetiver/[0.03] p-3 text-[0.72rem] text-mist sm:grid-cols-2 lg:grid-cols-4">
              <p>
                Prêmios secretos: <strong className="text-bark">{liveOdds.secreto}</strong>
              </p>
              <p>
                Seguidores, curtidas e views: <strong className="text-bark">{liveOdds.social}</strong>
              </p>
              <p>
                Jogue de novo: <strong className="text-bark">{liveOdds.jogarDeNovo}</strong>
              </p>
              <p>
                Perdeu a vez: <strong className="text-bark">{liveOdds.perdeu}</strong>
              </p>
            </div>

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[0.72rem] text-mist">
              <span>
                {slices.length} {slices.length === 1 ? "fatia" : "fatias"} · soma das probabilidades:{" "}
                <strong className="text-bark">
                  {totalWeight.toLocaleString("pt-BR", { maximumFractionDigits: 6 })}
                </strong>
                {dirty && <span className="ml-2 text-flame">Alterações não salvas</span>}
              </span>
              {slices.length > 1 && (
                <span>Aqui as fatias ficam agrupadas por tipo. Na roleta vale a ordem salva.</span>
              )}
            </div>

            {slices.length === 0 ? (
              <div className="mb-3">
                <Alert tone="warning">A roleta está vazia. Adicione pelo menos uma fatia e salve.</Alert>
              </div>
            ) : null}

            <div className="space-y-2.5">
              {groups.map((group) => {
                const draft = draftOf(group.kind);
                const amountValue = parseWeight(draft.amount);
                const weightValue = parseWeight(draft.weight);
                const totalValue = parseWeight(draft.total);
                const open = !!openGroups[group.kind];
                const bulkPanel = !!bulkOpen[group.kind];
                const groupChance = totalWeight > 0 ? group.weight / totalWeight : 0;
                return (
                  <div
                    key={group.kind}
                    className="rounded-xl border border-vetiver/8 bg-vetiver/[0.02] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{group.label}</p>
                        <p className="text-[0.68rem] font-semibold uppercase tracking-wider text-mist">
                          {group.items.length} {group.items.length === 1 ? "fatia" : "fatias"} · Chance do grupo:{" "}
                          <span className="text-bark">{formatSorteChance(groupChance)}</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Button size="sm" variant="ghost" onClick={() => toggleBulk(group.kind)}>
                          {bulkPanel ? "Fechar alteração geral" : "Alteração geral"}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => toggleGroup(group.kind)}>
                          {open ? "Recolher fatias" : "Ver fatias"}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => addSliceOfKind(group.kind)}>
                          + Fatia
                        </Button>
                      </div>
                    </div>

                    {bulkPanel && (
                      <div className="mt-3 rounded-lg border border-vetiver/10 bg-vetiver/[0.04] p-3">
                        <p className="mb-2 text-[0.68rem] font-semibold uppercase tracking-wider text-mist">
                          Alteração geral · vale para as {group.items.length} fatias de {group.label}
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {isSorteQuantityKind(group.kind) && (
                            <Field
                              label="Quantidade de cada fatia"
                              hint="Troca o valor e o nome do prêmio em todas."
                            >
                              <div className="flex gap-1.5">
                                <Input
                                  value={draft.amount}
                                  inputMode="numeric"
                                  placeholder="Ex.: 500"
                                  onChange={(event) => setDraft(group.kind, { amount: event.target.value })}
                                />
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={!Number.isFinite(amountValue) || amountValue <= 0}
                                  onClick={() => applyGroupAmount(group.kind)}
                                >
                                  Aplicar
                                </Button>
                              </div>
                            </Field>
                          )}
                          <Field label="Probabilidade de cada fatia (%)" hint="Coloca o mesmo número em todas.">
                            <div className="flex gap-1.5">
                              <Input
                                value={draft.weight}
                                inputMode="decimal"
                                placeholder="Ex.: 1"
                                onChange={(event) => setDraft(group.kind, { weight: event.target.value })}
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={!Number.isFinite(weightValue) || weightValue < 0}
                                onClick={() => applyGroupWeight(group.kind)}
                              >
                                Aplicar
                              </Button>
                            </div>
                          </Field>
                          <Field
                            label="Probabilidade total do grupo (%)"
                            hint="Divide o total igualmente entre as fatias."
                          >
                            <div className="flex gap-1.5">
                              <Input
                                value={draft.total}
                                inputMode="decimal"
                                placeholder="Ex.: 80"
                                onChange={(event) => setDraft(group.kind, { total: event.target.value })}
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={!Number.isFinite(totalValue) || totalValue < 0}
                                onClick={() => spreadGroupTotal(group.kind)}
                              >
                                Dividir
                              </Button>
                            </div>
                          </Field>
                        </div>
                      </div>
                    )}

                    {open && (
                      <ul className="mt-3 space-y-2">
                        {group.items.map(({ slice, index }) => {
                          const item = parsed[index];
                          const chance = totalWeight > 0 && item.valid ? item.weight / totalWeight : 0;
                          const firstOfGroup = group.items[0]?.index === index;
                          const lastOfGroup = group.items[group.items.length - 1]?.index === index;
                          return (
                            <li
                              key={slice.id || `new-${index}`}
                              className="rounded-lg border border-vetiver/8 bg-vetiver/[0.03] p-2.5"
                            >
                              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[0.68rem] font-semibold uppercase tracking-wider text-mist">
                                  Fatia {index + 1} · Chance:{" "}
                                  <span className="text-bark">{formatSorteChance(chance)}</span>
                                </p>
                                <div className="flex gap-1">
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm px-2"
                                    title="Mover para cima no grupo"
                                    aria-label={`Mover fatia ${index + 1} para cima`}
                                    disabled={firstOfGroup}
                                    onClick={() => moveSliceInGroup(index, -1)}
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm px-2"
                                    title="Mover para baixo no grupo"
                                    aria-label={`Mover fatia ${index + 1} para baixo`}
                                    disabled={lastOfGroup}
                                    onClick={() => moveSliceInGroup(index, 1)}
                                  >
                                    ↓
                                  </button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    loading={false}
                                    onClick={() => removeSlice(index)}
                                    title="Remover fatia"
                                  >
                                    Remover
                                  </Button>
                                </div>
                              </div>
                              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                                <Field label="Tipo">
                                  <Select
                                    value={slice.kind}
                                    onChange={(event) =>
                                      updateSlice(index, { kind: event.target.value as SortePrizeKind })
                                    }
                                  >
                                    {KIND_OPTIONS.map((option) => (
                                      <option key={option.value} value={option.value}>
                                        {option.label}
                                      </option>
                                    ))}
                                  </Select>
                                </Field>
                                <Field label="Nome do prêmio">
                                  <Input
                                    value={slice.label}
                                    maxLength={80}
                                    placeholder="Ex.: 500 seguidores"
                                    onChange={(event) => updateSlice(index, { label: event.target.value })}
                                  />
                                </Field>
                                <Field label="Nome curto (na roda)">
                                  <Input
                                    value={slice.short}
                                    maxLength={24}
                                    placeholder="Ex.: 500 seg."
                                    onChange={(event) => updateSlice(index, { short: event.target.value })}
                                  />
                                </Field>
                                {isSorteQuantityKind(slice.kind) ? (
                                  <Field label="Quantidade">
                                    <Input
                                      value={slice.amount}
                                      inputMode="numeric"
                                      placeholder="Ex.: 500"
                                      onChange={(event) => updateSlice(index, { amount: event.target.value })}
                                    />
                                  </Field>
                                ) : (
                                  <div className="hidden lg:block" aria-hidden="true" />
                                )}
                                <Field
                                  label="Probabilidade (%)"
                                  hint={item.valid ? `Chance: ${formatSorteChance(chance)}` : "Número inválido"}
                                  error={!item.valid ? "Use um número maior ou igual a zero." : null}
                                >
                                  <Input
                                    value={slice.weight}
                                    inputMode="decimal"
                                    placeholder="Ex.: 1 ou 0,0001"
                                    onChange={(event) => updateSlice(index, { weight: event.target.value })}
                                  />
                                </Field>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-4 flex justify-end">
              <Button loading={busy === "wheel"} disabled={!dirty} onClick={() => void saveWheel()}>
                Salvar roleta
              </Button>
            </div>
          </>
        )}
      </AdminSection>

      <AdminSection
        title="Definição dos 3 prêmios secretos"
        description="O texto aparece para quem ganhar um prêmio secreto (fatias secret-1, secret-2 e secret-3). A roleta continua mostrando apenas “SECRETO”."
        action={
          <Button size="sm" loading={busy === "secrets"} onClick={() => void saveSecrets()}>
            Salvar prêmios
          </Button>
        }
      >
        <div className="grid gap-4 md:grid-cols-3">
          {secret.map((item, index) => (
            <div key={item.slot} className="rounded-xl border border-vetiver/10 bg-vetiver/[0.03] p-3.5">
              <p className="mb-2 text-[0.68rem] font-semibold uppercase tracking-wider text-mist">
                Prêmio secreto {item.slot}
              </p>
              <Field label="Nome do prêmio" htmlFor={`secret-label-${item.slot}`}>
                <Input
                  id={`secret-label-${item.slot}`}
                  value={item.label}
                  maxLength={120}
                  placeholder="Ex.: 1.000 seguidores"
                  onChange={(event) => {
                    const value = event.target.value;
                    setSecret((prev) => prev.map((entry, i) => (i === index ? { ...entry, label: value } : entry)));
                  }}
                />
              </Field>
              <div className="mt-2">
                <Field label="Descrição (opcional)" htmlFor={`secret-desc-${item.slot}`}>
                  <Textarea
                    id={`secret-desc-${item.slot}`}
                    rows={2}
                    value={item.description}
                    maxLength={500}
                    placeholder="Como o prêmio é entregue."
                    onChange={(event) => {
                      const value = event.target.value;
                      setSecret((prev) =>
                        prev.map((entry, i) => (i === index ? { ...entry, description: value } : entry)),
                      );
                    }}
                  />
                </Field>
              </div>
            </div>
          ))}
        </div>
        {!secret.some((item) => item.label) && (
          <div className="mt-3">
            <Alert tone="info">
              Enquanto um prêmio secreto não tem nome, o ganhador vê apenas “Prêmio secreto” e o atendimento combina a
              entrega.
            </Alert>
          </div>
        )}
      </AdminSection>

      <AdminSection
        title="Giros premiados"
        description="Marque como entregue depois de concluir a entrega ou exclua o giro."
        action={
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((item) => (
              <button
                key={item.value}
                onClick={() => setFilter(item.value)}
                className={`rounded-full border px-3 py-1 text-[0.68rem] font-semibold transition ${
                  filter === item.value
                    ? "border-vetiver/30 bg-vetiver/15 text-bark"
                    : "border-vetiver/10 bg-vetiver/5 text-mist hover:text-bark"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        }
      >
        {loading || !data ? (
          <AdminLoading rows={4} />
        ) : spins.length === 0 ? (
          <p className="py-8 text-center text-xs text-mist">
            {filter === "all" ? "Nenhum giro premiado ainda." : "Nenhum giro com este status."}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {spins.map((spin) => (
              <li
                key={spin.id}
                className="rounded-xl border border-vetiver/8 bg-vetiver/[0.02] p-3.5 sm:flex sm:items-start sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">{spin.label}</p>
                    <span className={STATUS_TONE[spin.status] ?? "chip"}>{spin.statusLabel}</span>
                  </div>
                  <p className="mt-1 text-[0.72rem] text-mist">
                    {spin.userName} · {spin.userEmail}
                    {spin.userInstagram ? ` · @${spin.userInstagram}` : ""}
                  </p>
                  <p className="mt-0.5 text-[0.68rem] text-bark/40">
                    Giro em {dateTimeBR(spin.createdAt)}
                    {spin.fulfilledAt ? ` · Entregue em ${dateTimeBR(spin.fulfilledAt)}` : ""}
                  </p>
                  {spin.note && <p className="mt-1 text-[0.7rem] text-mist">Obs.: {spin.note}</p>}
                </div>
                <div className="mt-3 flex shrink-0 flex-wrap gap-1.5 sm:mt-0">
                  {spin.status !== "delivered" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === `${spin.id}-delivered`}
                      onClick={() => void setSpinStatus(spin, "delivered")}
                    >
                      Marcar entregue
                    </Button>
                  )}
                  {spin.status !== "pending" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === `${spin.id}-pending`}
                      onClick={() => void setSpinStatus(spin, "pending")}
                    >
                      Reabrir
                    </Button>
                  )}
                  {spin.status !== "cancelled" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === `${spin.id}-cancelled`}
                      onClick={() => void setSpinStatus(spin, "cancelled")}
                    >
                      Cancelar
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busy === `delete-${spin.id}`}
                    onClick={() =>
                      setSpinToDelete({ id: spin.id, label: spin.label, who: `${spin.userName} · ${spin.userEmail}` })
                    }
                  >
                    Excluir
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </AdminSection>

      <AdminSection
        title="Histórico de todos os giros"
        description="Inclui “Perdeu a vez” e “Jogue de novo”. Excluir um giro apaga o registro do histórico; os créditos já gastos não voltam."
      >
        {loading || !data ? (
          <AdminLoading rows={4} />
        ) : (data.recentSpins?.length ?? 0) === 0 ? (
          <p className="py-8 text-center text-xs text-mist">Nenhum giro registrado ainda.</p>
        ) : (
          <ul className="space-y-2">
            {data.recentSpins.map((spin) => (
              <li
                key={spin.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-vetiver/8 bg-vetiver/[0.02] px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-[0.78rem] font-semibold">
                    {spin.label}{" "}
                    <span className="ml-1 text-[0.62rem] font-medium uppercase tracking-wider text-mist">
                      {SORTE_KIND_LABELS[spin.kind as SortePrizeKind] ?? spin.kind}
                    </span>
                  </p>
                  <p className="mt-0.5 text-[0.68rem] text-mist">
                    {spin.userName} · {spin.userEmail} · {dateTimeBR(spin.createdAt)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busy === `delete-${spin.id}`}
                  onClick={() =>
                    setSpinToDelete({ id: spin.id, label: spin.label, who: `${spin.userName} · ${spin.userEmail}` })
                  }
                >
                  Excluir
                </Button>
              </li>
            ))}
          </ul>
        )}
      </AdminSection>

      <ConfirmAction
        open={!!spinToDelete}
        title="Excluir giro"
        question={`Excluir o giro “${spinToDelete?.label ?? ""}” de ${spinToDelete?.who ?? ""}?`}
        consequences={[
          "O registro do giro sai do histórico do jogador e do painel.",
          "Os créditos gastos no giro não voltam para a conta.",
          "Esta ação não pode ser desfeita.",
        ]}
        confirmLabel="Excluir giro"
        onClose={() => {
          if (!busy) setSpinToDelete(null);
        }}
        onConfirm={async () => {
          await deleteSpin();
        }}
      />
    </div>
  );
}
