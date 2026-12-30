import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useApp } from "@/lib/store";

export default function EventRules() {
  const { boot } = useApp();
  const platform = boot?.settings.platformName ?? "postsallay";
  const support = boot?.settings.supportEmail;

  useEffect(() => {
    document.title = `Regulamento dos eventos · ${platform}`;
  }, [platform]);

  return (
    <div className="container-x py-12 sm:py-16">
      <div className="mx-auto max-w-3xl">
        <p className="eyebrow mb-3">Eventos</p>
        <h1 className="display text-3xl sm:text-4xl">Regulamento dos eventos</h1>
        <p className="mt-3 text-[0.72rem] text-mist">Última atualização: 26 de dezembro de 2026.</p>

        <div className="prose-cine mt-8 space-y-6 text-sm">
          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">1. Participação</h2>
            <p>
              Podem participar pessoas com conta ativa no {platform}. Cada compra confirmada gera tickets. Contam os
              pedidos com status pago, em processamento ou concluído. Pedidos cancelados, reembolsados ou não pagos
              não geram tickets.
            </p>
            <p>Só participam contas reais. Não há participantes falsos.</p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">2. Tickets</h2>
            <p>
              A conta é <strong>1 ticket a cada R$ 5,00 do total da compra</strong>, com no mínimo 1 ticket por
              compra. Exemplos: R$ 7,00 = 1 ticket; R$ 10,00 = 2 tickets; R$ 15,00 = 3 tickets.
            </p>
            <p>
              Na confirmação, você escolhe o card Instagram ou TikTok. Todos os tickets daquela compra vão para o
              card escolhido. A escolha é final e não pode ser trocada. Uma compra que ainda não teve o card escolhido
              não entra no evento.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">3. Datas dos eventos</h2>
            <p>
              Os eventos acontecem todo dia 1 e no último dia do mês, no horário de São Paulo. O evento termina às
              23h59 do próprio dia. Se a escolha do card for feita no dia do evento, os tickets entram nesse evento.
              Nos outros dias, entram no evento do último dia do mês.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">4. Prêmios</h2>
            <p>Será 1 ganhador por evento.</p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Evento do dia 1:</strong> 10, 25 ou 50 curtidas, ou 10, 25 ou 50 visualizações. O ganhador
                escolhe entre curtidas e visualizações.
              </li>
              <li>
                <strong>Evento do último dia:</strong> 10, 25 ou 50 seguidores.
              </li>
              <li>
                <strong>Quantidade:</strong> 10, 25 ou 50, escolhida de forma aleatória para cada evento. A
                quantidade vale igual para os dois cards e não muda durante o evento. O limite é 50.
              </li>
            </ul>
            <p>
              A contagem usa todos os tickets válidos do evento, somando Instagram e TikTok. O card escolhido define
              onde o prêmio será entregue. Tickets de compra cancelada ou estornada não contam.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">5. Sorteio</h2>
            <p>
              O ganhador é sorteado de forma aleatória entre todos os tickets válidos do evento. Cada ticket tem a
              mesma chance. A chance de uma pessoa depende da quantidade de tickets dela em relação ao total.
            </p>
            <p>
              O sorteio só acontece com pelo menos 2 participantes reais. Se o mínimo não for atingido, o evento será
              adiado e avisado na aba Evento. O resultado sai em até 24 horas após o fim do evento, na aba Evento, e o
              ganhador também será avisado pelo e-mail ou WhatsApp cadastrado.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">6. Entrega do prêmio</h2>
            <p>
              O ganhador deve responder em até 7 dias com o @ e o link do perfil ou post público. A entrega começa em
              até 2 dias úteis e termina em até 7 dias úteis após a confirmação dos dados.
            </p>
            <p>
              O perfil ou post precisa estar público e ativo durante a entrega. Se estiver privado ou incorreto, o
              ganhador tem 7 dias para corrigir. Se não houver resposta ou o perfil continuar inválido, o prêmio será
              cancelado e um novo sorteio será feito.
            </p>
            <p>O prêmio não pode ser trocado por dinheiro nem transferido para outra pessoa.</p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">7. Cancelamento e fraude</h2>
            <p>
              Compra cancelada ou estornada perde os tickets. Contas falsas, duplicadas ou com indício de fraude serão
              desclassificadas. A organização pode cancelar ou adiar um evento por falha técnica, com aviso na aba
              Evento.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">8. Privacidade</h2>
            <p>
              Os dados são usados para a participação e para a entrega do prêmio. Veja a{" "}
              <Link className="text-bark underline" to="/privacidade">política de privacidade</Link> e a{" "}
              <Link className="text-bark underline" to="/cookies">política de cookies</Link>.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">9. Disposições finais</h2>
            <p>
              Participar implica aceitar este regulamento. A promoção não tem vínculo com Instagram ou TikTok. Dúvidas
              devem ser enviadas ao atendimento{support ? <> pelo e-mail <a className="text-bark underline" href={`mailto:${support}`}>{support}</a></> : null}.
            </p>
          </section>
        </div>

        <div className="mt-10 flex flex-wrap gap-2">
          <Link to="/conta" className="btn btn-ghost btn-sm">Voltar para minha conta</Link>
          <Link to="/termos" className="btn btn-ghost btn-sm">Termos de uso</Link>
        </div>
      </div>
    </div>
  );
}
