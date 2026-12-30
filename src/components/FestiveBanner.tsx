import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  applyFestiveTheme,
  resolveFestiveEvent,
  type FestiveEvent,
} from "@/lib/festive";

/**
 * Mantém o tema comemorativo ligado ao longo do dia. Fica na raiz do app para
 * valer também nas páginas de administração.
 */
export function FestiveTheme() {
  useEffect(() => {
    const sync = () => applyFestiveTheme(resolveFestiveEvent());
    sync();
    const id = window.setInterval(sync, 60 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);
  return null;
}

/** Faixa fina no topo do site durante um evento comemorativo. */
export default function FestiveBanner() {
  const [event, setEvent] = useState<FestiveEvent | null>(null);
  const location = useLocation();

  useEffect(() => {
    const sync = () => {
      const next = resolveFestiveEvent();
      setEvent(next);
      applyFestiveTheme(next);
    };
    sync();
    const id = window.setInterval(sync, 60 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [location.search]);

  if (!event) return null;

  return (
    <div className="festive-bar" role="status">
      <span className="festive-bar-emoji" aria-hidden="true">
        {event.emoji}
      </span>
      <span>
        <strong>Especial de {event.name}</strong> · {event.greeting}
      </span>
      <span className="festive-bar-dates">
        {event.preview ? "prévia do tema" : `de ${event.rangeLabel}`}
      </span>
      <Link to="/eventos/regulamento" className="festive-bar-link">
        Regulamento
      </Link>
    </div>
  );
}
