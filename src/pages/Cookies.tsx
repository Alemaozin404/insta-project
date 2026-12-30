import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useApp } from "@/lib/store";

export default function Cookies() {
  const { boot } = useApp();
  const platform = boot?.settings.platformName ?? "postsallay";
  const support = boot?.settings.supportEmail;

  useEffect(() => {
    document.title = `Política de cookies · ${platform}`;
  }, [platform]);

  return (
    <div className="container-x py-12 sm:py-16">
      <div className="mx-auto max-w-2xl">
        <p className="eyebrow mb-3">Institucional</p>
        <h1 className="display text-3xl sm:text-4xl">Política de cookies</h1>
        <p className="mt-3 text-[0.72rem] text-mist">Última atualização: 25 de dezembro de 2026.</p>

        <div className="prose-cine mt-8 space-y-6 text-sm">
          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">O que são cookies</h2>
            <p>
              Cookies são pequenos arquivos que o navegador guarda quando você usa um site. Eles ajudam o site a
              lembrar de você e a funcionar com segurança.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">Cookies que usamos</h2>
            <p>
              Usamos apenas o cookie necessário <strong>postsallay_session</strong>. Ele mantém você conectado à sua
              conta. É um cookie httpOnly, com duração de até 30 dias. Sem ele, o login não funciona.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">Armazenamento local</h2>
            <p>
              Também usamos o armazenamento local do navegador para guardar preferências, como aparência, carrinho,
              canal escolhido e o aviso de cookies já lido. Esses dados ficam no seu navegador e não são enviados como
              cookies.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">Cookies de terceiros</h2>
            <p>
              Não usamos cookies de publicidade ou de terceiros. A medição de visitas e cliques é feita pelo próprio
              site, sem cookies de terceiros.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">Como controlar</h2>
            <p>
              Você pode apagar cookies e dados do site nas configurações do navegador. Isso desconecta sua conta e
              apaga preferências salvas. O aviso de cookies pode aparecer de novo.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">Mudanças</h2>
            <p>
              Se adicionarmos cookies opcionais, vamos avisar e pedir seu consentimento antes de usá-los. Esta
              política será atualizada.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">Contato</h2>
            <p>
              Dúvidas sobre cookies?{" "}
              {support ? (
                <>
                  Fale com o suporte pelo e-mail{" "}
                  <a className="text-bark underline" href={`mailto:${support}`}>
                    {support}
                  </a>
                  .
                </>
              ) : (
                "Fale com o atendimento do site."
              )}{" "}
              Veja também a <Link className="text-bark underline" to="/privacidade">política de privacidade</Link> e os{" "}
              <Link className="text-bark underline" to="/termos">termos de uso</Link>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
