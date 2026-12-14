import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { saveReferral } from "@/lib/referral";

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
