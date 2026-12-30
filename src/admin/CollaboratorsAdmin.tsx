import { useState } from "react";
import { api, dateTimeBR, money } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Alert, Button, Chip, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { affiliateLink, referralLink } from "@/lib/referral";
import { AdminError, AdminLoading, ConfirmAction, StatCard, useAdminData, useSaver } from "./shared";

type Collaborator = {
  id: string;
  name: string;
  userId: string | null;
  accountLinked: boolean;
  accountEmail: string | null;
  notes: string | null;
  status: string;
  commissionPercent: number;
  couponId: string;
  couponCode: string;
  couponType: string;
  couponValue: number;
  couponDiscountLabel: string;
  couponStatus: string;
  couponCategoryId: string | null;
  couponChannel: string | null;
  createdAt: string;
  confirmedCents: number;
  confirmedOrders: number;
  confirmedSalesCents: number;
  pendingCents: number;
  pendingOrders: number;
  pendingSalesCents: number;
  unreadMessages: number;
  messageCount: number;
};

type Award = {
  month: string;
  monthLabel: string;
  collaboratorName: string;
  salesCents: number;
  orders: number;
  couponCode: string;
  grantedAt: string;
  collectedAt: string | null;
};

type AffiliateStats = {
  salesCount: number;
  salesCents: number;
  generatedProfitCents: number;
};

type AffiliatePrize = {
  goal: number;
  type: string;
  quantity: number;
  status: string;
  releasedAt: string | null;
  claimedAt: string | null;
};

type AffiliateItem = {
  id: string;
  name: string;
  email: string;
  code: string;
  status: string;
  commissionPercent: number;
  createdAt: string;
  collaboratorId: string;
  collaboratorName: string;
  collaboratorCouponCode: string;
  confirmed: AffiliateStats;
  pending: AffiliateStats;
  couponsGranted: number;
  prizes: AffiliatePrize[];
};

type Center = {
  collaborators: Collaborator[];
  awards: Award[];
  affiliates: AffiliateItem[];
  affiliateSummary: {
    active: number;
    total: number;
    salesCount: number;
    salesCents: number;
    generatedProfitCents: number;
    couponsGranted: number;
    prizesReleased: number;
    prizesClaimed: number;
  };
  summary: {
    active: number;
    confirmedCents: number;
    pendingCents: number;
    confirmedSalesCents: number;
    confirmedOrders: number;
  };
};

type Commission = {
  id: string;
  orderCode: string;
  orderStatus: string;
  orderStatusLabel: string;
  customerName: string;
  orderTotalCents: number;
  commissionCents: number;
  percent: number;
  createdAt: string;
};

type Detail = { collaborator: Collaborator; commissions: Commission[]; affiliates: AffiliateItem[] };

type Section = "colaboradores" | "afiliados" | "premios";

export default function CollaboratorsAdmin() {
  const { data, loading, error, reload } = useAdminData<Center>("/admin/collaborators");
  const catalog = useAdminData<{ categories: { id: string; name: string }[] }>("/admin/catalog");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Collaborator | null>(null);
  const [viewing, setViewing] = useState<Collaborator | null>(null);
  const [removing, setRemoving] = useState<Collaborator | null>(null);
  const [messaging, setMessaging] = useState<Collaborator | null>(null);
  const [showMessages, setShowMessages] = useState(false);
  const [section, setSection] = useState<Section>("colaboradores");
  const { save, busy } = useSaver();
  const affiliatePrizeRows = (data?.affiliates ?? []).flatMap((affiliate) =>
    affiliate.prizes.map((prize) => ({
      ...prize,
      affiliateName: affiliate.name,
      collaboratorName: affiliate.collaboratorName,
      affiliateId: affiliate.id,
    })),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Parcerias</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Colaboradores</h1>
          <p className="mt-1 text-xs text-mist">
            Cada colaborador divulga com o próprio cupom. Os afiliados dele ganham cupons a cada 5 vendas e prêmios
            nas metas de 15, 50, 100, 150 e 200 vendas.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <Button size="sm" variant="ghost" icon="mail" onClick={() => setShowMessages(true)}>
            Mensagens
          </Button>
          <Button size="sm" icon="plus" onClick={() => setCreating(true)}>
            Novo colaborador
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 sm:flex-nowrap sm:overflow-x-auto">
        {(
          [
            { id: "colaboradores", label: "Colaboradores", icon: "users" },
            { id: "afiliados", label: "Afiliados", icon: "chart" },
            { id: "premios", label: "Prêmios", icon: "gift" },
          ] as { id: Section; label: string; icon: string }[]
        ).map((item) => (
          <button
            key={item.id}
            onClick={() => setSection(item.id)}
            className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition ${
              section === item.id
                ? "bg-vetiver text-ink"
                : "border border-vetiver/10 bg-vetiver/5 text-bark/70 hover:bg-vetiver/10"
            }`}
          >
            <Icon name={item.icon} className="h-3.5 w-3.5" /> {item.label}
          </button>
        ))}
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={4} />
      ) : (
        <>
          {section === "colaboradores" && (
            <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Comissões confirmadas"
              value={money(data.summary.confirmedCents)}
              hint={`${data.summary.confirmedOrders} compras pagas com cupom`}
              icon="checkCircle"
              tone="green"
            />
            <StatCard
              label="Comissões pendentes"
              value={money(data.summary.pendingCents)}
              hint="Pedidos aguardando pagamento ou análise"
              icon="clock"
              tone="flame"
            />
            <StatCard
              label="Vendas com cupom"
              value={money(data.summary.confirmedSalesCents)}
              hint="Total já confirmado dos pedidos com cupom de colaborador"
              icon="cart"
              tone="violet"
            />
            <StatCard
              label="Colaboradores ativos"
              value={data.summary.active}
              hint={`${data.collaborators.length} cadastrados`}
              icon="users"
              tone="pink"
            />
          </div>

          {data.collaborators.some((c) => !c.accountLinked) && (
            <Alert tone="warning">
              Colaboradores sem conta vinculada: o cupom deles fica bloqueado no checkout. Abra Editar, informe o
              e-mail da conta do colaborador e salve.
            </Alert>
          )}

          {data.collaborators.length === 0 ? (
            <div className="card p-10 text-center">
              <p className="text-sm text-mist">Nenhum colaborador cadastrado ainda.</p>
              <div className="mt-4">
                <Button onClick={() => setCreating(true)} icon="plus">
                  Cadastrar colaborador
                </Button>
              </div>
            </div>
          ) : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Colaborador</th>
                    <th>Cupom</th>
                    <th>Comissão</th>
                    <th>Pedidos</th>
                    <th>Vendas confirmadas</th>
                    <th>Total a receber</th>
                    <th>Status</th>
                    <th>Mensagens</th>
                    <th className="tbl-actions text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {data.collaborators.map((collaborator) => (
                    <tr key={collaborator.id}>
                      <td data-label="Colaborador">
                        <p className="font-medium">{collaborator.name}</p>
                        {collaborator.accountEmail && (
                          <p className="text-[0.66rem] text-mist">{collaborator.accountEmail}</p>
                        )}
                        {!collaborator.accountLinked && (
                          <Chip tone="chip-flame">sem conta vinculada · cupom bloqueado</Chip>
                        )}
                        {collaborator.notes && <p className="text-[0.66rem] text-mist">{collaborator.notes}</p>}
                      </td>
                      <td data-label="Cupom">
                        <p className="font-display font-semibold tracking-wider">{collaborator.couponCode}</p>
                        <p className="text-[0.66rem] text-mist">
                          {collaborator.couponDiscountLabel} de desconto
                          {collaborator.couponStatus !== "active" ? " · cupom inativo" : ""}
                        </p>
                        <p className="text-[0.64rem] text-mist">{channelLabel(collaborator.couponChannel)}</p>
                        <CopyReferralLink code={collaborator.couponCode} />
                      </td>
                      <td data-label="Comissão" className="font-medium">{collaborator.commissionPercent}%</td>
                      <td data-label="Pedidos">
                        {collaborator.confirmedOrders}
                        {collaborator.pendingOrders > 0 && (
                          <p className="text-[0.64rem] text-mist">{collaborator.pendingOrders} aguardando</p>
                        )}
                      </td>
                      <td data-label="Vendas confirmadas">{money(collaborator.confirmedSalesCents)}</td>
                      <td data-label="Total a receber">
                        <p className="font-semibold">{money(collaborator.confirmedCents)}</p>
                        {collaborator.pendingCents > 0 && (
                          <p className="text-[0.64rem] text-mist">+ {money(collaborator.pendingCents)} pendente</p>
                        )}
                      </td>
                      <td data-label="Status">
                        <Chip tone={collaborator.status === "active" ? "chip-green" : "chip-muted"}>
                          {collaborator.status === "active" ? "ativo" : "inativo"}
                        </Chip>
                      </td>
                      <td data-label="Mensagens">
                        {collaborator.unreadMessages > 0 ? (
                          <>
                            <Chip tone="chip-flame">{collaborator.unreadMessages} não lida(s)</Chip>
                            <p className="text-[0.64rem] text-mist">{collaborator.messageCount} enviada(s)</p>
                          </>
                        ) : collaborator.messageCount > 0 ? (
                          <>
                            <Chip tone="chip-green">tudo lido</Chip>
                            <p className="text-[0.64rem] text-mist">{collaborator.messageCount} enviada(s)</p>
                          </>
                        ) : (
                          <p className="text-[0.64rem] text-mist">nenhuma enviada</p>
                        )}
                      </td>
                      <td data-label="Ações" className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <button className="btn btn-ghost btn-sm" onClick={() => setViewing(collaborator)}>
                            Extrato
                          </button>
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setMessaging(collaborator)}
                            title="Enviar mensagem"
                          >
                            <Icon name="mail" className="h-3.5 w-3.5" />
                          </button>
                          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(collaborator)}>
                            Editar
                          </button>
                          <button
                            className="btn btn-ghost btn-sm text-pink"
                            onClick={() => setRemoving(collaborator)}
                            title="Excluir colaborador"
                          >
                            <Icon name="trash" className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
            </>
          )}

          {section === "afiliados" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  label="Afiliados ativos"
                  value={data.affiliateSummary.active}
                  hint={`${data.affiliateSummary.total} cadastrado(s)`}
                  icon="users"
                  tone="pink"
                />
                <StatCard
                  label="Vendas por afiliados"
                  value={money(data.affiliateSummary.salesCents)}
                  hint={`${data.affiliateSummary.salesCount} pedidos confirmados`}
                  icon="cart"
                  tone="violet"
                />
                <StatCard
                  label="Lucro gerado pelos afiliados"
                  value={money(data.affiliateSummary.generatedProfitCents)}
                  hint="Lucro do colaborador nas vendas dos afiliados"
                  icon="trending"
                  tone="green"
                />
                <StatCard
                  label="Cupons e prêmios"
                  value={data.affiliateSummary.couponsGranted}
                  hint={`${data.affiliateSummary.prizesReleased} prêmio(s) · ${data.affiliateSummary.prizesClaimed} resgatado(s)`}
                  icon="gift"
                  tone="flame"
                />
              </div>

              <div className="card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-vetiver/8 px-5 py-3.5">
                  <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                    <Icon name="chart" className="h-4 w-4 text-violet" /> Afiliados dos colaboradores
                  </h2>
                  <Chip tone="chip-muted">{data.affiliates.length} cadastrado(s)</Chip>
                </div>
                {data.affiliates.length === 0 ? (
                  <p className="px-5 py-10 text-center text-xs text-mist">Nenhum afiliado cadastrado ainda.</p>
                ) : (
                  <div className="tbl-wrap border-0">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Afiliado</th>
                          <th>Colaborador</th>
                          <th>Link</th>
                          <th>Vendas</th>
                          <th>Lucro gerado pelo afiliado</th>
                          <th>Cupons</th>
                          <th>Prêmios</th>
                          <th>Status</th>
                          <th>Criado em</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.affiliates.map((item) => (
                          <tr key={item.id}>
                            <td data-label="Afiliado">
                              <p className="font-medium">{item.name}</p>
                              <p className="text-[0.66rem] text-mist">{item.email}</p>
                              <p className="text-[0.64rem] text-mist">Código {item.code}</p>
                            </td>
                            <td data-label="Colaborador">
                              <p className="font-medium">{item.collaboratorName}</p>
                              <p className="text-[0.66rem] text-mist">Cupom {item.collaboratorCouponCode}</p>
                            </td>
                            <td data-label="Link">
                              <CopyAffiliateLink code={item.code} />
                            </td>
                            <td data-label="Vendas">
                              {item.confirmed.salesCount}
                              {item.pending.salesCount > 0 && (
                                <p className="text-[0.64rem] text-mist">{item.pending.salesCount} aguardando</p>
                              )}
                            </td>
                            <td data-label="Lucro gerado pelo afiliado">
                              <p className="font-medium">{money(item.confirmed.generatedProfitCents)}</p>
                              {item.pending.generatedProfitCents > 0 && (
                                <p className="text-[0.64rem] text-mist">
                                  + {money(item.pending.generatedProfitCents)} pendente
                                </p>
                              )}
                            </td>
                            <td data-label="Cupons" className="font-semibold">{item.couponsGranted}</td>
                            <td data-label="Prêmios">
                              <p className="font-semibold">{item.prizes.length}/5</p>
                              <p className="text-[0.64rem] text-mist">
                                {item.prizes.filter((prize) => prize.status === "claimed").length} resgatado(s)
                              </p>
                            </td>
                            <td data-label="Status">
                              <Chip tone={item.status === "active" ? "chip-green" : "chip-muted"}>
                                {item.status === "active" ? "ativo" : "inativo"}
                              </Chip>
                            </td>
                            <td data-label="Criado em" className="text-[0.7rem] text-mist">{dateTimeBR(item.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {section === "premios" && (
            <div className="space-y-4">
            <div className="card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                  <Icon name="gift" className="h-4 w-4 text-violet" /> Prêmios mensais
                </h2>
                <div className="flex items-center gap-2">
                  {data.awards.length > 0 && <Chip tone="chip-muted">{data.awards.length} mês(es)</Chip>}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="clock"
                    loading={busy === "close"}
                    onClick={async () => {
                      const ok = await save(
                        "close",
                        () => api<{ closed: number }>("/admin/collaborator-awards/close", { method: "POST" }),
                        "Meses pendentes fechados.",
                      );
                      if (ok) await reload();
                    }}
                  >
                    Fechar meses pendentes
                  </Button>
                </div>
              </div>
              <p className="mt-1 text-[0.72rem] text-mist">
                Em cada mês já fechado, o colaborador que mais vendeu ganha um cupom exclusivo de 25%, de uso único.
              </p>
              {data.awards.length === 0 ? (
                <p className="py-6 text-center text-xs text-mist">
                  Nenhum prêmio entregue ainda. O mês fecha quando o mês seguinte começa.
                </p>
              ) : (
                <div className="tbl-wrap mt-4">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Mês</th>
                        <th>Vencedor</th>
                        <th>Valor vendido</th>
                        <th>Cupom</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.awards.map((award) => (
                        <tr key={award.month}>
                          <td data-label="Mês" className="first-letter:uppercase">{award.monthLabel}</td>
                          <td data-label="Vencedor" className="font-medium">{award.collaboratorName}</td>
                          <td data-label="Valor vendido">
                            {money(award.salesCents)}
                            <p className="text-[0.64rem] text-mist">
                              {award.orders} {award.orders === 1 ? "pedido" : "pedidos"}
                            </p>
                          </td>
                          <td data-label="Cupom">
                            <p className="font-display font-semibold tracking-wider">{award.couponCode}</p>
                            <p className="text-[0.64rem] text-mist">
                              {award.collectedAt ? "cupom coletado" : "aguardando coleta"}
                            </p>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                  <Icon name="users" className="h-4 w-4 text-violet" /> Prêmios dos afiliados
                </h2>
                <Chip tone="chip-muted">{affiliatePrizeRows.length} liberado(s)</Chip>
              </div>
              <p className="mt-1 text-[0.72rem] text-mist">
                Prêmios de seguidores, visualizações ou curtidas que os colaboradores liberaram nas metas de 15, 50, 100,
                150 e 200 vendas.
              </p>
              {affiliatePrizeRows.length === 0 ? (
                <p className="py-6 text-center text-xs text-mist">Nenhum prêmio de afiliado liberado ainda.</p>
              ) : (
                <div className="tbl-wrap mt-4">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Afiliado</th>
                        <th>Colaborador</th>
                        <th>Meta</th>
                        <th>Prêmio</th>
                        <th>Status</th>
                        <th>Liberado em</th>
                      </tr>
                    </thead>
                    <tbody>
                      {affiliatePrizeRows.map((prize) => (
                        <tr key={`${prize.affiliateId}-${prize.goal}`}>
                          <td data-label="Afiliado" className="font-medium">{prize.affiliateName}</td>
                          <td data-label="Colaborador">{prize.collaboratorName}</td>
                          <td data-label="Meta">{prize.goal} vendas</td>
                          <td data-label="Prêmio">
                            {prize.quantity.toLocaleString("pt-BR")} {PRIZE_LABELS[prize.type] ?? prize.type}
                          </td>
                          <td data-label="Status">
                            <Chip tone={prize.status === "claimed" ? "chip-green" : "chip-flame"}>
                              {prize.status === "claimed" ? "resgatado" : "liberado"}
                            </Chip>
                          </td>
                          <td data-label="Liberado em" className="text-[0.7rem] text-mist">{dateTimeBR(prize.releasedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            </div>
          )}
        </>
      )}

      {section === "colaboradores" && (
        <Alert tone="info">
          O cupom do colaborador vale para qualquer cliente, novo ou antigo, e continua funcionando enquanto o
          colaborador estiver ativo. A comissão é calculada sobre o total do pedido já com o desconto do cupom, e só
          entra no total confirmado quando o pedido é marcado como pago, em processamento ou concluído.
        </Alert>
      )}

      {section === "afiliados" && (
        <Alert tone="info">
          O afiliado ganha um cupom de 5% a cada 5 vendas confirmadas e um cupom de 25% a cada 50 vendas. O colaborador
          libera prêmios de seguidores, visualizações ou curtidas nas metas de 15, 50, 100, 150 e 200 vendas. A contagem
          usa pedidos pagos, em processamento ou concluídos.
        </Alert>
      )}

      {creating && (
        <CollaboratorEditor
          categories={catalog.data?.categories ?? []}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            void reload();
          }}
        />
      )}

      {editing && (
        <CollaboratorEditor
          collaborator={editing}
          categories={catalog.data?.categories ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      )}

      {viewing && <CollaboratorDetail collaborator={viewing} onClose={() => setViewing(null)} />}

      {(showMessages || messaging) && data && (
        <CollaboratorMessages
          collaborators={data.collaborators}
          preset={messaging?.id ?? null}
          onChanged={() => void reload()}
          onClose={() => {
            setShowMessages(false);
            setMessaging(null);
            void reload();
          }}
        />
      )}

      <ConfirmAction
        open={!!removing}
        title={`Excluir o colaborador ${removing?.name ?? ""}?`}
        question="O cupom dele deixa de funcionar imediatamente. Se já houver comissões registradas, o colaborador é apenas desativado para preservar o histórico financeiro."
        consequences={[
          removing ? `Cupom ${removing.couponCode} será desativado.` : "",
          removing ? `Total já confirmado: ${money(removing.confirmedCents)}.` : "",
          "Comissões de pedidos cancelados ou reembolsados não entram no total.",
          "A ação é registrada no log de auditoria.",
        ].filter(Boolean)}
        confirmWord={removing?.couponCode}
        confirmLabel="Excluir colaborador"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const ok = await save("delete", () =>
            api(`/admin/collaborators/${removing.id}`, { method: "DELETE" }),
          );
          if (ok) {
            setRemoving(null);
            await reload();
          }
        }}
      />
    </div>
  );
}

function CollaboratorEditor({
  collaborator,
  categories = [],
  onClose,
  onSaved,
}: {
  collaborator?: Collaborator;
  categories?: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, busy } = useSaver();
  const [form, setForm] = useState({
    name: collaborator?.name ?? "",
    email: collaborator?.accountEmail ?? "",
    code: collaborator?.couponCode ?? "",
    discountPercent: "5",
    commissionPercent: String(collaborator?.commissionPercent ?? 5),
    status: collaborator?.status ?? "active",
    notes: collaborator?.notes ?? "",
    categoryId: collaborator?.couponCategoryId ?? "",
    channel: collaborator?.couponChannel ?? (collaborator ? "instagram" : "all"),
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={collaborator ? `Editar ${collaborator.name}` : "Novo colaborador"}
      description="O cupom é criado junto com o colaborador e é por ele que as vendas são atribuídas."
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="ghost" block onClick={onClose}>
            Cancelar
          </Button>
          <Button
            block
            loading={busy === "save"}
            onClick={async () => {
              const body = collaborator
                ? {
                    name: form.name,
                    email: form.email,
                    commissionPercent: form.commissionPercent,
                    status: form.status,
                    notes: form.notes,
                    categoryId: form.categoryId,
                    channel: form.channel,
                  }
                : {
                    name: form.name,
                    email: form.email,
                    code: form.code,
                    discountPercent: form.discountPercent,
                    commissionPercent: form.commissionPercent,
                    notes: form.notes,
                    channel: form.channel,
                  };
              const ok = await save("save", () =>
                api(`/admin/collaborators${collaborator ? `/${collaborator.id}` : ""}`, {
                  method: collaborator ? "PATCH" : "POST",
                  body,
                }),
              );
              if (ok) onSaved();
            }}
          >
            {collaborator ? "Salvar alterações" : "Cadastrar colaborador"}
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome do colaborador" htmlFor="col-name">
          <Input
            id="col-name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            maxLength={80}
            placeholder="Nome ou @ de quem divulga"
          />
        </Field>
        <Field
          label="E-mail da conta"
          htmlFor="col-email"
          hint="Obrigatório: é o que impede o colaborador de usar o próprio cupom"
        >
          <Input
            id="col-email"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            maxLength={160}
            placeholder="colaborador@email.com"
          />
        </Field>
        <Field
          label="Cupom"
          htmlFor="col-code"
          hint={collaborator ? "O código do cupom não muda" : "Somente letras e números"}
        >
          <Input
            id="col-code"
            value={form.code}
            disabled={!!collaborator}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
            className="uppercase tracking-widest"
            maxLength={40}
            placeholder="Ex.: JOAO5"
          />
        </Field>
        {!collaborator && (
          <Field label="Desconto do cupom (%)" htmlFor="col-discount" hint="O cliente paga menos e o cupom identifica o colaborador">
            <Input
              id="col-discount"
              type="number"
              min={1}
              max={100}
              value={form.discountPercent}
              onChange={(e) => setForm({ ...form, discountPercent: e.target.value })}
            />
          </Field>
        )}
        <Field label="Comissão do colaborador (%)" htmlFor="col-commission" hint="Percentual sobre o total do pedido">
          <Input
            id="col-commission"
            type="number"
            min={0}
            max={100}
            value={form.commissionPercent}
            onChange={(e) => setForm({ ...form, commissionPercent: e.target.value })}
          />
        </Field>
        {collaborator && (
          <Field label="Status" htmlFor="col-status" hint="Inativo desliga o cupom na hora">
            <Select id="col-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="active">Ativo</option>
              <option value="inactive">Inativo</option>
            </Select>
          </Field>
        )}
        {collaborator && (
          <Field label="Categoria permitida" htmlFor="col-cat" hint="Vazio = todas as categorias">
            <Select id="col-cat" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
              <option value="">Todas as categorias</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Funciona em" htmlFor="col-channel" hint="Onde o cupom pode ser usado">
          <Select
            id="col-channel"
            value={form.channel}
            onChange={(e) => setForm({ ...form, channel: e.target.value })}
          >
            <option value="all">Instagram e TikTok</option>
            <option value="instagram">Apenas Instagram</option>
            <option value="tiktok">Apenas TikTok</option>
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Observações internas" htmlFor="col-notes" hint="Opcional: contato, rede social, combinados">
            <Textarea
              id="col-notes"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              maxLength={300}
            />
          </Field>
        </div>
      </div>

      {!collaborator && (
        <p className="mt-3 rounded-xl border border-vetiver/8 bg-vetiver/5 p-3 text-[0.72rem] leading-relaxed text-mist">
          O cupom será criado como desconto percentual, sem limite total de usos, válido para qualquer cliente e sem
          restrição de primeira compra.
        </p>
      )}
    </Modal>
  );
}

type SentMessage = {
  id: string;
  collaboratorId: string;
  collaboratorName: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
};

function CollaboratorMessages({
  collaborators,
  preset,
  onClose,
  onChanged,
}: {
  collaborators: Collaborator[];
  preset: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { data, loading, error, reload } = useAdminData<{ messages: SentMessage[] }>("/admin/collaborator-messages");
  const { save, busy } = useSaver();
  const [form, setForm] = useState({ target: preset ?? "all", title: "", body: "" });
  const [sent, setSent] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<SentMessage | null>(null);

  const send = async () => {
    const ok = await save("send", () =>
      api<{ sent: number }>("/admin/collaborator-messages", {
        method: "POST",
        body: {
          collaboratorIds: form.target === "all" ? [] : [form.target],
          title: form.title,
          body: form.body,
        },
      }),
    );
    if (!ok) return;
    setSent(form.target === "all" ? collaborators.filter((c) => c.status === "active").length : 1);
    setForm({ target: form.target, title: "", body: "" });
    await reload();
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Mensagens para colaboradores"
      description="Escreva para um colaborador ou para todos os ativos. A mensagem aparece na aba Colaborador da conta dele."
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="ghost" block onClick={onClose}>
            Fechar
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="space-y-3 rounded-xl border border-vetiver/8 bg-vetiver/5 p-4">
          <Field label="Destinatário" htmlFor="msg-target">
            <Select
              id="msg-target"
              value={form.target}
              onChange={(e) => setForm({ ...form, target: e.target.value })}
            >
              <option value="all">Todos os colaboradores ativos</option>
              {collaborators.map((collaborator) => (
                <option key={collaborator.id} value={collaborator.id}>
                  {collaborator.name}
                  {collaborator.userId ? "" : " (sem conta vinculada)"}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Assunto" htmlFor="msg-title">
            <Input
              id="msg-title"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              maxLength={120}
              placeholder="Ex.: Novo material de divulgação"
            />
          </Field>
          <Field label="Mensagem" htmlFor="msg-body">
            <Textarea
              id="msg-body"
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              maxLength={2000}
              rows={5}
              placeholder="Escreva a mensagem para o colaborador"
            />
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[0.68rem] text-mist">
              Só o colaborador com conta vinculada vê a mensagem na conta dele.
            </p>
            <Button
              size="sm"
              icon="mail"
              loading={busy === "send"}
              disabled={form.title.trim().length < 2 || !form.body.trim()}
              onClick={() => void send()}
            >
              Enviar mensagem
            </Button>
          </div>
          {sent !== null && (
            <p className="text-[0.72rem] text-green">
              Mensagem enviada para {sent} {sent === 1 ? "colaborador" : "colaboradores"}.
            </p>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold">Enviadas recentemente</h3>
            <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
              <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
            </button>
          </div>
          {error && <AdminError message={error} onRetry={() => void reload()} />}
          {loading || !data ? (
            <AdminLoading rows={2} />
          ) : data.messages.length === 0 ? (
            <p className="py-6 text-center text-xs text-mist">Nenhuma mensagem enviada ainda.</p>
          ) : (
            <div className="space-y-2">
              {data.messages.map((message) => (
                <div key={message.id} className="rounded-xl border border-vetiver/8 bg-vetiver/5 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{message.title}</p>
                    <div className="flex items-center gap-2">
                      <Chip tone={message.readAt ? "chip-green" : "chip-muted"}>
                        {message.readAt ? "lida" : "não lida"}
                      </Chip>
                      <button
                        className="btn btn-ghost btn-sm text-pink"
                        onClick={() => setDeleting(message)}
                        title="Apagar mensagem"
                      >
                        <Icon name="trash" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-[0.75rem] leading-relaxed text-mist">{message.body}</p>
                  <p className="mt-1.5 text-[0.64rem] text-mist">
                    Para {message.collaboratorName} · {dateTimeBR(message.createdAt)}
                  </p>
                  {deleting?.id === message.id && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-pink/30 bg-pink/5 p-2">
                      <p className="text-[0.68rem] text-mist">
                        Apagar esta mensagem? Ela some da conta do colaborador e não volta.
                      </p>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDeleting(null)}
                        disabled={busy === "delete"}
                      >
                        Cancelar
                      </Button>
                      <Button
                        size="sm"
                        loading={busy === "delete"}
                        onClick={async () => {
                          const ok = await save("delete", () =>
                            api(`/admin/collaborator-messages/${message.id}`, { method: "DELETE" }),
                          );
                          if (!ok) return;
                          setDeleting(null);
                          await reload();
                          onChanged();
                        }}
                      >
                        Apagar mensagem
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

    </Modal>
  );
}

function channelLabel(channel: string | null | undefined): string {
  if (channel === "tiktok") return "Só TikTok";
  if (channel === "all") return "Instagram e TikTok";
  return "Só Instagram";
}

const PRIZE_LABELS: Record<string, string> = {
  followers: "seguidores",
  views: "visualizações",
  likes: "curtidas",
};

function CopyReferralLink({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className="mt-1 text-[0.64rem] text-violet hover:underline"
      title="Copiar o link de indicação deste colaborador"
      onClick={async () => {
        const link = referralLink(code);
        try {
          await navigator.clipboard.writeText(link);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          window.prompt("Copie o link do colaborador:", link);
        }
      }}
    >
      {copied ? "Link copiado!" : "Copiar link de indicação"}
    </button>
  );
}

function CopyAffiliateLink({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className="text-[0.64rem] text-violet hover:underline"
      title="Copiar o link de divulgação deste afiliado"
      onClick={async () => {
        const link = affiliateLink(code);
        try {
          await navigator.clipboard.writeText(link);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          window.prompt("Copie o link do afiliado:", link);
        }
      }}
    >
      {copied ? "Link copiado!" : "Copiar link"}
    </button>
  );
}

function CollaboratorDetail({ collaborator, onClose }: { collaborator: Collaborator; onClose: () => void }) {
  const { data, loading, error, reload } = useAdminData<Detail>(`/admin/collaborators/${collaborator.id}`);

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`Extrato de ${collaborator.name}`}
      description={`Cupom ${collaborator.couponCode} · comissão de ${collaborator.commissionPercent}%`}
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="ghost" block onClick={onClose}>
            Fechar
          </Button>
        </div>
      }
    >
      {error && <AdminError message={error} onRetry={() => void reload()} />}
      {loading || !data ? (
        <AdminLoading rows={3} />
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-vetiver/8 bg-vetiver/5 p-3">
            <p className="text-[0.6rem] uppercase tracking-wider text-mist">Link de indicação</p>
            <p className="mt-1 break-all text-[0.72rem] text-bark/80">{referralLink(collaborator.couponCode)}</p>
            <p className="mt-1 text-[0.64rem] text-mist">
              Quem abrir este link já entra no checkout com o cupom {collaborator.couponCode} aplicado.
            </p>
            <CopyReferralLink code={collaborator.couponCode} />
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-vetiver/8 bg-vetiver/5 p-3">
              <p className="text-[0.6rem] uppercase tracking-wider text-mist">Confirmado</p>
              <p className="mt-1 font-display text-lg font-bold">{money(data.collaborator.confirmedCents)}</p>
              <p className="text-[0.64rem] text-mist">{data.collaborator.confirmedOrders} pedidos</p>
            </div>
            <div className="rounded-xl border border-vetiver/8 bg-vetiver/5 p-3">
              <p className="text-[0.6rem] uppercase tracking-wider text-mist">Pendente</p>
              <p className="mt-1 font-display text-lg font-bold">{money(data.collaborator.pendingCents)}</p>
              <p className="text-[0.64rem] text-mist">{data.collaborator.pendingOrders} pedidos</p>
            </div>
            <div className="rounded-xl border border-vetiver/8 bg-vetiver/5 p-3">
              <p className="text-[0.6rem] uppercase tracking-wider text-mist">Vendas com cupom</p>
              <p className="mt-1 font-display text-lg font-bold">{money(data.collaborator.confirmedSalesCents)}</p>
              <p className="text-[0.64rem] text-mist">pedidos confirmados</p>
            </div>
          </div>

          <div>
            <h3 className="mb-2 font-display text-sm font-semibold">Afiliados ({data.affiliates.length})</h3>
            {data.affiliates.length === 0 ? (
              <p className="rounded-xl border border-vetiver/8 bg-vetiver/5 p-3 text-[0.72rem] text-mist">
                Nenhum afiliado cadastrado para este colaborador.
              </p>
            ) : (
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Afiliado</th>
                      <th>Vendas</th>
                      <th>Lucro gerado</th>
                      <th>Cupons</th>
                      <th>Prêmios</th>
                      <th>Link</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.affiliates.map((item) => (
                      <tr key={item.id}>
                        <td data-label="Afiliado">
                          <p className="font-medium">{item.name}</p>
                          <p className="text-[0.64rem] text-mist">{item.email}</p>
                        </td>
                        <td data-label="Vendas">{item.confirmed.salesCount}</td>
                        <td data-label="Lucro gerado">{money(item.confirmed.generatedProfitCents)}</td>
                        <td data-label="Cupons">{item.couponsGranted}</td>
                        <td data-label="Prêmios">
                          {item.prizes.length}/5
                          <p className="text-[0.64rem] text-mist">
                            {item.prizes.filter((prize) => prize.status === "claimed").length} resgatado(s)
                          </p>
                        </td>
                        <td data-label="Link">
                          <CopyAffiliateLink code={item.code} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {data.commissions.length === 0 ? (
            <p className="py-8 text-center text-xs text-mist">Nenhuma compra com este cupom ainda.</p>
          ) : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Cliente</th>
                    <th>Total</th>
                    <th>Comissão</th>
                    <th>Status</th>
                    <th>Data</th>
                  </tr>
                </thead>
                <tbody>
                  {data.commissions.map((item) => (
                    <tr key={item.id}>
                      <td data-label="Pedido" className="font-display font-semibold">#{item.orderCode}</td>
                      <td data-label="Cliente">{item.customerName}</td>
                      <td data-label="Total">{money(item.orderTotalCents)}</td>
                      <td data-label="Comissão" className="font-medium">
                        {money(item.commissionCents)}
                        <p className="text-[0.62rem] text-mist">{item.percent}%</p>
                      </td>
                      <td data-label="Status" className="text-[0.72rem] text-mist">{item.orderStatusLabel}</td>
                      <td data-label="Data" className="text-[0.7rem] text-mist">{dateTimeBR(item.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
