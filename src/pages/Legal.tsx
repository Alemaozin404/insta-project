import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { useApp } from "@/lib/store";
import { Skeleton } from "@/components/ui";

export default function Legal() {
  const { boot } = useApp();
  const { pathname } = useLocation();
  const isPrivacy = pathname.includes("privacidade");

  useEffect(() => {
    if (boot) document.title = `${isPrivacy ? "Privacidade" : "Termos de uso"} · ${boot.settings.platformName}`;
  }, [boot, isPrivacy]);

  if (!boot) {
    return (
      <div className="container-x py-16">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-6 h-64 w-full" />
      </div>
    );
  }

  const text = isPrivacy ? boot.settings.privacy : boot.settings.terms;

  return (
    <div className="container-x py-12 sm:py-16">
      <div className="mx-auto max-w-2xl">
        <p className="eyebrow mb-3">Institucional</p>
        <h1 className="display text-3xl sm:text-4xl">
          {isPrivacy ? "Política de privacidade" : "Termos de uso"}
        </h1>
        <div className="prose-cine mt-8 space-y-4 text-sm">
          {text.split(/\n{2,}/).map((paragraph, i) => (
            <p key={i}>{paragraph}</p>
          ))}
        </div>
        <div className="mt-10 flex flex-wrap gap-2">
          <Link to={isPrivacy ? "/termos" : "/privacidade"} className="btn btn-ghost btn-sm">
            {isPrivacy ? "Ler termos de uso" : "Ler política de privacidade"}
          </Link>
          <a href={`mailto:${boot.settings.supportEmail}`} className="btn btn-ghost btn-sm">
            Falar com o suporte
          </a>
        </div>
      </div>
    </div>
  );
}
