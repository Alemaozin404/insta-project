import { useEffect, useState } from "react";
import { dateBR, money } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Skeleton } from "@/components/ui";
import { umeeApi } from "./api";
import type { ReceivedCoupon, ReceivedCoupons } from "./types";

const STATUS_LABEL: Record<ReceivedCoupon["status"], string> = {
  available: "disponível",
  redeemed: "resgatado",
  expired: "expirado",
  suspended: "suspenso",
  canceled: "cancelado",
};

const STATUS_CLASS: Record<ReceivedCoupon["status"], string> = {
  available: "chip chip-green",
  redeemed: "chip chip-muted",
  expired: "chip chip-muted",
  suspended: "chip chip-flame",
  canceled: "chip chip-muted",
};

const RARITY_CLASS: Record<string, string> = {
  epico: "chip chip-flame",
  raro: "chip chip-violet",
  comum: "chip chip-muted",
};

function benefitLabel(coupon: ReceivedCoupon): string {
  if (coupon.benefitType === "special" && coupon.specialBenefit) return coupon.specialBenefit;
  return coupon.type === "percent" ? `${coupon.value}% de desconto` : `${money(coupon.value)} de desconto`;
}

function CopyButton({ code }: { code: string }) {
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  return (
    <button
      className="btn btn-ghost btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          setState("copied");
          window.setTimeout(() => setState("idle"), 1800);
        } catch {
          setState("error");
          window.setTimeout(() => setState("idle"), 2400);
        }
      }}
    >
      <Icon name={state === "copied" ? "check" : "copy"} className="h-3.5 w-3.5" />
      {state === "copied" ? "Copiado" : state === "error" ? "Selecione o código" : "Copiar"}
    </button>
  );
}

export function UmeeCoupons() {
  const [data, setData] = useState<ReceivedCoupons | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    umeeApi
      .receivedCoupons()
      .then((next) => {
        if (active) setData(next);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Não foi possível carregar os cupons.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) return <Skeleton className="h-40 w-full rounded-2xl" />;

  return (
    <section className="mt-6">
      <div className="mb-3">
        <h2 className="font-display text-lg font-bold">Cupons recebidos</h2>
        <p className="text-[0.7rem] text-mist">
          Benefícios liberados pela administração. Você só consulta e usa o código — não edita desconto, validade ou condições.
        </p>
      </div>

      {error ? (
        <p className="card px-4 py-5 text-xs text-mist">{error}</p>
      ) : !data || data.coupons.length === 0 ? (
        <p className="card px-4 py-6 text-center text-xs text-mist">
          Nenhum cupom recebido. Cupons são distribuídos pelo administrador ou liberados a cada 10 níveis alcançados.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.coupons.map((coupon) => (
            <div key={coupon.grantId} className="card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={STATUS_CLASS[coupon.status]}>{STATUS_LABEL[coupon.status]}</span>
                {coupon.rarity && (
                  <span className={`chip ${RARITY_CLASS[coupon.rarity] ?? "chip-muted"}`}>{coupon.rarity}</span>
                )}
                {coupon.requiresApproval && <span className="chip chip-flame">aprovação</span>}
                <span className="ml-auto text-[0.62rem] uppercase tracking-wider text-bark/35">
                  {coupon.type === "percent" ? "percentual" : "valor fixo"}
                </span>
              </div>
              <p className="mt-2 font-display text-sm font-bold">{coupon.name}</p>
              <p className="text-xs text-bark/85">{benefitLabel(coupon)}</p>
              {coupon.description && <p className="mt-1 text-[0.7rem] leading-relaxed text-mist">{coupon.description}</p>}

              <div className="mt-3 rounded-xl border border-dashed border-violet/40 bg-violet/10 px-3 py-2 text-center">
                <p className="font-display text-lg font-extrabold tracking-[0.2em]">{coupon.code}</p>
                <p className="text-[0.6rem] text-mist">
                  código de uso · limite de {coupon.maxUsesPerUser} por pessoa
                </p>
              </div>

              <ul className="mt-2 space-y-0.5 text-[0.66rem] text-mist">
                <li>
                  Validade: {coupon.startsAt ? dateBR(coupon.startsAt) : "sem início"} até{" "}
                  {coupon.endsAt ? dateBR(coupon.endsAt) : "sem fim"}
                </li>
                {coupon.minPurchaseCents > 0 && <li>Pedido mínimo de {money(coupon.minPurchaseCents)}</li>}
                {coupon.redeemedAt && <li>Resgatado em {dateBR(coupon.redeemedAt)}</li>}
              </ul>

              <div className="mt-3 flex items-center justify-between gap-2">
                <CopyButton code={coupon.code} />
                <p className="text-[0.62rem] text-mist">Identificador {coupon.grantId.slice(0, 8)}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {data?.history && data.history.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-[0.62rem] uppercase tracking-wider text-bark/45">Histórico de resgates</p>
          <ul className="divide-y divide-white/8 rounded-2xl border border-vetiver/10 bg-vetiver/[0.02]">
            {data.history.map((entry, index) => (
              <li key={`${entry.at}-${index}`} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs">
                    {entry.code}
                    {entry.orderCode ? ` · pedido ${entry.orderCode}` : ""}
                  </p>
                  <p className="text-[0.62rem] text-mist">{dateBR(entry.at)}</p>
                </div>
                <span className="chip chip-violet">−{money(entry.discountCents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
