import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useApp } from "@/lib/store";

export default function SorteRules() {
  const { boot } = useApp();
  const platform = boot?.settings.platformName ?? "postsallay";
  const support = boot?.settings.supportEmail;

  useEffect(() => {
    document.title = `Regulamento da Sorte · ${platform}`;
  }, [platform]);

  return (
    <div className="container-x py-12 sm:py-16">
      <div className="mx-auto max-w-3xl">
        <p className="eyebrow mb-3">Sorte</p>
        <h1 className="display text-3xl sm:text-4xl">Regulamento da aba Sorte</h1>
        <p className="mt-3 text-[0.72rem] text-mist">Última atualização: 29 de dezembro de 2026.</p>

        <div className="prose-cine mt-8 space-y-6 text-sm">
          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">1. O que é a aba Sorte</h2>
            <p>
              A aba Sorte é uma roleta de 100 fatias disponível no {platform}. Cada giro custa 1 crédito. O resultado
              do giro é escolhido por sorteio eletrônico no servidor. Os prêmios são seguidores, curtidas e
              visualizações para o perfil informado, prêmios secretos definidos pelo atendimento, “Jogue de novo” e
              “Perdeu a vez”.
            </p>
            <p>
              A roleta não é um jogo de habilidade. O resultado de cada giro é aleatório e não pode ser previsto,
              alterado ou escolhido pelo participante.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">2. Créditos e compra</h2>
            <p>
              Cada crédito custa <strong>R$ 1,88</strong>. Os pacotes disponíveis são de 1, 3, 5, 10 e 25 créditos.
              A compra gera um pedido no sistema. O pagamento é combinado com o atendimento. Os créditos entram na
              conta somente depois da confirmação do pagamento pelo atendimento.
            </p>
            <p>
              Crédito usado em um giro não é devolvido, exceto quando o resultado é “Jogue de novo”. Nesse caso o
              crédito volta automaticamente para a conta.
            </p>
            <p>
              Assinantes com plano ativo podem receber, depois de um giro com resultado “Perdeu a vez”, uma oferta de
              créditos com desconto. A oferta é exclusiva para assinantes e vale para uma compra por dia.
            </p>
            <p>
              Os créditos ficam na conta do titular. Não é permitido vender, transferir ou trocar créditos por
              dinheiro.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">3. Chances de cada giro</h2>
            <p>As chances abaixo valem para cada giro, de forma independente. Um giro não muda a chance do próximo.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[0.8rem]">
                <thead>
                  <tr className="border-b border-vetiver/10 text-mist">
                    <th className="py-2 pr-3 font-semibold">Resultado</th>
                    <th className="py-2 pr-3 font-semibold">Fatias na roleta</th>
                    <th className="py-2 font-semibold">Chance por giro</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-vetiver/6">
                    <td className="py-2 pr-3">Prêmio secreto</td>
                    <td className="py-2 pr-3">3</td>
                    <td className="py-2">1 em 1 trilhão</td>
                  </tr>
                  <tr className="border-b border-vetiver/6">
                    <td className="py-2 pr-3">Seguidores, curtidas ou visualizações</td>
                    <td className="py-2 pr-3">37</td>
                    <td className="py-2">1 em 100 milhões</td>
                  </tr>
                  <tr className="border-b border-vetiver/6">
                    <td className="py-2 pr-3">Jogue de novo</td>
                    <td className="py-2 pr-3">10</td>
                    <td className="py-2">1 em 5</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3">Perdeu a vez</td>
                    <td className="py-2 pr-3">50</td>
                    <td className="py-2">O restante (cerca de 4 em 5)</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              As chances raras são somadas por grupo. A chance de um prêmio secreto específico é de 1 em 3 trilhões. A
              chance de um valor específico de seguidores, curtidas ou visualizações é de 1 em 3,7 bilhões.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">4. Prêmios</h2>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Seguidores:</strong> 10, 25, 50, 75, 100, 150, 200, 250, 300, 350, 400, 450 ou 500.
              </li>
              <li>
                <strong>Curtidas:</strong> 100, 200, 300, 500, 750, 1.000, 1.500, 2.000, 2.500, 3.000, 4.000 ou 5.000.
              </li>
              <li>
                <strong>Visualizações:</strong> 100, 200, 300, 500, 750, 1.000, 1.500, 2.000, 2.500, 3.000, 4.000 ou
                5.000.
              </li>
              <li>
                <strong>Prêmios secretos:</strong> 3 prêmios definidos pelo atendimento. A definição de cada um aparece
                para o ganhador no momento do resultado e no painel administrativo.
              </li>
              <li>
                <strong>Jogue de novo:</strong> o crédito do giro volta para a conta.
              </li>
              <li>
                <strong>Perdeu a vez:</strong> o giro termina sem prêmio.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">5. Entrega dos prêmios</h2>
            <p>
              A entrega é feita pelo atendimento, pelo e-mail ou WhatsApp cadastrado na conta. O ganhador deve
              confirmar o perfil que vai receber o prêmio (Instagram ou TikTok) e o @ correto. Prêmios de seguidores,
              curtidas e visualizações são aplicados em até <strong>7 dias úteis</strong> depois da confirmação dos
              dados.
            </p>
            <p>
              O perfil precisa estar público no momento da entrega. Perfil privado, @ errado, conta bloqueada ou
              excluída impedem a entrega. Nesse caso o atendimento tenta contato por 7 dias corridos. Se não houver
              resposta, o prêmio é cancelado.
            </p>
            <p>
              O prazo de entrega pode ser maior por motivo técnico da plataforma de destino. O atendimento informa o
              novo prazo. O status de cada giro premiado fica registrado no painel administrativo.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">6. Idade mínima e jogo responsável</h2>
            <p>
              A participação é permitida apenas para pessoas com <strong>18 anos ou mais</strong>, com conta ativa e
              dados verdadeiros. É proibido participar em nome de terceiros ou com dados falsos. Contas com indício de
              fraude, automação ou uso de várias contas podem ser bloqueadas, e os créditos podem ser cancelados.
            </p>
            <p>
              Jogue com responsabilidade. Defina um limite de gasto antes de comprar créditos e não gaste o que não
              pode perder. O resultado é aleatório: comprar mais créditos não aumenta a chance de prêmios raros.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">7. O que é preciso para operar legalmente no Brasil</h2>
            <p>
              A venda de créditos para giros com prêmio é uma atividade regulada. Antes de operar com dinheiro real, a
              operação precisa cumprir, no mínimo, os pontos abaixo. Esta lista é um guia e não substitui parecer de
              advogado.
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Autorização federal:</strong> apostas de quota fixa exigem autorização da Secretaria de
                Prêmios e Apostas (SPA) do Ministério da Fazenda, conforme a Lei 14.790/2023. O operador precisa de
                CNPJ no Brasil, capital social mínimo, idoneidade e outorga paga.
              </li>
              <li>
                <strong>Sorteio ou promoção comercial:</strong> se a operação for enquadrada como sorteio ou promoção
                comercial, é preciso autorização prévia do Ministério da Fazenda, conforme a Lei 5.768/1971 e o
                Decreto 70.951/1972. A promoção precisa de regulamento próprio e prestação de contas.
              </li>
              <li>
                <strong>Não ser jogo de azar:</strong> explorar jogo de azar sem autorização é contravenção penal,
                conforme o art. 50 do Decreto-Lei 3.688/1941 (Lei das Contravenções Penais).
              </li>
              <li>
                <strong>Certificação do sistema:</strong> o gerador de números aleatórios e o sistema de apostas
                precisam de certificação e auditoria por entidade reconhecida, com registros que permitam conferir
                cada giro.
              </li>
              <li>
                <strong>Prevenção à lavagem de dinheiro:</strong> cadastro e verificação de identidade dos clientes,
                controle de operações suspeitas e comunicação ao COAF, conforme a Lei 9.613/1998 e as regras da SPA.
              </li>
              <li>
                <strong>Direito do consumidor:</strong> informação clara sobre preço, chances e entrega, sem
                publicidade enganosa. Valem o Código de Defesa do Consumidor (Lei 8.078/1990), em especial os artigos
                30, 31 e 37.
              </li>
              <li>
                <strong>Proteção de dados:</strong> tratamento de dados pessoais conforme a LGPD (Lei 13.709/2018),
                com base legal, segurança e prazo de guarda.
              </li>
              <li>
                <strong>Tributos:</strong> recolhimento dos tributos sobre a receita e sobre os prêmios pagos, conforme
                as regras da Receita Federal.
              </li>
              <li>
                <strong>Publicidade e acesso:</strong> aviso de idade mínima, canais de atendimento e mecanismos de
                jogo responsável, incluindo limites de gasto e autoexclusão.
              </li>
            </ul>
            <p>
              <strong>Aviso:</strong> o {platform} ainda não informa autorização federal para explorar apostas ou
              sorteios pagos. Por isso, a compra de créditos com dinheiro real depende da regularização da operação.
              Este regulamento descreve as regras do jogo e serve como checklist do que falta. Não é parecer jurídico.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="font-display text-base font-bold">8. Cancelamento e suporte</h2>
            <p>
              O participante pode pedir o cancelamento de uma compra de créditos que ainda não foi confirmada pelo
              atendimento. Depois de usados em giros, os créditos não são reembolsáveis.
            </p>
            <p>
              Dúvidas, problemas na entrega e pedidos de suporte: {support ? <a href={`mailto:${support}`}>{support}</a> : "canal de atendimento da conta"}
              . Para ver as regras dos eventos de tickets, acesse o{" "}
              <Link to="/eventos/regulamento">regulamento dos eventos</Link>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
