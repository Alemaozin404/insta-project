import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, dateBR, dateTimeBR, STATUS_LABELS, STATUS_TONE } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import type { OrderView, SubscriptionPayload } from "@/lib/types";
import { Icon } from "@/components/icons";
import { Alert, Button, Chip, EmptyState, Field, Input, Modal, Skeleton } from "@/components/ui";

type Tab = "perfil" | "assinatura" | "pedidos" | "seguranca";

export default function Account() {
  const { boot, loading, refresh, logout } = useApp();
  const toast = useToast();
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>(() => {
    const hash = window.location.hash.replace("#", "");
    return (["perfil", "assinatura", "pedidos", "seguranca"].includes(hash) ? hash : "perfil") as Tab;
  });
  const [sub, setSub] = useState<SubscriptionPayload | null>(null);
  const [orders, setOrders] = useState<OrderView[] | null>(null);

  const [name, setName] = useState("");
  const [instagram, setInstagram] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [passwords, setPasswords] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [savingPassword, setSavingPassword] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [me, myOrders] = await Promise.all([
        api<{ subscription: SubscriptionPayload }>("/auth/me"),
        api<{ orders: OrderView[] }>("/orders"),
      ]);
      setSub(me.subscription);
      setOrders(myOrders.orders);
    } catch {
      setOrders([]);
    }
  }, []);

  useEffect(() => {
    if (!boot?.user) return;
    setName(boot.user.name);
    setInstagram(boot.user.instagram ?? "");
    void loadData();
  }, [boot?.user?.id, loadData]);

  useEffect(() => {
    document.title = `Minha conta · ${boot?.settings.platformName ?? "CINEFLUX"}`;
  }, [boot]);

  if (loading) {
    return (
      <div className="container-x py-14">
        <Skeleton className="h-24 w-full rounded-3xl" />
        <Skeleton className="mt-6 h-96 w-full rounded-3xl" />
      </div>
    );
  }
  if (!boot) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md text-center">
          <h1 className="display text-3xl">Conta indisponível</h1>
          <p className="mt-4 text-white/70">
            A API do CINEFLUX não está acessível neste momento. Tente novamente em instantes.
          </p>
          <Link to="/" className="btn btn-primary mt-6">Voltar ao início</Link>
        </div>
      </div>
    );
  }

  if (!boot.user) {
    return (
      <div className="container-x py-20">
        <div className="mx-auto max-w-md">
          <EmptyState
            icon="lock"
            title="Acesse sua conta"
            description="Entre para ver seu perfil, assinatura e histórico de pedidos."
            action={
              <Link to="/entrar?next=/conta" className="btn btn-primary">
                Entrar
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const user = boot.user;
  const current = sub?.current ?? null;
  const pending = sub?.pending ?? null;

  const saveName = async () => {
    setSavingProfile(true);
    try {
      await api("/auth/profile", { method: "PATCH", body: { name } });
      await refresh();
      toast("Perfil atualizado.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível salvar.", "error");
    } finally {
      setSavingProfile(false);
    }
  };

  const saveInstagram = async () => {
    setSavingProfile(true);
    try {
      await api("/auth/instagram", { method: "PATCH", body: { instagram } });
      await refresh();
      toast("Instagram atualizado.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível salvar.", "error");
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async () => {
    if (passwords.newPassword !== passwords.confirm) {
      toast("As senhas não conferem.", "error");
      return;
    }
    setSavingPassword(true);
    try {
      await api("/auth/password", {
        method: "POST",
        body: { currentPassword: passwords.currentPassword, newPassword: passwords.newPassword },
      });
      setPasswords({ currentPassword: "", newPassword: "", confirm: "" });
      toast("Senha alterada.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível alterar a senha.", "error");
    } finally {
      setSavingPassword(false);
    }
  };

  const cancelSubscription = async () => {
    try {
      const res = await api<{ message: string }>("/subscriptions/cancel", { method: "POST" });
      toast(res.message, "success");
      setConfirmCancel(false);
      await Promise.all([refresh(), loadData()]);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível cancelar.", "error");
    }
  };

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: "perfil", label: "Perfil", icon: "user" },
    { id: "assinatura", label: "Assinatura", icon: "crown" },
    { id: "pedidos", label: "Pedidos", icon: "box" },
    { id: "seguranca", label: "Segurança", icon: "lock" },
  ];

  return (
    <div className="container-x py-10 sm:py-14">
      <div className="card mb-6 flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet to-pink font-display text-xl font-bold">
            {user.name.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <h1 className="font-display text-xl font-bold">{user.name}</h1>
            <p className="text-xs text-mist">{user.email}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {user.instagram && <span className="chip">@{user.instagram}</span>}
              {boot.subscription ? (
                <span className="chip chip-green">
                  <Icon name="crown" className="h-3 w-3" /> {boot.subscription.planName}
                </span>
              ) : (
                <span className="chip chip-muted">Sem assinatura</span>
              )}
              {(user.role === "admin" || user.role === "superadmin") && (
                <Link to="/admin" className="chip chip-flame">
                  <Icon name="shield" className="h-3 w-3" /> Admin
                </Link>
              )}
            </div>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          icon="logout"
          onClick={async () => {
            await logout();
            navigate("/");
          }}
        >
          Sair
        </Button>
      </div>

      <div className="mb-5 flex gap-1.5 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setTab(t.id);
              window.location.hash = t.id;
            }}
            className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition ${
              tab === t.id
                ? "bg-white text-ink"
                : "border border-white/10 bg-white/5 text-white/70 hover:bg-white/10"
            }`}
          >
            <Icon name={t.icon} className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </div>

      {tab === "perfil" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card p-5">
            <h2 className="mb-1 font-display text-sm font-semibold">Dados pessoais</h2>
            <p className="mb-4 text-[0.72rem] text-mist">Seu nome aparece na mensagem do pedido.</p>
            <Field label="Nome completo" htmlFor="acc-name">
              <Input id="acc-name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="mt-4 flex justify-end">
              <Button size="sm" loading={savingProfile} onClick={() => void saveName()}>
                Salvar
              </Button>
            </div>
          </div>

          <div className="card p-5">
            <h2 className="mb-1 font-display text-sm font-semibold">Instagram de entrega</h2>
            <p className="mb-4 text-[0.72rem] text-mist">
              Usado em todos os pedidos. Limite de 3 alterações a cada 30 dias.
            </p>
            <Field label="@ do Instagram" htmlFor="acc-ig">
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mist">@</span>
                <Input
                  id="acc-ig"
                  value={instagram.replace(/^@/, "")}
                  onChange={(e) => setInstagram(e.target.value.replace(/^@/, ""))}
                  className="pl-8"
                  placeholder="seu.perfil"
                />
              </div>
            </Field>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[0.68rem] text-mist">
              <span className="chip chip-muted">
                {user.instagramChanges} alteração(ões)
                {user.instagramChangedAt ? ` · última em ${dateBR(user.instagramChangedAt)}` : ""}
              </span>
            </div>
            <div className="mt-4 flex justify-end">
              <Button size="sm" loading={savingProfile} onClick={() => void saveInstagram()}>
                Atualizar @
              </Button>
            </div>
          </div>
        </div>
      )}

      {tab === "assinatura" && (
        <div className="space-y-4">
          {current ? (
            <div className="card p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-lg font-bold">{current.planName}</h2>
                    <Chip tone={current.cancelledAt ? "chip-flame" : "chip-green"}>
                      {current.cancelledAt ? "Cancelada" : "Ativa"}
                    </Chip>
                  </div>
                  <p className="mt-1 text-xs text-mist">
                    {current.price}/mês · {current.discountPercent}% de desconto no catálogo
                  </p>
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                    <div>
                      <dt className="text-mist">Início</dt>
                      <dd className="mt-0.5 font-medium">{dateBR(current.startedAt)}</dd>
                    </div>
                    <div>
                      <dt className="text-mist">Vence em</dt>
                      <dd className="mt-0.5 font-medium">{dateBR(current.periodEnd)}</dd>
                    </div>
                    <div>
                      <dt className="text-mist">Renovação</dt>
                      <dd className="mt-0.5 font-medium">{dateBR(current.nextRenewalAt)}</dd>
                    </div>
                    <div>
                      <dt className="text-mist">Status</dt>
                      <dd className="mt-0.5 font-medium">{STATUS_LABELS[current.status] ?? current.status}</dd>
                    </div>
                  </dl>
                  {current.cancelledAt && (
                    <p className="mt-4 text-[0.72rem] text-flame">
                      Cancelamento solicitado — benefícios válidos até {dateBR(current.periodEnd)}.
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col gap-2">
                  <Link to="/planos" className="btn btn-soft btn-sm">
                    Mudar de plano
                  </Link>
                  {!current.cancelledAt && (
                    <Button variant="danger" size="sm" onClick={() => setConfirmCancel(true)}>
                      Cancelar assinatura
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <EmptyState
              icon="crown"
              title="Você ainda não tem uma assinatura ativa"
              description="Assinantes recebem desconto automático no catálogo e histórico completo de pagamentos."
              action={
                <Link to="/planos" className="btn btn-primary">
                  Ver planos
                </Link>
              }
            />
          )}

          {pending && (
            <div className="card p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-sm font-semibold">
                  Solicitação em andamento · {pending.planName}
                </h2>
                <Chip tone="chip-flame">{STATUS_LABELS[pending.status]}</Chip>
              </div>
              <p className="mt-1 text-[0.72rem] text-mist">
                {pending.changeType === "upgrade"
                  ? "Upgrade aguardando confirmação de pagamento."
                  : pending.changeType === "downgrade"
                    ? "Downgrade agendado para a próxima renovação."
                    : "Assinatura aguardando confirmação de pagamento."}
              </p>
              <ul className="mt-4 space-y-2">
                {pending.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-xs">
                    <span className="text-mist">
                      {p.kind === "upgrade_upfront"
                        ? "Entrada do upgrade"
                        : p.kind === "upgrade_balance"
                          ? "Saldo na próxima mensalidade"
                          : "Mensalidade"}
                      {p.dueAt ? ` · vence ${dateBR(p.dueAt)}` : ""}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="font-semibold">{p.amount}</span>
                      <Chip tone={STATUS_TONE[p.status]}>{STATUS_LABELS[p.status] ?? p.status}</Chip>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-4">
                <Alert tone="info">
                  A confirmação é feita pela equipe após o pagamento combinado no atendimento. Nenhuma cobrança é
                  automática.
                </Alert>
              </div>
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="border-b border-white/8 px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold">Histórico de assinaturas</h2>
            </div>
            {!sub ? (
              <div className="p-5">
                <Skeleton className="h-16 w-full" />
              </div>
            ) : sub.history.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-mist">Nenhum histórico ainda.</p>
            ) : (
              <div className="tbl-wrap border-0">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Plano</th>
                      <th>Status</th>
                      <th>Tipo</th>
                      <th>Início</th>
                      <th>Fim</th>
                      <th>Criada em</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sub.history.map((h) => (
                      <tr key={h.id}>
                        <td className="font-medium">{h.planName}</td>
                        <td>
                          <Chip tone={STATUS_TONE[h.status]}>{STATUS_LABELS[h.status] ?? h.status}</Chip>
                        </td>
                        <td className="capitalize text-mist">{h.changeType}</td>
                        <td className="text-mist">{dateBR(h.startedAt)}</td>
                        <td className="text-mist">{dateBR(h.periodEnd)}</td>
                        <td className="text-mist">{dateTimeBR(h.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {sub && sub.payments.length > 0 && (
            <div className="card overflow-hidden">
              <div className="border-b border-white/8 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold">Pagamentos registrados</h2>
              </div>
              <div className="tbl-wrap border-0">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Valor</th>
                      <th>Tipo</th>
                      <th>Status</th>
                      <th>Vencimento</th>
                      <th>Pago em</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sub.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="font-medium">{p.amount}</td>
                        <td className="capitalize text-mist">{p.kind.replace(/_/g, " ")}</td>
                        <td>
                          <Chip tone={STATUS_TONE[p.status]}>{STATUS_LABELS[p.status] ?? p.status}</Chip>
                        </td>
                        <td className="text-mist">{dateBR(p.dueAt)}</td>
                        <td className="text-mist">{dateBR(p.paidAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "pedidos" && (
        <div id="pedidos" className="space-y-3">
          {!orders ? (
            <Skeleton className="h-40 w-full rounded-2xl" />
          ) : orders.length === 0 ? (
            <EmptyState
              icon="box"
              title="Nenhum pedido ainda"
              description="Quando você fizer um pedido, ele aparecerá aqui com código e status."
              action={
                <Link to="/catalogo" className="btn btn-primary">
                  Explorar catálogo
                </Link>
              }
            />
          ) : (
            orders.map((order) => (
              <div key={order.id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-bold">#{order.code}</span>
                    <Chip tone={STATUS_TONE[order.status]}>{order.statusLabel}</Chip>
                  </div>
                  <p className="mt-1 text-[0.72rem] text-mist">
                    {dateTimeBR(order.createdAt)} · {order.items.map((i) => `${i.quantity} ${i.categoryName.toLowerCase()}`).join(", ")}
                  </p>
                  <p className="text-[0.68rem] text-mist">Instagram: @{order.instagram}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-display text-base font-bold">{order.total}</span>
                  <Link to={`/pedido/${order.code}`} className="btn btn-ghost btn-sm">
                    Detalhes
                  </Link>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "seguranca" && (
        <div className="max-w-lg">
          <div className="card p-5">
            <h2 className="mb-1 font-display text-sm font-semibold">Alterar senha</h2>
            <p className="mb-4 text-[0.72rem] text-mist">
              Ao trocar a senha, as outras sessões são encerradas por segurança.
            </p>
            <div className="space-y-3">
              <Field label="Senha atual" htmlFor="cur-pass">
                <Input
                  id="cur-pass"
                  type="password"
                  value={passwords.currentPassword}
                  onChange={(e) => setPasswords((p) => ({ ...p, currentPassword: e.target.value }))}
                  autoComplete="current-password"
                />
              </Field>
              <Field label="Nova senha" htmlFor="new-pass">
                <Input
                  id="new-pass"
                  type="password"
                  value={passwords.newPassword}
                  onChange={(e) => setPasswords((p) => ({ ...p, newPassword: e.target.value }))}
                  autoComplete="new-password"
                />
              </Field>
              <Field label="Confirmar nova senha" htmlFor="conf-pass">
                <Input
                  id="conf-pass"
                  type="password"
                  value={passwords.confirm}
                  onChange={(e) => setPasswords((p) => ({ ...p, confirm: e.target.value }))}
                  autoComplete="new-password"
                />
              </Field>
            </div>
            <div className="mt-4 flex justify-end">
              <Button size="sm" loading={savingPassword} onClick={() => void savePassword()}>
                Alterar senha
              </Button>
            </div>
          </div>
        </div>
      )}

      <Modal
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancelar assinatura"
        description="Os benefícios permanecem até o fim do período já contratado."
        footer={
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="ghost" block onClick={() => setConfirmCancel(false)}>
              Manter assinatura
            </Button>
            <Button variant="danger" block onClick={() => void cancelSubscription()}>
              Confirmar cancelamento
            </Button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-mist">
          Após o cancelamento, o desconto continua ativo até{" "}
          <strong className="text-white">{dateBR(current?.periodEnd)}</strong>. Depois dessa data, os preços do
          catálogo voltam ao valor normal e não haverá nova cobrança.
        </p>
      </Modal>
    </div>
  );
}
