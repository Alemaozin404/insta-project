import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const PARTICLES = Array.from({ length: 36 }, (_, i) => ({
  id: i,
  x: (i * 37) % 100,
  y: (i * 61) % 100,
  size: 2 + (i % 4),
  delay: (i * 0.17) % 3,
  dur: 3 + (i % 5),
}));

export default function LoadingPage() {
  const navigate = useNavigate();
  const [progress, setProgress] = useState(0);
  const [count, setCount] = useState(3);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const start = performance.now();
    const duration = 3000;
    let raf = 0;
    const tick = (now: number) => {
      const elapsed = now - start;
      const p = Math.min(1, elapsed / duration);
      setProgress(p * 100);
      const remaining = Math.ceil((duration - elapsed) / 1000);
      setCount(Math.max(0, remaining));
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setLeaving(true);
        window.setTimeout(() => navigate("/"), 420);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [navigate]);

  const letters = "postsallay".split("");

  return (
    <div
      className={`cf-load ${leaving ? "cf-load-leaving" : ""}`}
      role="status"
      aria-live="polite"
      aria-label="Carregando postsallay"
    >
      <style>{`
        .cf-load {
          position: fixed; inset: 0; z-index: 9999;
          display: flex; align-items: center; justify-content: center;
          background: radial-gradient(120% 80% at 50% 0%, #1a0d33 0%, #090711 55%, #05030a 100%);
          overflow: hidden;
          color: #fff;
          font-family: "Cinzel", ui-serif, Georgia, serif;
        }
        .cf-load::before {
          content: ""; position: absolute; inset: 0; z-index: 0;
          background:
            radial-gradient(40rem 24rem at 15% 20%, rgba(129,46,255,0.35), transparent 60%),
            radial-gradient(34rem 22rem at 85% 15%, rgba(241,47,155,0.32), transparent 60%),
            radial-gradient(46rem 28rem at 50% 110%, rgba(255,123,53,0.18), transparent 65%);
          animation: cfBg 6s ease-in-out infinite alternate;
        }
        .cf-load::after {
          content: ""; position: absolute; inset: 0; z-index: 1; pointer-events: none;
          background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.18 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>");
          opacity: 0.35; mix-blend-mode: overlay;
          animation: cfGrain 0.4s steps(2) infinite;
        }
        .cf-beam {
          position: absolute; z-index: 2; pointer-events: none;
          width: 140vmax; height: 140vmax; top: 50%; left: 50%;
          transform: translate(-50%,-50%);
          background: conic-gradient(from 0deg, transparent 0deg, rgba(129,46,255,0.18) 40deg, transparent 80deg, rgba(241,47,155,0.16) 180deg, transparent 220deg, rgba(255,123,53,0.12) 300deg, transparent 340deg);
          filter: blur(40px);
          animation: cfSpin 12s linear infinite;
          opacity: 0.7;
        }
        .cf-strips { position: absolute; inset: 0; z-index: 3; pointer-events: none; }
        .cf-strip {
          position: absolute; top: 0; bottom: 0; width: 46px;
          background: linear-gradient(180deg, rgba(255,255,255,0.04), rgba(255,255,255,0.01));
          border-inline: 1px solid rgba(255,255,255,0.06);
        }
        .cf-strip::before {
          content: ""; position: absolute; inset: 0;
          background: repeating-linear-gradient(180deg, transparent 0 18px, rgba(255,255,255,0.18) 18px 22px, transparent 22px 40px);
          opacity: 0.5;
        }
        .cf-strip-left { left: 0; }
        .cf-strip-right { right: 0; }
        .cf-particle {
          position: absolute; z-index: 4; border-radius: 999px;
          background: radial-gradient(circle, rgba(255,255,255,0.9), rgba(129,46,255,0.4) 40%, transparent 70%);
          filter: blur(0.5px);
          animation: cfFloat var(--dur) ease-in-out var(--delay) infinite;
          opacity: 0.7;
        }
        .cf-center {
          position: relative; z-index: 10; text-align: center; padding: 0 1.5rem;
        }
        .cf-logo {
          display: flex; gap: 0.12em; justify-content: center; flex-wrap: wrap;
          font-size: clamp(3rem, 12vw, 7.5rem); font-weight: 800;
          letter-spacing: -0.04em; line-height: 0.9;
          background: linear-gradient(100deg, #ffffff 0%, #c9a7ff 35%, #f12f9b 70%, #ff7b35 100%);
          background-size: 220% 100%;
          -webkit-background-clip: text; background-clip: text; color: transparent;
          filter: drop-shadow(0 0 40px rgba(241,47,155,0.45));
          animation: cfGradient 4s ease-in-out infinite;
        }
        .cf-logo span {
          display: inline-block; opacity: 0; transform: translateY(40px) rotateX(90deg);
          animation: cfLetter 0.7s cubic-bezier(0.22,0.61,0.36,1) forwards;
        }
        .cf-tag {
          margin-top: 1.1rem; font-size: 0.72rem; letter-spacing: 0.32em;
          text-transform: uppercase; color: rgba(255,255,255,0.62);
          animation: cfFade 0.8s 0.9s ease both;
        }
        .cf-clapper {
          margin: 1.6rem auto 0; width: 72px; height: 72px; border-radius: 18px;
          border: 1px solid rgba(255,255,255,0.14);
          background: linear-gradient(160deg, rgba(129,46,255,0.25), rgba(241,47,155,0.12));
          backdrop-filter: blur(10px);
          display: grid; place-items: center;
          animation: cfPulse 1.6s ease-in-out infinite;
          box-shadow: 0 0 40px -10px rgba(241,47,155,0.7);
        }
        .cf-clapper svg { width: 34px; height: 34px; }
        .cf-progress-wrap {
          margin-top: 2rem; width: min(360px, 78vw); margin-inline: auto;
        }
        .cf-progress-bar {
          height: 4px; border-radius: 999px; overflow: hidden;
          background: rgba(255,255,255,0.08);
          border: 1px solid rgba(255,255,255,0.08);
        }
        .cf-progress-fill {
          height: 100%; border-radius: 999px;
          background: linear-gradient(90deg, #812eff, #f12f9b, #ff7b35);
          box-shadow: 0 0 18px 1px rgba(241,47,155,0.7);
          transition: width 0.12s linear;
          position: relative;
        }
        .cf-progress-fill::after {
          content: ""; position: absolute; inset: 0;
          background: linear-gradient(90deg, transparent, rgba(255,255,255,0.6), transparent);
          animation: cfShimmer 1.2s linear infinite;
        }
        .cf-progress-meta {
          margin-top: 0.7rem; display: flex; justify-content: space-between;
          font-size: 0.68rem; letter-spacing: 0.18em; text-transform: uppercase;
          color: rgba(255,255,255,0.55);
        }
        .cf-count {
          position: absolute; bottom: 2.2rem; left: 50%; transform: translateX(-50%);
          font-size: 0.7rem; letter-spacing: 0.28em; text-transform: uppercase;
          color: rgba(255,255,255,0.4);
        }
        .cf-count strong {
          font-size: 1.6rem; font-weight: 800; color: #fff; margin-inline: 0.4rem;
          font-variant-numeric: tabular-nums;
        }
        .cf-load-leaving { animation: cfFadeOut 0.42s ease forwards; }
        @keyframes cfBg { 0% { transform: scale(1); } 100% { transform: scale(1.08); } }
        @keyframes cfGrain { 0% { transform: translate(0,0); } 100% { transform: translate(-4%, -3%); } }
        @keyframes cfSpin { to { transform: translate(-50%,-50%) rotate(360deg); } }
        @keyframes cfFloat {
          0%,100% { transform: translate3d(0,0,0); opacity: 0.5; }
          50% { transform: translate3d(0,-24px,0); opacity: 0.9; }
        }
        @keyframes cfGradient { 0%,100% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } }
        @keyframes cfLetter { to { opacity: 1; transform: none; } }
        @keyframes cfFade { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
        @keyframes cfPulse {
          0%,100% { transform: scale(1); box-shadow: 0 0 40px -10px rgba(241,47,155,0.7); }
          50% { transform: scale(1.06); box-shadow: 0 0 60px -8px rgba(129,46,255,0.9); }
        }
        @keyframes cfShimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(100%); } }
        @keyframes cfFadeOut { to { opacity: 0; } }
        @media (prefers-reduced-motion: reduce) {
          .cf-load *, .cf-load *::before, .cf-load *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; }
        }
      `}</style>

      <div className="cf-beam" />
      <div className="cf-strips">
        <div className="cf-strip cf-strip-left" />
        <div className="cf-strip cf-strip-right" />
      </div>

      {PARTICLES.map((p) => (
        <span
          key={p.id}
          className="cf-particle"
          style={{
            left: `${p.x}%`,
            top: `${p.y}%`,
            width: `${p.size}px`,
            height: `${p.size}px`,
            // @ts-ignore
            ["--delay" as any]: `${p.delay}s`,
            ["--dur" as any]: `${p.dur}s`,
          }}
        />
      ))}

      <div className="cf-center">
        <div className="cf-logo" aria-hidden="true">
          {letters.map((l, i) => (
            <span key={i} style={{ animationDelay: `${0.08 + i * 0.09}s` }}>
              {l}
            </span>
          ))}
        </div>
        <div className="cf-tag">Preparando a sessão cinematográfica</div>

        <div className="cf-clapper" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 8h16M4 8l2-4h4l-2 4M10 8l2-4h4l-2 4M16 8l2-4h2" />
            <rect x="4" y="8" width="16" height="12" rx="2" />
            <path d="M9 12l5 3-5 3z" fill="currentColor" stroke="none" />
          </svg>
        </div>

        <div className="cf-progress-wrap">
          <div className="cf-progress-bar">
            <div className="cf-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className="cf-progress-meta">
            <span>Carregando</span>
            <span>{Math.round(progress)}%</span>
          </div>
        </div>
      </div>

      <div className="cf-count">
        Entrando em <strong>{count}</strong> s
      </div>
    </div>
  );
}