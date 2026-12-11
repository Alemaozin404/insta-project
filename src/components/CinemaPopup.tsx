import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { dateBR } from "@/lib/api";
import type { Popup } from "@/lib/types";
import { Icon } from "./icons";
import { Button } from "./ui";

type Props = {
  popup: Popup;
  onClose: () => void;
  onGo: () => void;
};

export function CinemaPopup({ popup, onClose, onGo }: Props) {
  const [visible, setVisible] = useState(true);
  const [closing, setClosing] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") requestClose();
    };
    document.addEventListener("keydown", onKey);
    const { body } = document;
    const prev = body.style.overflow;
    body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      body.style.overflow = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (visible) panelRef.current?.focus({ preventScroll: true });
  }, [visible]);

  function requestClose() {
    if (closing) return;
    setClosing(true);
    window.setTimeout(() => setVisible(false), 420);
  }

  function handleGo() {
    requestClose();
    window.setTimeout(onGo, 380);
  }

  if (!visible) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="cinema-popup-root" data-closing={closing ? "true" : "false"} role="dialog" aria-modal="true" aria-label={popup.title}>
      {/* backdrop with liquid blobs */}
      <div className="cinema-popup-backdrop" onClick={requestClose} aria-hidden="true">
        <span className="cinema-blob cinema-blob-1" />
        <span className="cinema-blob cinema-blob-2" />
        <span className="cinema-blob cinema-blob-3" />
        <span className="cinema-grain" />
      </div>

      <div className="cinema-popup-stage">
        <div ref={panelRef} tabIndex={-1} className="cinema-popup-panel">
          {/* liquid rim glow */}
          <div className="cinema-rim" aria-hidden="true" />

          {/* top cinematic bar */}
          <div className="cinema-topbar">
            <div className="cinema-topbar-left">
              <span className="cinema-pulse-dot" />
              <span className="cinema-eyebrow">postsallay · EVENTO ESPECIAL</span>
            </div>
            <button
              type="button"
              onClick={requestClose}
              className="cinema-close"
              aria-label="Fechar"
            >
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>

          {/* image / poster area */}
          {popup.imageUrl && (
            <div className="cinema-poster">
              <img src={popup.imageUrl} alt="" className="cinema-poster-img" />
              <div className="cinema-poster-scrim" />
              <div className="cinema-poster-glow" />
            </div>
          )}

          {/* content */}
          <div className="cinema-content">
            <h2 className="cinema-title">{popup.title}</h2>
            {popup.description && <p className="cinema-desc">{popup.description}</p>}

            {popup.endsAt && (
              <div className="cinema-countdown">
                <Icon name="clock" className="h-3.5 w-3.5" />
                <span>Válido até {dateBR(popup.endsAt)}</span>
              </div>
            )}

            <div className="cinema-actions">
              {popup.ctaLabel && (
                <button type="button" onClick={handleGo} className="cinema-cta">
                  <span className="cinema-cta-liquid" aria-hidden="true" />
                  <span className="cinema-cta-shine" aria-hidden="true" />
                  <span className="cinema-cta-label">
                    {popup.ctaLabel}
                    <Icon name="arrowRight" className="h-4 w-4" />
                  </span>
                </button>
              )}
              <button type="button" onClick={requestClose} className="cinema-skip">
                Agora não
              </button>
            </div>
          </div>

          {/* bottom film strip */}
          <div className="cinema-filmstrip" aria-hidden="true">
            {Array.from({ length: 14 }).map((_, i) => (
              <span key={i} className="cinema-filmhole" />
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
