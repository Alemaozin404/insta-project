import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { useApp } from "@/lib/store";
import { Skeleton } from "@/components/ui";

export default function Legal() {
  const { boot } = useApp();
  const { pathname } = useLocation();
  const isPrivacy = pathname.includes("privacidade");
  const isRules = pathname.includes("regras");

  useEffect(() => {
    if (boot) {
      const label = isRules ? "Regras e restrições" : isPrivacy ? "Privacidade" : "Termos de uso";
      document.title = `${label} · ${boot.settings.platformName}`;
    }
  }, [boot, isPrivacy, isRules]);

  if (!boot) {
    return (
      <div className="container-x py-16">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-6 h-64 w-full" />
      </div>
    );
  }

  const title = isRules
    ? boot.settings.rulesTitle || "Regras e restrições"
    : isPrivacy
      ? "Política de privacidade"
      : "Termos de uso";
  const text = isRules ? boot.settings.rulesText : isPrivacy ? boot.settings.privacy : boot.settings.terms;
  const otherLinks = isRules
    ? [
        { to: "/termos", label: "Ler termos de uso" },
        { to: "/privacidade", label: "Ler política de privacidade" },
      ]
    : isPrivacy
      ? [
          { to: "/termos", label: "Ler termos de uso" },
          { to: "/regras", label: "Ler regras e restrições" },
        ]
      : [
          { to: "/privacidade", label: "Ler política de privacidade" },
          { to: "/regras", label: "Ler regras e restrições" },
        ];

  return (
    <div className="container-x py-12 sm:py-16">
      <div className="mx-auto max-w-2xl">
        <p className="eyebrow mb-3">Institucional</p>
        <h1 className="display text-3xl sm:text-4xl">{title}</h1>
        <div className="prose-cine mt-8 space-y-4 text-sm">
          {text?.trim() ? (
            text.split(/\n{2,}/).map((paragraph, i) => <p key={i}>{paragraph}</p>)
          ) : (
            <p>Nenhuma regra cadastrada até o momento.</p>
          )}
        </div>
        <div className="mt-10 flex flex-wrap gap-2">
          {otherLinks.map((link) => (
            <Link key={link.to} to={link.to} className="btn btn-ghost btn-sm">
              {link.label}
            </Link>
          ))}
          <a href={`mailto:${boot.settings.supportEmail}`} className="btn btn-ghost btn-sm">
            Falar com o suporte
          </a>
        </div>
      </div>
    </div>
  );
}
