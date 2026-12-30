import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const STORAGE_KEY = "postsallay_cookie_notice_v1";

/** Aviso de cookies. Só usamos cookie essencial de sessão, então não bloqueia o site. */
export default function CookieNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      setVisible(!localStorage.getItem(STORAGE_KEY));
    } catch {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      /* navegador sem armazenamento */
    }
    setVisible(false);
  };

  return (
    <aside
      aria-label="Aviso de cookies"
      className="cookie-notice fixed bottom-4 left-4 right-4 z-50 sm:bottom-6 sm:left-6 sm:right-auto sm:w-[24rem]"
    >
      <div className="rounded-2xl border border-vetiver/15 bg-paper-2 p-4 shadow-[0_20px_60px_-20px_rgba(0,0,0,.45)]">
        <p className="text-[0.72rem] leading-relaxed text-bark/85">
          Usamos apenas cookies necessários para login e segurança. Não usamos cookies de terceiros para anúncios.{" "}
          <Link to="/cookies" className="font-semibold text-bark underline">
            Política de cookies
          </Link>
          .
        </p>
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={dismiss} className="btn btn-primary btn-sm">
            Entendi
          </button>
        </div>
      </div>
    </aside>
  );
}
