import { useEffect, useState } from "react";
import { ApiError, dateBR, dateTimeBR, STATUS_TONE, API_BASE } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Alert, Button, Chip, CopyButton, Field, Input, Modal, Select, Textarea } from "@/components/ui";
import { AdminError, AdminLoading, ConfirmAction, useAdminData, useSaver } from "./shared";

type UserRow = {
  id: string;
  name: string;
  email: string;
  instagram: string | null;
  instagramFollowers: number | null;
  role: string;
  status: string;
  instagramChanges: number;
  createdAt: string;
  plan: string | null;
  orders: number;
  totalSpent: number;
};

type UserDetail = {
  user: UserRow;
  orders: { code: string; status: string; total_cents: number; created_at: string; instagram: string }[];
  subscriptions: { id: string; plan_name: string; status: string; created_at: string }[];
  coupons: { code: string; discount_cents: number; created_at: string }[];
  logs: { id: string; action: string; created_at: string; details: string | null }[];
};

export default function UsersAdmin() {
  const { boot } = useApp();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newAdmin, setNewAdmin] = useState({ name: "", email: "", password: "", role: "admin" });
  const [creatingBusy, setCreatingBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const { data, loading, error, reload } = useAdminData<{ users: UserRow[] }>(
    `/admin/users?q=${encodeURIComponent(debounced)}`,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Pessoas</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Usuários</h1>
          <p className="mt-1 text-xs text-mist">
            {boot?.user?.role === "superadmin"
              ? "Como superadministrador, você pode alterar permissões e bloquear contas."
              : "Somente superadministradores alteram permissões. Você pode bloquear contas."}
          </p>
        </div>
        <div className="flex gap-2">
          {boot?.user?.role === "superadmin" && (
            <button onClick={() => setCreating(true)} className="btn btn-primary btn-sm">
              <Icon name="plus" className="h-3.5 w-3.5" /> Criar administrador
            </button>
          )}
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
        </div>
      </div>

      <div className="card flex items-center gap-2 p-3">
        <div className="relative flex-1">
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mist" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por nome, e-mail ou @…"
            className="py-2 pl-9 text-xs"
          />
        </div>
        {data && <span className="chip shrink-0">{data.users.length} contas</span>}
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={5} />
      ) : data.users.length === 0 ? (
        <div className="card p-10 text-center text-sm text-mist">Nenhum usuário encontrado.</div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Instagram</th>
                <th>Seguidores</th>
                <th>Plano</th>
                <th>Pedidos</th>
                <th>Total gasto</th>
                <th>Permissão</th>
                <th>Status</th>
                <th>Cadastro</th>
                <th className="tbl-actions text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <tr key={user.id}>
                  <td data-label="Nome">
                    <p className="font-medium">{user.name}</p>
                    <p className="text-[0.66rem] text-mist">{user.email}</p>
                  </td>
                  <td data-label="Instagram" className="text-mist">{user.instagram ? `@${user.instagram}` : "—"}</td>
                  <td data-label="Seguidores" className="text-mist">{user.instagramFollowers === null || user.instagramFollowers === undefined ? "—" : user.instagramFollowers.toLocaleString("pt-BR")}</td>
                  <td data-label="Plano">{user.plan ? <Chip tone="chip-violet">{user.plan}</Chip> : <span className="text-mist">—</span>}</td>
                  <td data-label="Pedidos">{user.orders}</td>
                  <td data-label="Total gasto">{(user.totalSpent / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td>
                  <td data-label="Permissão" className="capitalize text-mist">{user.role}</td>
                  <td data-label="Status">
                    <Chip tone={user.status === "active" ? "chip-green" : "chip-pink"}>
                      {user.status === "active" ? "ativo" : "bloqueado"}
                    </Chip>
                  </td>
                  <td data-label="Cadastro" className="text-[0.7rem] text-mist">{dateBR(user.createdAt)}</td>
                  <td data-label="Ações" className="text-right">
                    <button className="btn btn-ghost btn-sm" onClick={() => setSelected(user.id)}>
                      Abrir
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <UserDetailModal
          id={selected}
          onClose={() => setSelected(null)}
          onChanged={() => void reload()}
        />
      )}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="Criar administrador"
        description="A nova conta terá acesso ao painel administrativo."
      >
        <div className="space-y-3">
          <Field label="Nome completo" htmlFor="new-admin-name">
            <Input
              id="new-admin-name"
              value={newAdmin.name}
              onChange={(e) => setNewAdmin((a) => ({ ...a, name: e.target.value }))}
              placeholder="Nome do administrador"
            />
          </Field>
          <Field label="E-mail" htmlFor="new-admin-email">
            <Input
              id="new-admin-email"
              type="email"
              value={newAdmin.email}
              onChange={(e) => setNewAdmin((a) => ({ ...a, email: e.target.value }))}
              placeholder="email@exemplo.com"
            />
          </Field>
          <Field label="Senha" htmlFor="new-admin-pass">
            <Input
              id="new-admin-pass"
              type="password"
              value={newAdmin.password}
              onChange={(e) => setNewAdmin((a) => ({ ...a, password: e.target.value }))}
              placeholder="Mínimo 8 caracteres, letras e números"
            />
          </Field>
          <Field label="Permissão" htmlFor="new-admin-role">
            <Select
              id="new-admin-role"
              value={newAdmin.role}
              onChange={(e) => setNewAdmin((a) => ({ ...a, role: e.target.value }))}
            >
              <option value="admin">Administrador</option>
              <option value="superadmin">Superadministrador (CEO)</option>
            </Select>
          </Field>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setCreating(false)}>
            Cancelar
          </Button>
          <Button
            size="sm"
            loading={creatingBusy}
            onClick={async () => {
              setCreatingBusy(true);
              try {
                const res = await fetch(`${API_BASE}/api/admin/users`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  credentials: "include",
                  body: JSON.stringify(newAdmin),
                });
                if (!res.ok) throw new Error((await res.json()).error ?? "Falha ao criar administrador");
                toast("Administrador criado com sucesso.", "success");
                setCreating(false);
                setNewAdmin({ name: "", email: "", password: "", role: "admin" });
                await reload();
              } catch (err) {
                toast(err instanceof Error ? err.message : "Não foi possível criar o administrador.", "error");
              } finally {
                setCreatingBusy(false);
              }
            }}
          >
            Criar
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function UserDetailModal({
  id,
  onClose,
  onChanged,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { data, loading, error, reload } = useAdminData<UserDetail>(`/admin/users/${id}`);
  const { boot } = useApp();
  const { save, busy } = useSaver();
  const toast = useToast();
  const [notes, setNotes] = useState("");
  const [resetLink, setResetLink] = useState<string | null>(null);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [pendingRole, setPendingRole] = useState<string | null>(null);
  const [pendingBlock, setPendingBlock] = useState(false);
  const [pendingReset, setPendingReset] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(false);
  const [pendingHistory, setPendingHistory] = useState(false);

  useEffect(() => {
    if (!data) return;
    setNotes("");
  }, [data]);

  const isSuper = boot?.user?.role === "superadmin";

  const patch = async (payload: Record<string, unknown>, success: string) => {
    const ok = await save("patch", () =>
      fetch(`${API_BASE}/api/admin/users/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
      }),
    );
    if (ok) {
      toast(success, "success");
      await reload();
      onChanged();
    }
  };

  return (
    <Modal open onClose={onClose} size="xl" title={data ? data.user.name : "Usuário"} description={data?.user.email}>
      {error && <AdminError message={error} onRetry={() => void reload()} />}
      {loading || !data ? (
        <AdminLoading rows={3} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={data.user.status === "active" ? "chip-green" : "chip-pink"}>
              {data.user.status === "active" ? "ativo" : "bloqueado"}
            </Chip>
            <span className="chip capitalize">{data.user.role}</span>
            {data.user.instagram && <span className="chip">@{data.user.instagram}</span>}
            {data.user.plan && <span className="chip chip-violet">Plano {data.user.plan}</span>}
            <span className="chip chip-muted">{data.user.instagramChanges} alterações de @</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Permissão" htmlFor="u-role">
              <Select
                id="u-role"
                value={data.user.role}
                disabled={!isSuper || data.user.role === "superadmin"}
                onChange={(e) => setPendingRole(e.target.value)}
              >
                <option value="user">Usuário</option>
                <option value="admin">Administrador</option>
              </Select>
            </Field>
            <div className="flex items-end gap-2">
              <Button
                variant={data.user.status === "active" ? "danger" : "soft"}
                block
                loading={busy === "patch"}
                disabled={data.user.role === "superadmin"}
                onClick={() => setPendingBlock(true)}
              >
                {data.user.status === "active" ? "Bloquear conta" : "Desbloquear conta"}
              </Button>
            </div>
            {isSuper && data.user.role !== "superadmin" && (
              <div className="flex items-end">
                <Button variant="danger" block onClick={() => setPendingDelete(true)}>
                  Excluir conta
                </Button>
              </div>
            )}
            {isSuper && (
              <div className="flex items-end">
                <Button variant="ghost" block onClick={() => setPendingHistory(true)}>
                  Apagar histórico de assinaturas
                </Button>
              </div>
            )}
          </div>

          {!isSuper && (
            <Alert tone="info">
              Apenas superadministradores podem conceder ou remover permissões administrativas.
            </Alert>
          )}

          <div>
            <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">Pedidos</p>
            {data.orders.length === 0 ? (
              <p className="text-xs text-mist">Nenhum pedido.</p>
            ) : (
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Status</th>
                      <th>Total</th>
                      <th>Instagram</th>
                      <th>Data</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.orders.map((o) => (
                      <tr key={o.code}>
                        <td data-label="Código" className="font-semibold">#{o.code}</td>
                        <td data-label="Status">
                          <Chip tone={STATUS_TONE[o.status]}>{o.status}</Chip>
                        </td>
                        <td data-label="Total">{(o.total_cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td>
                        <td data-label="Instagram" className="text-mist">@{o.instagram}</td>
                        <td data-label="Data" className="text-[0.7rem] text-mist">{dateTimeBR(o.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">Assinaturas</p>
              {data.subscriptions.length === 0 ? (
                <p className="text-xs text-mist">Nenhuma assinatura.</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.subscriptions.map((s) => (
                    <li key={s.id} className="flex items-center justify-between rounded-lg border border-vetiver/8 px-2.5 py-1.5 text-[0.72rem]">
                      <span>{s.plan_name}</span>
                      <Chip tone={STATUS_TONE[s.status]}>{s.status}</Chip>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">Cupons usados</p>
              {data.coupons.length === 0 ? (
                <p className="text-xs text-mist">Nenhum cupom.</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.coupons.map((c, i) => (
                    <li key={`${c.code}-${i}`} className="flex items-center justify-between rounded-lg border border-vetiver/8 px-2.5 py-1.5 text-[0.72rem]">
                      <span className="font-semibold tracking-wide">{c.code}</span>
                      <span className="text-mist">
                        −{(c.discount_cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-flame/25 bg-flame/8 p-3.5">
            <p className="text-[0.72rem] font-semibold text-[#E3A03A]">Redefinição de senha</p>
            <p className="mt-1 text-[0.68rem] leading-relaxed text-[#E3A03A]/85">
              O link não aparece na tela de recuperação nem na resposta pública. Gere aqui e entregue por um canal
              seguro: expira em 1 hora e só pode ser usado uma vez.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                loading={generatingLink}
                onClick={() => setPendingReset(true)}
              >
                Gerar link de redefinição
              </Button>
              {resetLink && <CopyButton value={`${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}${resetLink}`} label="Copiar link" />}
            </div>
            {resetLink && (
              <p className="mt-2 break-all rounded-lg bg-vetiver/6 px-2.5 py-2 text-[0.66rem] text-bark/75">
                {resetLink}
              </p>
            )}
          </div>

          <div>
            <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">Observações internas</p>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anotações sobre esta conta" />
            <div className="mt-2 flex justify-end">
              <Button size="sm" loading={busy === "patch"} onClick={() => void patch({ notes }, "Observação salva.")}>
                Salvar observação
              </Button>
            </div>
          </div>

          <div>
            <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-mist">Atividade</p>
            {data.logs.length === 0 ? (
              <p className="text-xs text-mist">Sem registros.</p>
            ) : (
              <ul className="max-h-40 space-y-1 overflow-auto text-[0.68rem] text-mist">
                {data.logs.map((l) => (
                  <li key={l.id} className="flex justify-between gap-3">
                    <span className="text-bark/70">{l.action}</span>
                    <span>{dateTimeBR(l.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <ConfirmAction
        open={!!pendingRole}
        title={`Alterar permissão para ${pendingRole === "admin" ? "administrador" : "usuário"}?`}
        question="A permissão define o que a conta pode alterar no painel."
        consequences={[
          pendingRole === "admin"
            ? "A conta passa a acessar o painel administrativo."
            : "A conta perde o acesso ao painel administrativo.",
          "A alteração é registrada no log de auditoria.",
        ]}
        confirmLabel="Alterar permissão"
        onClose={() => setPendingRole(null)}
        onConfirm={async () => {
          if (pendingRole) await patch({ role: pendingRole }, "Permissão atualizada.");
          setPendingRole(null);
        }}
      />

      <ConfirmAction
        open={pendingBlock}
        title={data?.user.status === "active" ? "Bloquear conta?" : "Desbloquear conta?"}
        question={
          data?.user.status === "active"
            ? "A pessoa não conseguirá entrar nem usar o painel."
            : "A conta volta a ter acesso normal."
        }
        consequences={[
          data?.user.status === "active"
            ? "Pedidos e assinaturas existentes não são apagados."
            : "O histórico de atividade é mantido.",
        ]}
        confirmLabel={data?.user.status === "active" ? "Bloquear" : "Desbloquear"}
        variant={data?.user.status === "active" ? "danger" : "soft"}
        onClose={() => setPendingBlock(false)}
        onConfirm={async () => {
          await patch(
            { status: data?.user.status === "active" ? "blocked" : "active" },
            data?.user.status === "active" ? "Conta bloqueada." : "Conta desbloqueada.",
          );
          setPendingBlock(false);
        }}
      />

      <ConfirmAction
        open={pendingReset}
        title="Gerar link de redefinição de senha?"
        question="O link expira em 1 hora e só pode ser usado uma vez. Entregue por um canal seguro."
        consequences={[
          "O link anterior (se houver) continua válido até expirar.",
          "A nova senha substitui a atual ao ser usada.",
        ]}
        confirmLabel="Gerar link"
        onClose={() => setPendingReset(false)}
        onConfirm={async () => {
          setGeneratingLink(true);
          try {
            const res = await fetch(`${API_BASE}/api/admin/users/${id}/password-reset`, {
              method: "POST",
              credentials: "include",
            }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao gerar link");
              return r.json();
            });
            setResetLink(res.resetUrl);
            toast("Link gerado. Expira em 1 hora.", "success");
          } catch (err) {
            toast(err instanceof ApiError ? err.message : "Não foi possível gerar o link.", "error");
          } finally {
            setGeneratingLink(false);
            setPendingReset(false);
          }
        }}
      />

      <ConfirmAction
        open={pendingHistory}
        title="Apagar histórico de assinaturas?"
        question="Todas as assinaturas e pagamentos de assinatura deste usuário serão removidos."
        consequences={[
          "Pedidos e demais dados da conta não são afetados.",
          "A ação é registrada no log de auditoria.",
        ]}
        confirmLabel="Apagar histórico"
        variant="danger"
        onClose={() => setPendingHistory(false)}
        onConfirm={async () => {
          try {
            const res = await fetch(`${API_BASE}/api/admin/users/${id}/subscriptions`, {
              method: "DELETE",
              credentials: "include",
            });
            if (!res.ok) throw new Error((await res.json()).error ?? "Falha ao apagar histórico");
            toast("Histórico de assinaturas apagado.", "success");
            setPendingHistory(false);
            await reload();
            onChanged();
          } catch (err) {
            toast(err instanceof Error ? err.message : "Não foi possível apagar o histórico.", "error");
            setPendingHistory(false);
          }
        }}
      />

      <ConfirmAction
        open={pendingDelete}
        title="Excluir conta permanentemente?"
        question="Esta ação não pode ser desfeita."
        consequences={[
          "Pedidos, assinaturas, cupons e histórico da conta serão removidos.",
          "A exclusão é registrada no log de auditoria.",
        ]}
        confirmLabel="Excluir conta"
        variant="danger"
        onClose={() => setPendingDelete(false)}
        onConfirm={async () => {
          try {
            const res = await fetch(`${API_BASE}/api/admin/users/${id}`, {
              method: "DELETE",
              credentials: "include",
            });
            if (!res.ok) throw new Error((await res.json()).error ?? "Falha ao excluir");
            toast("Conta excluída.", "success");
            setPendingDelete(false);
            onClose();
            onChanged();
          } catch (err) {
            toast(err instanceof Error ? err.message : "Não foi possível excluir a conta.", "error");
            setPendingDelete(false);
          }
        }}
      />
    </Modal>
  );
}
