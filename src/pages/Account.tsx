import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError, dateBR, dateTimeBR, money, STATUS_LABELS, STATUS_TONE } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import type { EventChannel, EventsPayload, OrderView, PublicUser, SubscriptionPayload } from "@/lib/types";
import { Icon, InstagramIcon, TikTokIcon } from "@/components/icons";
import { Alert, Button, Chip, EmptyState, Field, Input, Modal, Select, Skeleton, Textarea } from "@/components/ui";
import { TicketChannelCards } from "@/components/EventTicketCards";
import { UserAvatar } from "@/components/UserAvatar";
import { AVATARS } from "@/lib/avatar";
import { applyAppearance, normalizeAppearance, type Appearance } from "@/lib/appearance";
import { affiliateInviteLink, affiliateLink, referralLink } from "@/lib/referral";

type Tab = "perfil" | "assinatura" | "pedidos" | "evento" | "colaborador" | "afiliados" | "afiliado" | "seguranca";

const PREMIUM_GROUP_URL = "https://chat.whatsapp.com/JBzsqe0iE490XhDT0pUpMV";

type CollaboratorMessage = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
};

type CollaboratorAward = {
  month: string;
  monthLabel: string;
  couponCode: string;
  discountLabel: string;
  endsAt: string | null;
  grantedAt: string;
  collectedAt: string | null;
};

type CollaboratorView = {
  name: string;
  status: string;
  commissionPercent: number;
  couponCode: string;
  couponDiscountLabel: string;
  couponStatus: string;
  couponDescription: string | null;
  couponEndsAt: string | null;
  couponCategoryId: string | null;
  faturamentoCents: number;
  faturamentoOrders: number;
  pendingCents: number;
  pendingOrders: number;
  unreadMessages: number;
  award: CollaboratorAward | null;
  messages: CollaboratorMessage[];
};

type AffiliateStats = {
  salesCount: number;
  salesCents: number;
  generatedProfitCents: number;
};

type AffiliateMilestone = {
  milestone: number;
  percent: number;
  couponCode: string;
  endsAt: string | null;
  createdAt: string;
};

type AffiliatePrize = {
  type: "followers" | "views" | "likes";
  quantity: number;
  status: string;
  releasedAt: string | null;
  claimedAt: string | null;
};

type AffiliateGoal = {
  goal: number;
  reached: boolean;
  remaining: number;
  prize: AffiliatePrize | null;
};

type AffiliateRewards = {
  salesCount: number;
  milestones: AffiliateMilestone[];
  nextMilestone: { milestone: number; remaining: number };
  goals: AffiliateGoal[];
};

type CollaboratorAffiliate = {
  id: string;
  name: string;
  email: string;
  code: string;
  status: string;
  commissionPercent: number;
  createdAt: string;
  confirmed: AffiliateStats;
  pending: AffiliateStats;
  rewards: AffiliateRewards;
};

type CollaboratorAffiliates = {
  affiliates: CollaboratorAffiliate[];
  summary: {
    activeCount: number;
    totalCount: number;
    salesCount: number;
    salesCents: number;
    generatedProfitCents: number;
    couponsGranted: number;
    prizesReleased: number;
    prizesClaimed: number;
  };
  inviteCode: string;
};

type AffiliateCommission = {
  orderCode: string;
  orderStatus: string;
  orderTotalCents: number;
  generatedProfitCents: number;
  createdAt: string;
};

type AffiliateView = {
  id: string;
  code: string;
  status: string;
  commissionPercent: number;
  name: string;
  email: string;
  collaboratorName: string;
  collaboratorCouponCode: string;
  createdAt: string;
  confirmed: AffiliateStats;
  pending: AffiliateStats;
  rewards: AffiliateRewards;
  commissions: AffiliateCommission[];
};

export default function Account() {
  const { boot, loading, refresh, setBoot, logout } = useApp();
  const toast = useToast();
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>(() => {
    const hash = window.location.hash.replace("#", "");
    return (["perfil", "assinatura", "pedidos", "evento", "colaborador", "afiliados", "afiliado", "seguranca"].includes(hash)
      ? hash
      : "perfil") as Tab;
  });
  const [sub, setSub] = useState<SubscriptionPayload | null>(null);
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [eventsData, setEventsData] = useState<EventsPayload | null>(null);
  const [choosingTicket, setChoosingTicket] = useState<{ grantId: string; channel: EventChannel } | null>(null);
  const [collab, setCollab] = useState<CollaboratorView | null>(null);
  const [collabCategory, setCollabCategory] = useState("");
  const [savingCollabCategory, setSavingCollabCategory] = useState(false);
  const [affiliatesData, setAffiliatesData] = useState<CollaboratorAffiliates | null>(null);
  const [affiliateView, setAffiliateView] = useState<AffiliateView | null>(null);
  const [affiliateEmail, setAffiliateEmail] = useState("");
  const [affiliating, setAffiliating] = useState(false);
  const [removingAffiliate, setRemovingAffiliate] = useState<string | null>(null);
  const [prizeAffiliate, setPrizeAffiliate] = useState<CollaboratorAffiliate | null>(null);
  const [prizeForm, setPrizeForm] = useState({ goal: "", type: "followers", quantity: "100" });
  const [savingPrize, setSavingPrize] = useState(false);
  const [claimingPrize, setClaimingPrize] = useState<number | null>(null);
  const [awardOpen, setAwardOpen] = useState(false);
  const [collectingAward, setCollectingAward] = useState(false);

  const [name, setName] = useState("");
  const [instagram, setInstagram] = useState("");
  const [nickname, setNickname] = useState("");
  const [bio, setBio] = useState("");
  const [avatar, setAvatar] = useState("");
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [savingAppearance, setSavingAppearance] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [passwords, setPasswords] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [savingPassword, setSavingPassword] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [renewing, setRenewing] = useState(false);

  const loadData = useCallback(async () => {
    // Uma rota fora do ar não pode esvaziar as outras abas.
    const [me, myOrders, myEvents, mine, myAffiliates, asAffiliate] = await Promise.allSettled([
      api<{ subscription: SubscriptionPayload }>("/auth/me"),
      api<{ orders: OrderView[] }>("/orders"),
      api<EventsPayload>("/eventos/me"),
      api<{ collaborator: CollaboratorView | null }>("/collaborator/me"),
      api<CollaboratorAffiliates>("/collaborator/affiliates"),
      api<{ affiliate: AffiliateView | null }>("/affiliate/me"),
    ]);
    if (me.status === "fulfilled") setSub(me.value.subscription);
    setOrders(myOrders.status === "fulfilled" ? myOrders.value.orders : []);
    setEventsData(myEvents.status === "fulfilled" ? myEvents.value : null);
    setCollab(mine.status === "fulfilled" ? mine.value.collaborator : null);
    setAffiliatesData(myAffiliates.status === "fulfilled" ? myAffiliates.value : null);
    setAffiliateView(asAffiliate.status === "fulfilled" ? asAffiliate.value.affiliate : null);
  }, []);

  useEffect(() => {
    if (!boot?.user) return;
    setName(boot.user.name);
    setInstagram(boot.user.instagram ?? "");
    setNickname(boot.user.nickname ?? "");
    setBio(boot.user.bio ?? "");
    setAvatar(boot.user.avatar ?? "");
    void loadData();
  }, [boot?.user?.id, loadData]);

  useEffect(() => {
    document.title = `Minha conta · ${boot?.settings.platformName ?? "postsallay"}`;
  }, [boot]);

  const reloadEvents = useCallback(async () => {
    try {
      setEventsData(await api<EventsPayload>("/eventos/me"));
    } catch {
      /* mantém o estado anterior */
    }
  }, []);

  const chooseEventCard = async (grantId: string, channel: EventChannel) => {
    setChoosingTicket({ grantId, channel });
    try {
      const res = await api<{ ok: boolean; message?: string; events: EventsPayload }>("/eventos/choose", {
        method: "POST",
        body: { grantId, channel },
      });
      setEventsData(res.events);
      toast(res.message || "Card escolhido.", "success");
      window.dispatchEvent(new CustomEvent("postsallay:events-changed"));
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível escolher o card.", "error");
    } finally {
      setChoosingTicket(null);
    }
  };

  // Precisa ficar antes dos returns: a ordem dos hooks não pode mudar entre renders.
  useEffect(() => {
    if (!boot?.user) return;
    const onEventsChanged = () => void reloadEvents();
    window.addEventListener("postsallay:events-changed", onEventsChanged);
    window.addEventListener("postsallay:sync", onEventsChanged);
    return () => {
      window.removeEventListener("postsallay:events-changed", onEventsChanged);
      window.removeEventListener("postsallay:sync", onEventsChanged);
    };
  }, [boot?.user?.id, reloadEvents]);
  useEffect(() => {
    if (collab) setCollabCategory(collab.couponCategoryId ?? "");
  }, [collab?.couponCategoryId]);
  useEffect(() => {
    if (tab === "colaborador" && collab?.award && !collab.award.collectedAt) setAwardOpen(true);
  }, [tab, collab?.award]);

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
          <p className="mt-4 text-bark/70">
            A API do postsallay não está acessível neste momento. Tente novamente em instantes.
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
  const selectedPrizeGoal =
    prizeAffiliate?.rewards.goals.find((goal) => goal.goal === Number(prizeForm.goal)) ?? null;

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

  const savePersonal = async () => {
    setSavingPersonal(true);
    try {
      await api("/auth/profile", {
        method: "PATCH",
        body: { nickname: nickname.trim(), bio: bio.trim(), avatar: avatar || null },
      });
      await refresh();
      toast("Perfil atualizado.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível salvar o perfil.", "error");
    } finally {
      setSavingPersonal(false);
    }
  };

  const chooseAppearance = async (next: Appearance | null) => {
    const previous = boot ? normalizeAppearance(boot.user?.appearance ?? boot.settings.appearance) : null;
    setSavingAppearance(true);
    if (next) applyAppearance(next);
    try {
      // Usa a resposta do PATCH direto no estado: um refresh() em curso poderia
      // devolver o perfil antigo e desfazer o tema por alguns instantes.
      const res = await api<{ user: PublicUser }>("/auth/profile", { method: "PATCH", body: { appearance: next } });
      setBoot((prev) =>
        prev && prev.user && res?.user
          ? { ...prev, user: { ...prev.user, appearance: res.user.appearance } }
          : prev,
      );
      if (next === null && boot) applyAppearance(normalizeAppearance(boot.settings.appearance));
      toast(next === "classic" ? "Aparência Clássico aplicada na sua conta." : next === "verde" ? "Aparência Verde Elegante aplicada na sua conta." : "Aparência padrão do site aplicada.", "success");
    } catch (err) {
      // Reverte para o visual que valia antes do clique.
      if (previous) applyAppearance(previous);
      toast(err instanceof ApiError ? err.message : "Não foi possível salvar a aparência.", "error");
    } finally {
      setSavingAppearance(false);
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

  const markMessageRead = async (id: string) => {
    try {
      await api(`/collaborator/messages/${id}/read`, { method: "POST" });
      setCollab((prev) =>
        prev
          ? {
              ...prev,
              unreadMessages: Math.max(0, prev.unreadMessages - 1),
              messages: prev.messages.map((message) =>
                message.id === id ? { ...message, readAt: new Date().toISOString() } : message,
              ),
            }
          : prev,
      );
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível marcar a mensagem.", "error");
    }
  };

  const collectAward = async () => {
    setCollectingAward(true);
    try {
      await api("/collaborator/award/collect", { method: "POST" });
      setCollab((prev) =>
        prev && prev.award
          ? { ...prev, award: { ...prev.award, collectedAt: prev.award.collectedAt ?? new Date().toISOString() } }
          : prev,
      );
      setAwardOpen(false);
      toast("Cupom coletado! Ele já está liberado na sua conta.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível coletar o cupom.", "error");
    } finally {
      setCollectingAward(false);
    }
  };

  const saveCollabCategory = async () => {
    setSavingCollabCategory(true);
    try {
      await api("/collaborator/coupon", { method: "PATCH", body: { categoryId: collabCategory } });
      await loadData();
      toast("Categoria do cupom atualizada.", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível atualizar a categoria.", "error");
    } finally {
      setSavingCollabCategory(false);
    }
  };

  const addAffiliate = async () => {
    if (!affiliateEmail.trim()) {
      toast("Informe o e-mail da conta do afiliado.", "error");
      return;
    }
    setAffiliating(true);
    try {
      await api("/collaborator/affiliates", { method: "POST", body: { email: affiliateEmail.trim() } });
      setAffiliateEmail("");
      toast("Afiliado adicionado. A aba Afiliado já está liberada para ele.", "success");
      await loadData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível afiliar esta conta.", "error");
    } finally {
      setAffiliating(false);
    }
  };

  const removeAffiliate = async (id: string) => {
    if (!window.confirm("Remover este afiliado? Se já houver comissões, ele fica inativo para manter o histórico.")) {
      return;
    }
    setRemovingAffiliate(id);
    try {
      await api(`/collaborator/affiliates/${id}`, { method: "DELETE" });
      toast("Afiliado removido.", "success");
      await loadData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível remover o afiliado.", "error");
    } finally {
      setRemovingAffiliate(null);
    }
  };

  const openPrize = (affiliate: CollaboratorAffiliate) => {
    const reached = affiliate.rewards.goals.filter((goal) => goal.reached);
    const first = reached.find((goal) => !goal.prize) ?? reached[0];
    setPrizeForm({ goal: first ? String(first.goal) : "", type: "followers", quantity: "100" });
    setPrizeAffiliate(affiliate);
  };

  const releasePrize = async () => {
    if (!prizeAffiliate) return;
    const goal = Number(prizeForm.goal);
    if (!goal) {
      toast("Escolha uma meta que o afiliado já atingiu.", "error");
      return;
    }
    const quantity = Number(prizeForm.quantity);
    if (!Number.isFinite(quantity) || quantity < 1) {
      toast("Informe a quantidade do prêmio.", "error");
      return;
    }
    setSavingPrize(true);
    try {
      await api(`/collaborator/affiliates/${prizeAffiliate.id}/prizes`, {
        method: "POST",
        body: { goal, type: prizeForm.type, quantity },
      });
      toast("Prêmio liberado para o afiliado.", "success");
      setPrizeAffiliate(null);
      await loadData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível liberar o prêmio.", "error");
    } finally {
      setSavingPrize(false);
    }
  };

  const removePrize = async (goal: number) => {
    if (!prizeAffiliate) return;
    setSavingPrize(true);
    try {
      await api(`/collaborator/affiliates/${prizeAffiliate.id}/prizes/${goal}`, { method: "DELETE" });
      toast("Prêmio removido.", "success");
      setPrizeAffiliate(null);
      await loadData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível remover o prêmio.", "error");
    } finally {
      setSavingPrize(false);
    }
  };

  const claimPrize = async (goal: number) => {
    setClaimingPrize(goal);
    try {
      await api(`/affiliate/prizes/${goal}/claim`, { method: "POST" });
      toast("Prêmio resgatado. O colaborador foi avisado pelo painel.", "success");
      await loadData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível resgatar o prêmio.", "error");
    } finally {
      setClaimingPrize(null);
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

  const renewSubscription = async () => {
    setRenewing(true);
    try {
      const res = await api<{ message: string }>("/subscriptions/renew", { method: "POST" });
      toast(res.message, "success");
      await Promise.all([refresh(), loadData()]);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível solicitar a renovação.", "error");
    } finally {
      setRenewing(false);
    }
  };

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: "perfil", label: "Perfil", icon: "user" },
    { id: "assinatura", label: "Assinatura", icon: "crown" },
    { id: "pedidos", label: "Pedidos", icon: "box" },
    { id: "evento", label: "Evento", icon: "gift" },
    ...(collab
      ? [
          {
            id: "colaborador" as Tab,
            label: collab.unreadMessages > 0 ? `Colaborador (${collab.unreadMessages})` : "Colaborador",
            icon: "heart",
          },
          { id: "afiliados" as Tab, label: "Afiliados", icon: "users" },
        ]
      : []),
    ...(affiliateView ? [{ id: "afiliado" as Tab, label: "Afiliado", icon: "chart" }] : []),
    { id: "seguranca", label: "Segurança", icon: "lock" },
  ];

  return (
    <div className="container-x py-10 sm:py-14">
      <div className="card mb-6 flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <UserAvatar user={user} className="h-14 w-14 text-2xl" />
          <div>
            <h1 className="font-display text-xl font-bold">{user.nickname || user.name}</h1>
            <p className="text-xs text-mist">
              {user.nickname ? `${user.name} · ` : ""}
              {user.email}
            </p>
            {user.bio && <p className="mt-1 max-w-md text-[0.74rem] leading-snug text-bark/80">{user.bio}</p>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {user.nickname && <span className="chip">@{user.nickname}</span>}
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

      <div className="mb-5 flex flex-wrap gap-1.5 sm:flex-nowrap sm:overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setTab(t.id);
              window.location.hash = t.id;
            }}
            className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition ${
              tab === t.id
                ? "bg-vetiver text-ink"
                : "border border-vetiver/10 bg-vetiver/5 text-bark/70 hover:bg-vetiver/10"
            }`}
          >
            <Icon name={t.icon} className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </div>

      {tab === "perfil" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card p-5 lg:col-span-2">
            <div className="mb-1 flex items-center gap-3">
              <UserAvatar user={{ name: user.name, nickname, avatar }} className="h-12 w-12 text-xl" />
              <div>
                <h2 className="font-display text-sm font-semibold">Perfil</h2>
                <p className="text-[0.72rem] text-mist">
                  Apelido, avatar e bio. Seu apelido aparece no menu e na sua conta.
                </p>
              </div>
            </div>
            <div className="mt-4">
              <p className="mb-2 text-[0.72rem] font-semibold text-bark/80">Avatar</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={!avatar}
                  title="Usar inicial do nome"
                  onClick={() => setAvatar("")}
                  className={`flex h-11 w-11 items-center justify-center rounded-full border-2 bg-vetiver/5 text-[0.66rem] font-bold transition ${
                    !avatar ? "border-vetiver ring-2 ring-vetiver/30" : "border-vetiver/30 hover:border-vetiver"
                  }`}
                >
                  Inicial
                </button>
                {AVATARS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={avatar === item.id}
                    title={item.label}
                    aria-label={item.label}
                    onClick={() => setAvatar(item.id)}
                    className={`flex h-11 w-11 items-center justify-center rounded-full border-2 text-lg transition ${
                      avatar === item.id
                        ? "border-vetiver ring-2 ring-vetiver/30"
                        : "border-vetiver/30 hover:border-vetiver"
                    }`}
                    style={{ background: `linear-gradient(135deg, ${item.from}, ${item.to})` }}
                  >
                    {item.emoji}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Apelido" htmlFor="acc-nick" hint="2 a 24 caracteres. Deixe vazio para não usar.">
                <Input
                  id="acc-nick"
                  value={nickname}
                  maxLength={24}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="ex.: maria.silva"
                />
              </Field>
              <Field label="Bio" htmlFor="acc-bio" hint={`${bio.length}/160 caracteres`}>
                <Textarea
                  id="acc-bio"
                  rows={2}
                  value={bio}
                  maxLength={160}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Uma frase curta sobre você"
                />
              </Field>
            </div>
            <div className="mt-4 flex justify-end">
              <Button size="sm" loading={savingPersonal} onClick={() => void savePersonal()}>
                Salvar perfil
              </Button>
            </div>
          </div>

          <div className="card p-5 lg:col-span-2">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-sm font-semibold">Aparência</h2>
                <p className="text-[0.72rem] text-mist">
                  Escolha o visual da sua conta. A escolha fica salva no seu perfil e vale em todos os aparelhos.
                </p>
              </div>
              {user.appearance && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={savingAppearance}
                  onClick={() => void chooseAppearance(null)}
                >
                  Usar padrão do site
                </Button>
              )}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {(
                [
                  {
                    value: "verde" as Appearance,
                    name: "Verde Elegante",
                    description: "Fundo branco fosco com botões e linhas em verde vetiver.",
                    preview: (
                      <div className="flex h-20 w-full items-end gap-2 rounded-xl p-3" style={{ background: "#f4f3ef" }}>
                        <span className="h-7 flex-1 rounded-lg" style={{ background: "#5a6b4f" }} />
                        <span
                          className="h-10 flex-1 rounded-lg border"
                          style={{ borderColor: "#5a6b4f", background: "#ebe9e2" }}
                        />
                        <span className="h-5 flex-1 rounded-full" style={{ background: "#47573e" }} />
                      </div>
                    ),
                  },
                  {
                    value: "classic" as Appearance,
                    name: "Clássico",
                    description: "Aparência normal do site: fundo escuro com detalhes em violeta e rosa.",
                    preview: (
                      <div className="flex h-20 w-full items-end gap-2 rounded-xl p-3" style={{ background: "#090711" }}>
                        <span
                          className="h-7 flex-1 rounded-lg"
                          style={{ background: "linear-gradient(120deg, #812eff, #f12f9b)" }}
                        />
                        <span
                          className="h-10 flex-1 rounded-lg border"
                          style={{ borderColor: "rgba(255,255,255,0.16)", background: "rgba(255,255,255,0.07)" }}
                        />
                        <span className="h-5 flex-1 rounded-full" style={{ background: "#f12f9b" }} />
                      </div>
                    ),
                  },
                ]
              ).map((option) => {
                const active = (user.appearance ?? normalizeAppearance(boot.settings.appearance)) === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={savingAppearance}
                    aria-pressed={active}
                    onClick={() => void chooseAppearance(option.value)}
                    className={`rounded-2xl border-2 p-4 text-left transition ${
                      active
                        ? "border-vetiver bg-vetiver/10"
                        : "border-vetiver/45 bg-paper hover:border-vetiver hover:bg-vetiver/10"
                    }`}
                  >
                    <div className="overflow-hidden rounded-xl border border-vetiver/35">{option.preview}</div>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <span className="font-display text-base font-extrabold">{option.name}</span>
                      {active ? (
                        <span
                          className="rounded-full px-3 py-1 text-[0.66rem] font-bold uppercase tracking-wider"
                          style={{ background: "#2f3b2a", color: "#ffffff" }}
                        >
                          Em uso
                        </span>
                      ) : (
                        <span
                          className="rounded-full px-3 py-1 text-[0.66rem] font-bold uppercase tracking-wider"
                          style={{ background: "#3f4d39", color: "#ffffff" }}
                        >
                          Aplicar
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-[0.78rem] font-medium leading-relaxed text-bark/90">
                      {option.description}
                    </p>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-[0.7rem] text-mist">
              {user.appearance
                ? "Sua conta usa uma aparência própria."
                : "Você está usando o padrão do site. Escolha uma opção para personalizar sua conta."}
            </p>
          </div>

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
                  {current.preferencePrompt ? (
                    <p className="mt-2 text-[0.72rem] text-flame">
                      Escolha da rede de recebimento aguardando sua resposta no pop-up.
                    </p>
                  ) : current.channelPreference ? (
                    <p className="mt-2 text-[0.72rem] text-bark/75">
                      Rede escolhida para receber:{" "}
                      <strong>{current.channelPreference === "tiktok" ? "TikTok" : "Instagram"}</strong>{" "}
                      {current.channelPreferenceStatus === "kept"
                        ? "(mantida na renovação)"
                        : current.channelPreferenceStatus === "changed"
                          ? `(alterada${current.channelPreferencePrev ? ` de ${current.channelPreferencePrev === "tiktok" ? "TikTok" : "Instagram"}` : ""})`
                          : "(escolhida)"}.
                    </p>
                  ) : null}
                  {current.isPersonal && current.personalDescription && (
                    <pre className="mt-2 whitespace-pre-line font-sans text-[0.72rem] leading-relaxed text-bark/70">
                      {current.personalDescription}
                    </pre>
                  )}
                </div>
                <div className="flex shrink-0 flex-col gap-2">
                  <Link to="/planos" className="btn btn-soft btn-sm">
                    Mudar de plano
                  </Link>
                  {!pending && (
                    <Button variant="ghost" size="sm" loading={renewing} onClick={() => void renewSubscription()}>
                      Renovar assinatura
                    </Button>
                  )}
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

          {current?.planSlug === "premium" && (
            <div className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <Icon name="heart" className="h-4 w-4 text-[#2f6b4f]" />
                  <h2 className="font-display text-sm font-semibold">Grupo exclusivo Premium</h2>
                </div>
                <p className="mt-1 text-[0.72rem] leading-relaxed text-mist">
                  Seu plano Premium inclui o grupo exclusivo de assinantes no WhatsApp.
                  {current.cancelledAt ? " O acesso vale até o fim do período já contratado." : ""}
                </p>
              </div>
              <a
                href={PREMIUM_GROUP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm shrink-0"
              >
                Entrar no grupo
              </a>
            </div>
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
                    : pending.changeType === "renewal"
                      ? "Renovação aguardando confirmação de pagamento."
                      : "Assinatura aguardando confirmação de pagamento."}
              </p>
              {pending.isPersonal && pending.personalDescription && (
                <pre className="mt-3 whitespace-pre-line rounded-xl border border-vetiver/8 bg-vetiver/5 p-3 font-sans text-[0.72rem] leading-relaxed text-bark/75">
                  {pending.personalDescription}
                </pre>
              )}
              <ul className="mt-4 space-y-2">
                {pending.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between rounded-xl border border-vetiver/8 bg-vetiver/5 px-3 py-2 text-xs">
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
            <div className="border-b border-vetiver/8 px-5 py-3.5">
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
              <div className="border-b border-vetiver/8 px-5 py-3.5">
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
                  <p className="text-[0.68rem] text-mist">
                    {order.channel === "tiktok" ? "TikTok" : "Instagram"}: @{order.instagram}
                  </p>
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

      {tab === "evento" && (
        <div id="evento" className="space-y-4">
          <div className="card p-5 sm:p-6">
            <p className="eyebrow mb-1">Eventos</p>
            <h2 className="font-display text-lg font-bold">Ganhe tickets a cada compra</h2>
            <p className="mt-1 max-w-3xl text-[0.75rem] leading-relaxed text-mist">
              A conta é 1 ticket a cada R$ 5,00 do total, com no mínimo 1 por compra. Escolha um card e todos os
              tickets da compra vão para ele. Os eventos acontecem todo dia 1 e no último dia do mês.
            </p>
            <Link
              to="/eventos/regulamento"
              className="mt-2 inline-block text-[0.72rem] font-semibold text-bark underline"
            >
              Ler o regulamento e a entrega
            </Link>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="chip chip-green">1 ticket por compra</span>
              <span className="chip chip-green">1 a cada R$ 5,00</span>
              <span className="chip chip-muted">Dia 1 e último dia do mês</span>
            </div>
          </div>

          {!eventsData ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <Skeleton className="h-56 w-full rounded-2xl" />
              <Skeleton className="h-56 w-full rounded-2xl" />
            </div>
          ) : (
            <>
              {eventsData.pending.length > 0 && (
                <div className="card border-violet/30 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-sm font-semibold">Escolha o card dos seus tickets</h2>
                      <p className="mt-1 text-[0.72rem] text-mist">
                        Todos os tickets de cada compra vão para o card escolhido.
                      </p>
                    </div>
                    <Chip tone="chip-flame">
                      {eventsData.pendingTickets} {eventsData.pendingTickets === 1 ? "ticket" : "tickets"}{" "}
                      aguardando
                    </Chip>
                  </div>
                  <div className="mt-4 space-y-3">
                    {eventsData.pending.map((grant) => (
                      <div key={grant.id} className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-display text-sm font-bold">Pedido #{grant.orderCode}</p>
                          <span className="chip chip-green">
                            {grant.tickets} {grant.tickets === 1 ? "ticket" : "tickets"}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[0.68rem] text-mist">Compra confirmada de {grant.total}</p>
                        <div className="mt-3">
                          <TicketChannelCards
                            busyChannel={choosingTicket?.grantId === grant.id ? choosingTicket.channel : null}
                            onChoose={(channel) => void chooseEventCard(grant.id, channel)}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-4 lg:grid-cols-2">
                {eventsData.upcoming.map((event, index) => (
                  <div key={event.key} className={`card p-5 ${index === 0 ? "border-violet/30" : ""}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">
                          {index === 0 ? "Próximo evento" : "Evento seguinte"}
                        </p>
                        <h2 className="mt-1 font-display text-lg font-bold">{event.label}</h2>
                        <p className="mt-0.5 text-[0.72rem] text-mist">{dateBR(event.date)}</p>
                      </div>
                      <Chip tone={index === 0 ? "chip-green" : "chip-muted"}>
                        {index === 0 ? "tickets abertos" : "em breve"}
                      </Chip>
                    </div>
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      {(["instagram", "tiktok"] as EventChannel[]).map((channel) => {
                        const pool = event.pools[channel];
                        const ChannelIcon = channel === "tiktok" ? TikTokIcon : InstagramIcon;
                        const mine = event.myTickets[channel] ?? 0;
                        return (
                          <div key={channel} className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex items-center gap-2 font-display text-sm font-bold">
                                <ChannelIcon className="h-4 w-4" />
                                {channel === "tiktok" ? "TikTok" : "Instagram"}
                              </span>
                              <span className="text-[0.62rem] font-semibold uppercase tracking-wider text-mist">
                                {pool.participants} {pool.participants === 1 ? "participante" : "participantes"}
                              </span>
                            </div>
                            <p className="mt-3 font-display text-2xl font-bold">{pool.tickets}</p>
                            <p className="text-[0.68rem] text-mist">tickets no evento</p>
                            {index === 0 && (
                              <p className="mt-2 border-t border-vetiver/10 pt-2 text-[0.68rem] text-bark/80">
                                Seus tickets: <strong>{mine}</strong>
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="card overflow-hidden">
                <div className="border-b border-vetiver/8 px-5 py-3.5">
                  <h2 className="font-display text-sm font-semibold">Seus tickets</h2>
                </div>
                {eventsData.history.length === 0 ? (
                  <p className="px-5 py-8 text-center text-xs text-mist">
                    Você ainda não ganhou tickets. Compras confirmadas geram tickets automaticamente.
                  </p>
                ) : (
                  <div className="tbl-wrap border-0">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Pedido</th>
                          <th>Tickets</th>
                          <th>Card</th>
                          <th>Evento</th>
                          <th>Data</th>
                        </tr>
                      </thead>
                      <tbody>
                        {eventsData.history.map((item) => (
                          <tr key={item.id}>
                            <td className="font-display font-semibold">#{item.orderCode}</td>
                            <td>{item.tickets}</td>
                            <td>
                              {item.channel ? (
                                item.channel === "tiktok" ? "TikTok" : "Instagram"
                              ) : (
                                <Chip tone="chip-flame">a escolher</Chip>
                              )}
                            </td>
                            <td className="text-mist">{item.eventLabel ?? "—"}</td>
                            <td className="text-[0.7rem] text-mist">{dateTimeBR(item.chosenAt ?? item.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {tab === "colaborador" && collab && (
        <div id="colaborador" className="space-y-4">
          <ShareLinkCard
            link={referralLink(collab.couponCode)}
            eyebrow="Seu link de divulgação"
            shareText={`Conheça a Postsallay e use meu cupom ${collab.couponCode}.`}
            description={
              <>
                Quem entrar por este link cai no catálogo com o cupom{" "}
                <strong className="text-bark">{collab.couponCode}</strong> já aplicado.
              </>
            }
          />

          <div className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Seu cupom</p>
              <p className="mt-1 font-display text-2xl font-bold tracking-widest">{collab.couponCode}</p>
              <p className="mt-1 text-[0.72rem] text-mist">
                {collab.couponDiscountLabel} de desconto para quem usar o cupom
                {collab.couponEndsAt ? ` · válido até ${dateBR(collab.couponEndsAt)}` : ""}
              </p>
            </div>
            <Chip tone={collab.couponStatus === "active" ? "chip-green" : "chip-muted"}>
              {collab.couponStatus === "active" ? "cupom ativo" : "cupom inativo"}
            </Chip>
          </div>

          <div className="card p-5">
            <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Categoria permitida</p>
            <p className="mt-1 text-[0.72rem] text-mist">
              Sem escolha, o cupom vale para qualquer compra. Escolha uma categoria para restringir o cupom a ela.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
              <Select
                className="flex-1"
                value={collabCategory}
                onChange={(e) => setCollabCategory(e.target.value)}
              >
                <option value="">Todas as categorias</option>
                {(boot?.catalog ?? []).map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Button size="sm" loading={savingCollabCategory} onClick={() => void saveCollabCategory()}>
                Salvar
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="card p-5">
              <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Faturamento</p>
              <p className="mt-2 font-display text-2xl font-bold">{money(collab.faturamentoCents)}</p>
              <p className="mt-1 text-[0.72rem] text-mist">
                {collab.faturamentoOrders} {collab.faturamentoOrders === 1 ? "pedido confirmado" : "pedidos confirmados"} com seu cupom
              </p>
            </div>
            <div className="card p-5">
              <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Pendente</p>
              <p className="mt-2 font-display text-2xl font-bold">{money(collab.pendingCents)}</p>
              <p className="mt-1 text-[0.72rem] text-mist">
                {collab.pendingOrders} {collab.pendingOrders === 1 ? "pedido aguardando" : "pedidos aguardando"} pagamento ou análise
              </p>
            </div>
          </div>

          {collab.award && (
            <div className="card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                  <Icon name="gift" className="h-4 w-4 text-violet" /> Prêmio de {collab.award.monthLabel}
                </h2>
                <Chip tone={collab.award.collectedAt ? "chip-green" : "chip-flame"}>
                  {collab.award.collectedAt ? "cupom coletado" : "prêmio novo"}
                </Chip>
              </div>
              <p className="mt-3 text-[0.72rem] text-mist">
                Você foi quem mais vendeu no mês. Este cupom é exclusivo da sua conta e vale para uma única compra.
              </p>
              <p className="mt-2 font-display text-2xl font-bold tracking-widest">{collab.award.couponCode}</p>
              <p className="mt-1 text-[0.72rem] text-mist">
                {collab.award.discountLabel} de desconto · uso único
                {collab.award.endsAt ? ` · válido até ${dateBR(collab.award.endsAt)}` : ""}
              </p>
              {!collab.award.collectedAt && (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Button icon="gift" size="sm" loading={collectingAward} onClick={() => void collectAward()}>
                    Coletar cupom
                  </Button>
                  <p className="text-[0.68rem] text-mist">O cupom já funciona no checkout.</p>
                </div>
              )}
            </div>
          )}

          <Alert tone="info">
            Esta aba mostra apenas o faturamento gerado pelo seu cupom e o valor pendente. Valores já pagos não são
            exibidos aqui.
          </Alert>

          <div className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                <Icon name="mail" className="h-4 w-4 text-violet" /> Mensagens da equipe
              </h2>
              {collab.unreadMessages > 0 && (
                <Chip tone="chip-flame">{collab.unreadMessages} nova(s)</Chip>
              )}
            </div>
            {collab.messages.length === 0 ? (
              <p className="py-6 text-center text-xs text-mist">Nenhuma mensagem da equipe ainda.</p>
            ) : (
              <div className="mt-4 space-y-2">
                {collab.messages.map((message) => (
                  <div
                    key={message.id}
                    className={`rounded-xl border p-3 ${
                      message.readAt ? "border-vetiver/8 bg-vetiver/5" : "border-violet/30 bg-violet/5"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold">{message.title}</p>
                      {!message.readAt && <Chip tone="chip-flame">nova</Chip>}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[0.75rem] leading-relaxed text-mist">{message.body}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[0.64rem] text-mist">{dateTimeBR(message.createdAt)}</p>
                      {!message.readAt && (
                        <button className="btn btn-ghost btn-sm" onClick={() => void markMessageRead(message.id)}>
                          Marcar como lida
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        open={awardOpen && !!collab?.award}
        onClose={() => setAwardOpen(false)}
        title="Parabéns! Você foi o destaque do mês"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setAwardOpen(false)}>
              Agora não
            </Button>
            <Button icon="gift" loading={collectingAward} onClick={() => void collectAward()}>
              Coletar cupom
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-center">
          <p className="text-sm leading-relaxed text-bark/80">
            Obrigado pelo seu trabalho! Você foi o colaborador que mais vendeu em {collab?.award?.monthLabel}.
          </p>
          <p className="text-[0.75rem] leading-relaxed text-mist">
            Como reconhecimento, você ganhou um cupom exclusivo de {collab?.award?.discountLabel} de desconto, de uso
            único, só para a sua conta.
          </p>
          <div className="rounded-2xl border border-violet/30 bg-violet/10 p-4">
            <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Seu cupom de vencedor</p>
            <p className="mt-1 font-display text-2xl font-bold tracking-widest">{collab?.award?.couponCode}</p>
            <p className="mt-1 text-[0.72rem] text-mist">
              uso único{collab?.award?.endsAt ? ` · válido até ${dateBR(collab.award.endsAt)}` : ""}
            </p>
          </div>
          <p className="text-[0.68rem] text-mist">
            Ao clicar em “Coletar cupom”, ele fica liberado automaticamente na sua conta para usar no checkout.
          </p>
        </div>
      </Modal>

      {tab === "afiliados" && collab && (
        <div id="afiliados" className="space-y-4">
          <ShareLinkCard
            link={affiliateInviteLink(collab.couponCode)}
            eyebrow="Link único de afiliados"
            shareText="Conheça a Postsallay e divulgue pelo meu link de afiliados."
            description={
              <>
                Compartilhe com quem quer divulgar. Cada afiliado recebe o próprio link, ganha cupons a cada 5 vendas e
                prêmios quando bate as metas. Você também pode afiliar uma conta pelo e-mail abaixo.
              </>
            }
          />

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="card p-5">
              <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Afiliados</p>
              <p className="mt-2 font-display text-2xl font-bold">{affiliatesData?.summary.activeCount ?? 0}</p>
              <p className="mt-1 text-[0.72rem] text-mist">
                {affiliatesData?.summary.totalCount ?? 0} cadastrado(s) no total
              </p>
            </div>
            <div className="card p-5">
              <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Vendas por afiliados</p>
              <p className="mt-2 font-display text-2xl font-bold">{money(affiliatesData?.summary.salesCents ?? 0)}</p>
              <p className="mt-1 text-[0.72rem] text-mist">
                {affiliatesData?.summary.salesCount ?? 0}{" "}
                {affiliatesData?.summary.salesCount === 1 ? "pedido confirmado" : "pedidos confirmados"}
              </p>
            </div>
            <div className="card p-5">
              <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Lucro gerado</p>
              <p className="mt-2 font-display text-2xl font-bold">
                {money(affiliatesData?.summary.generatedProfitCents ?? 0)}
              </p>
              <p className="mt-1 text-[0.72rem] text-mist">Seu lucro nas vendas dos afiliados</p>
            </div>
            <div className="card p-5">
              <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Cupons e prêmios</p>
              <p className="mt-2 font-display text-2xl font-bold">{affiliatesData?.summary.couponsGranted ?? 0}</p>
              <p className="mt-1 text-[0.72rem] text-mist">
                {affiliatesData?.summary.prizesReleased ?? 0} prêmio(s) liberado(s) ·{" "}
                {affiliatesData?.summary.prizesClaimed ?? 0} resgatado(s)
              </p>
            </div>
          </div>

          <div className="card p-5">
            <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
              <Icon name="users" className="h-4 w-4 text-violet" /> Afiliar uma conta
            </h2>
            <p className="mt-1 text-[0.72rem] text-mist">
              Digite o e-mail da conta que vai divulgar. A aba Afiliado é liberada na hora para essa pessoa.
            </p>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <Input
                type="email"
                value={affiliateEmail}
                onChange={(e) => setAffiliateEmail(e.target.value)}
                placeholder="email@da-conta.com"
                aria-label="E-mail da conta do afiliado"
              />
              <Button icon="plus" loading={affiliating} onClick={() => void addAffiliate()}>
                Afiliar
              </Button>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="border-b border-vetiver/8 px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold">Seus afiliados</h2>
            </div>
            {!affiliatesData ? (
              <div className="p-5">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : affiliatesData.affiliates.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-mist">
                Nenhum afiliado ainda. Afilie uma conta pelo e-mail acima ou compartilhe seu link único.
              </p>
            ) : (
              <div className="tbl-wrap border-0">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Afiliado</th>
                      <th>Lucro gerado pelo afiliado</th>
                      <th>Cupons por venda</th>
                      <th>Prêmios</th>
                      <th>Quantidade de vendas por afiliado</th>
                      <th className="tbl-actions text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {affiliatesData.affiliates.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium">{item.name}</p>
                            <Chip tone={item.status === "active" ? "chip-green" : "chip-muted"}>
                              {item.status === "active" ? "ativo" : "inativo"}
                            </Chip>
                          </div>
                          <p className="text-[0.66rem] text-mist">{item.email}</p>
                          <p className="text-[0.64rem] text-mist">Código {item.code}</p>
                          <CopyLink link={affiliateLink(item.code)} />
                        </td>
                        <td>
                          <p className="font-medium">{money(item.confirmed.generatedProfitCents)}</p>
                          {item.pending.generatedProfitCents > 0 && (
                            <p className="text-[0.64rem] text-mist">
                              + {money(item.pending.generatedProfitCents)} pendente
                            </p>
                          )}
                        </td>
                        <td>
                          <p className="font-semibold">{item.rewards.milestones.length}</p>
                          <p className="text-[0.64rem] text-mist">
                            próximo: {item.rewards.nextMilestone.milestone} vendas
                          </p>
                        </td>
                        <td>
                          <p className="font-semibold">
                            {item.rewards.goals.filter((goal) => goal.prize).length}/{item.rewards.goals.length}
                          </p>
                          <p className="text-[0.64rem] text-mist">
                            {item.rewards.goals.filter((goal) => goal.prize?.status === "claimed").length} resgatado(s)
                          </p>
                        </td>
                        <td>
                          {item.confirmed.salesCount}
                          {item.pending.salesCount > 0 && (
                            <p className="text-[0.64rem] text-mist">{item.pending.salesCount} aguardando</p>
                          )}
                        </td>
                        <td className="text-right">
                          <div className="flex justify-end gap-1.5">
                            <button className="btn btn-ghost btn-sm" title="Liberar prêmio" onClick={() => openPrize(item)}>
                              <Icon name="gift" className="h-3.5 w-3.5" />
                            </button>
                            <button
                              className="btn btn-ghost btn-sm text-pink"
                              title="Remover afiliado"
                              disabled={removingAffiliate === item.id}
                              onClick={() => void removeAffiliate(item.id)}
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
          </div>

          <Alert tone="info">
            O afiliado não recebe dinheiro: ele ganha um cupom de 5% a cada 5 vendas confirmadas e um cupom de 25% a
            cada 50 vendas. Nas metas de 15, 50, 100, 150 e 200 vendas ele também recebe o prêmio que você liberar
            (seguidores, visualizações ou curtidas). Toque no ícone de presente para liberar um prêmio.
          </Alert>
        </div>
      )}

      {tab === "afiliado" && affiliateView && (
        <div id="afiliado" className="space-y-4">
          <div className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Afiliado de</p>
                <h2 className="mt-1 font-display text-xl font-bold">{affiliateView.collaboratorName}</h2>
                <p className="mt-1 text-[0.72rem] text-mist">
                  Cupom {affiliateView.collaboratorCouponCode} · cupons a cada 5 vendas e prêmios nas metas
                </p>
              </div>
              <Chip tone={affiliateView.status === "active" ? "chip-green" : "chip-muted"}>
                {affiliateView.status === "active" ? "ativo" : "inativo"}
              </Chip>
            </div>
            <div className="mt-4 rounded-xl border border-vetiver/8 bg-vetiver/5 p-3">
              <p className="text-[0.64rem] font-semibold uppercase tracking-wider text-mist">Seu link de divulgação</p>
              <p className="mt-1 break-all text-[0.8rem] text-bark/85">{affiliateLink(affiliateView.code)}</p>
              <CopyLink link={affiliateLink(affiliateView.code)} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="card p-5">
              <p className="text-[0.66rem] font-semibold uppercase tracking-wider text-mist">Cupons ganhos</p>
              <p className="mt-2 font-display text-2xl font-bold">{affiliateView.rewards.milestones.length}</p>
              <p className="mt-1 text-[0.72rem] text-mist">
                próximo em {affiliateView.rewards.nextMilestone.remaining} venda(s) ·{" "}
                {affiliateView.rewards.nextMilestone.milestone} vendas
              </p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card p-5">
              <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                <Icon name="gift" className="h-4 w-4 text-violet" /> Cupons exclusivos por venda
              </h2>
              <p className="mt-1 text-[0.72rem] leading-relaxed text-mist">
                A cada 5 vendas confirmadas você ganha um cupom de 5% de desconto. A cada 50 vendas, o cupom é de 25%.
                Os cupons são só da sua conta e ficam liberados no checkout.
              </p>
              {affiliateView.rewards.milestones.length === 0 ? (
                <p className="py-6 text-center text-xs text-mist">
                  Nenhum cupom ainda. Faltam {affiliateView.rewards.nextMilestone.remaining} venda(s) para o primeiro.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {[...affiliateView.rewards.milestones].reverse().map((milestone) => (
                    <div
                      key={milestone.milestone}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-vetiver/8 bg-vetiver/5 px-3 py-2"
                    >
                      <div>
                        <p className="font-display text-sm font-bold tracking-wider">{milestone.couponCode}</p>
                        <p className="text-[0.64rem] text-mist">
                          {milestone.milestone} vendas{milestone.endsAt ? ` · válido até ${dateBR(milestone.endsAt)}` : ""}
                        </p>
                      </div>
                      <Chip tone="chip-green">{milestone.percent}%</Chip>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card p-5">
              <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
                <Icon name="users" className="h-4 w-4 text-violet" /> Prêmios nas metas
              </h2>
              <p className="mt-1 text-[0.72rem] leading-relaxed text-mist">
                O colaborador libera seguidores, visualizações ou curtidas quando você bate cada meta de vendas.
              </p>
              <div className="mt-3 space-y-2">
                {affiliateView.rewards.goals.map((goal) => (
                  <div key={goal.goal} className="rounded-xl border border-vetiver/8 bg-vetiver/5 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold">
                        {goal.goal} vendas{" "}
                        <span className="text-[0.64rem] font-normal text-mist">
                          {goal.reached ? "· meta atingida" : `· faltam ${goal.remaining}`}
                        </span>
                      </p>
                      {goal.prize?.status === "claimed" ? (
                        <Chip tone="chip-green">resgatado</Chip>
                      ) : goal.prize ? (
                        <Chip tone="chip-flame">liberado</Chip>
                      ) : (
                        <Chip tone="chip-muted">aguardando</Chip>
                      )}
                    </div>
                    {goal.prize ? (
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[0.72rem] text-bark/85">
                          {goal.prize.quantity.toLocaleString("pt-BR")} {PRIZE_LABELS[goal.prize.type] ?? goal.prize.type}
                        </p>
                        {goal.prize.status !== "claimed" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={claimingPrize === goal.goal}
                            onClick={() => void claimPrize(goal.goal)}
                          >
                            Resgatar
                          </Button>
                        )}
                      </div>
                    ) : (
                      <p className="mt-1.5 text-[0.68rem] text-mist">
                        O colaborador ainda não liberou este prêmio.
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="border-b border-vetiver/8 px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold">Suas vendas</h2>
            </div>
            {affiliateView.commissions.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-mist">
                Nenhuma venda pelo seu link ainda. Compartilhe o link para começar.
              </p>
            ) : (
              <div className="tbl-wrap border-0">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Pedido</th>
                      <th>Status</th>
                      <th>Data</th>
                    </tr>
                  </thead>
                  <tbody>
                    {affiliateView.commissions.map((item) => (
                      <tr key={`${item.orderCode}-${item.createdAt}`}>
                        <td className="font-display font-semibold">#{item.orderCode}</td>
                        <td className="px-1">
                          <Chip tone={STATUS_TONE[item.orderStatus] ?? "chip-muted"}>
                            {STATUS_LABELS[item.orderStatus] ?? item.orderStatus}
                          </Chip>
                        </td>
                        <td className="text-[0.7rem] text-mist">{dateTimeBR(item.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <Alert tone="info">
            Seu ganho é em cupons: 5% a cada 5 vendas confirmadas e 25% a cada 50. Os prêmios das metas de 15, 50, 100,
            150 e 200 vendas são liberados pelo colaborador e aparecem aqui para resgate.
          </Alert>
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
        open={!!prizeAffiliate}
        onClose={() => setPrizeAffiliate(null)}
        title={`Liberar prêmio para ${prizeAffiliate?.name ?? ""}`}
        description="O prêmio só pode ser liberado em metas que o afiliado já atingiu."
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPrizeAffiliate(null)}>
              Cancelar
            </Button>
            <Button icon="gift" loading={savingPrize} onClick={() => void releasePrize()}>
              Liberar prêmio
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Meta" htmlFor="prize-goal" hint="Só aparecem as metas já atingidas">
            <Select id="prize-goal" value={prizeForm.goal} onChange={(e) => setPrizeForm({ ...prizeForm, goal: e.target.value })}>
              <option value="">Escolha a meta</option>
              {prizeAffiliate?.rewards.goals
                .filter((goal) => goal.reached)
                .map((goal) => (
                  <option key={goal.goal} value={goal.goal}>
                    {goal.goal} vendas{goal.prize ? " (prêmio já liberado)" : ""}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Prêmio" htmlFor="prize-type">
            <Select
              id="prize-type"
              value={prizeForm.type}
              onChange={(e) => setPrizeForm({ ...prizeForm, type: e.target.value })}
            >
              <option value="followers">Seguidores</option>
              <option value="views">Visualizações</option>
              <option value="likes">Curtidas</option>
            </Select>
          </Field>
          <Field label="Quantidade" htmlFor="prize-quantity">
            <Input
              id="prize-quantity"
              type="number"
              min={1}
              max={1000000}
              value={prizeForm.quantity}
              onChange={(e) => setPrizeForm({ ...prizeForm, quantity: e.target.value })}
            />
          </Field>
          {selectedPrizeGoal?.prize && (
            <div className="rounded-xl border border-vetiver/8 bg-vetiver/5 p-3">
              <p className="text-[0.72rem] text-mist">
                Prêmio atual: {selectedPrizeGoal.prize.quantity.toLocaleString("pt-BR")}{" "}
                {PRIZE_LABELS[selectedPrizeGoal.prize.type] ?? selectedPrizeGoal.prize.type} ·{" "}
                {selectedPrizeGoal.prize.status === "claimed" ? "resgatado" : "liberado"}.
              </p>
              {selectedPrizeGoal.prize.status !== "claimed" && (
                <button
                  className="mt-1 text-[0.66rem] font-semibold text-pink hover:underline"
                  onClick={() => void removePrize(selectedPrizeGoal.goal)}
                >
                  Remover este prêmio
                </button>
              )}
            </div>
          )}
          {prizeAffiliate && prizeAffiliate.rewards.goals.every((goal) => !goal.reached) && (
            <Alert tone="info">
              Este afiliado ainda não atingiu nenhuma meta. A primeira meta é 15 vendas confirmadas.
            </Alert>
          )}
        </div>
      </Modal>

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
          <strong className="text-bark">{dateBR(current?.periodEnd)}</strong>. Depois dessa data, os preços do
          catálogo voltam ao valor normal e não haverá nova cobrança.
        </p>
      </Modal>
    </div>
  );
}

const PRIZE_LABELS: Record<string, string> = {
  followers: "seguidores",
  views: "visualizações",
  likes: "curtidas",
};

/** Card grande com um link: ver, copiar e compartilhar. */
function ShareLinkCard({
  link,
  eyebrow,
  description,
  shareText,
}: {
  link: string;
  eyebrow: string;
  description: ReactNode;
  shareText: string;
}) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast("Link copiado. Agora é só colar onde quiser divulgar.", "success");
    } catch {
      window.prompt("Copie o link:", link);
    }
  };

  const share = async () => {
    const text = shareText;
    const nav = typeof navigator === "undefined" ? null : navigator;
    if (nav?.share) {
      try {
        await nav.share({ title: "Postsallay", text, url: link });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${link}`);
      toast("Seu aparelho não abre o compartilhamento. Copiei o link para você.", "info");
    } catch {
      window.prompt("Copie o link:", link);
    }
  };

  return (
    <div className="card relative overflow-hidden border-violet/30 p-5 sm:p-7">
      <div className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-violet/20 blur-3xl" />
      <div className="relative">
        <p className="flex items-center gap-2 text-[0.66rem] font-semibold uppercase tracking-wider text-violet">
          <Icon name="link" className="h-3.5 w-3.5" /> {eyebrow}
        </p>
        <p className="mt-3 break-all font-display text-lg font-bold leading-snug text-bark sm:text-2xl">{link}</p>
        <p className="mt-2 text-[0.75rem] leading-relaxed text-mist">{description}</p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Button icon={copied ? "check" : "copy"} block onClick={() => void copy()}>
            {copied ? "Link copiado!" : "Copiar link"}
          </Button>
          <Button variant="ghost" icon="share" block onClick={() => void share()}>
            Compartilhar
          </Button>
        </div>
      </div>
    </div>
  );
}

function CopyLink({ link, label = "Copiar link" }: { link: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className="mt-1 inline-flex items-center gap-1 text-[0.66rem] font-semibold text-violet hover:underline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(link);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          window.prompt("Copie o link:", link);
        }
      }}
    >
      <Icon name="copy" className="h-3 w-3" /> {copied ? "Link copiado!" : label}
    </button>
  );
}
