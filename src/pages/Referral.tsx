import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import { saveReferral, saveReferralAffiliate } from "@/lib/referral";
import { Alert, Button, Skeleton } from "@/components/ui";

/** Link do colaborador: guarda o cupom e abre o catálogo. */
export default function Referral() {
  const { code } = useParams();
  const navigate = useNavigate();

  useEffect(() => {
    saveReferral(code);
    navigate("/catalogo", { replace: true });
  }, [code, navigate]);

  return (
    <div className="container-x py-24 text-center text-sm text-mist">Abrindo o catálogo…</div>
  );
}

type RefInfo = {
  ok: boolean;
  kind?: string;
  code?: string;
  couponCode?: string;
  affiliateCode?: string;
  affiliateName?: string | null;
  collaboratorName?: string | null;
  discountLabel?: string;
  error?: string | null;
};

/** Link do afiliado (/a/CODIGO): guarda o cupom e o afiliado, abre o catálogo. */
export function AffiliateReferral() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api<RefInfo>(`/ref/${encodeURIComponent(code ?? "")}`);
        if (cancelled) return;
        if (data.ok && data.couponCode) {
          saveReferral(data.couponCode);
          if (data.kind === "affiliate" && data.affiliateCode) saveReferralAffiliate(data.affiliateCode);
          navigate("/catalogo", { replace: true });
          return;
        }
        setError(data.error || "Este link de afiliado não está ativo.");
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Não foi possível abrir o link.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, navigate]);

  if (error) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md text-center">
          <h1 className="display text-2xl">Link indisponível</h1>
          <p className="mt-3 text-sm text-mist">{error}</p>
          <Link to="/catalogo" className="btn btn-primary mt-6">
            Ir para o catálogo
          </Link>
        </div>
      </div>
    );
  }

  return <div className="container-x py-24 text-center text-sm text-mist">Abrindo o catálogo…</div>;
}

/** Link único do colaborador (/afiliado/CODIGO): convida a conta a ser afiliada. */
export function AffiliateJoin() {
  const { code } = useParams();
  const { boot, loading } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const [info, setInfo] = useState<RefInfo | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<RefInfo>(`/ref/${encodeURIComponent(code ?? "")}`)
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch((err) => {
        if (!cancelled) setInfo({ ok: false, error: err instanceof ApiError ? err.message : "Link inválido." });
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  const join = async () => {
    const joinCode = info?.couponCode || info?.code || code || "";
    if (!joinCode) return;
    setJoining(true);
    try {
      await api("/affiliate/join", { method: "POST", body: { code: joinCode } });
      toast("Pronto! Você agora é afiliado e já pode divulgar seu link.", "success");
      navigate("/conta#afiliado");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível virar afiliado.", "error");
    } finally {
      setJoining(false);
    }
  };

  if (loading || !info) {
    return (
      <div className="container-x py-14">
        <Skeleton className="mx-auto h-64 max-w-xl rounded-3xl" />
      </div>
    );
  }

  if (!info.ok || !info.collaboratorName) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md text-center">
          <h1 className="display text-2xl">Convite indisponível</h1>
          <p className="mt-3 text-sm text-mist">{info.error || "Este link de afiliado não está ativo."}</p>
          <Link to="/catalogo" className="btn btn-primary mt-6">
            Ir para o catálogo
          </Link>
        </div>
      </div>
    );
  }

  const next = `/afiliado/${encodeURIComponent(code ?? "")}`;

  return (
    <div className="container-x py-14 sm:py-20">
      <div className="card mx-auto max-w-xl p-6 sm:p-8">
        <p className="eyebrow mb-2">Programa de afiliados</p>
        <h1 className="font-display text-2xl font-bold">
          Seja afiliado de {info.collaboratorName}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-mist">
          Divulgue seu link, aplique o cupom <strong className="text-white">{info.couponCode}</strong> ({info.discountLabel} de
          desconto) e receba 5% do lucro do colaborador nas vendas que você gerar.
        </p>

        {!boot?.user ? (
          <div className="mt-6 space-y-3">
            <Alert tone="info">Entre na sua conta ou crie uma para se afiliar.</Alert>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Link to={`/entrar?next=${encodeURIComponent(next)}`} className="btn btn-primary flex-1">
                Entrar
              </Link>
              <Link to={`/criar-conta?next=${encodeURIComponent(next)}`} className="btn btn-ghost flex-1">
                Criar conta
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-6">
            <p className="text-[0.75rem] text-mist">
              Você vai entrar com a conta <strong className="text-white">{boot.user.email}</strong>.
            </p>
            <Button className="mt-4" block loading={joining} icon="users" onClick={() => void join()}>
              Quero ser afiliado
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
