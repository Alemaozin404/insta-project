import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import { useApp, useToast } from "@/lib/store";
import { Icon, LogoMark } from "@/components/icons";
import { Alert, Button, Field, Input } from "@/components/ui";
import { InstagramLive } from "@/components/InstagramLive";

function AuthShell({
  title,
  subtitle,
  children,
  footer,
  side,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  side?: { title: string; points: string[] };
}) {
  const { boot } = useApp();
  return (
    <div className="container-x py-10 sm:py-16">
      {!boot && (
        <div className="mb-6 rounded-2xl border border-pink/30 bg-pink/10 px-4 py-3 text-sm text-pink">
          A API do postsallay não está acessível neste momento. Tente novamente em instantes.
        </div>
      )}
      <div className="grid items-start gap-10 lg:grid-cols-[1fr_1.05fr] lg:gap-16">
        <div className="hidden lg:block">
          <div className="card relative overflow-hidden p-8">
            <div className="absolute -right-12 -top-12 h-48 w-48 rounded-full bg-violet/25 blur-3xl" />
            <div className="relative">
              <div className="flex items-center gap-2.5">
                <LogoMark className="h-9 w-9" />
                <span className="font-display text-sm font-extrabold tracking-[0.22em]">
                  {boot?.settings.platformName ?? "postsallay"}
                </span>
              </div>
              <h2 className="display mt-8 text-3xl leading-tight">
                {(side?.title ?? "Sua conta, seu histórico, seus preços.").split(" ").slice(0, -2).join(" ")}{" "}
                <span className="grad-text">
                  {(side?.title ?? "Sua conta, seu histórico, seus preços.").split(" ").slice(-2).join(" ")}
                </span>
              </h2>
              <ul className="mt-7 space-y-3">
                {(side?.points ?? [
                  "Preços de assinante aplicados automaticamente",
                  "Histórico de pedidos com código de rastreio",
                  "@ do Instagram salvo na conta",
                  "Pedidos enviados ao WhatsApp com todos os dados",
                ]).map((p) => (
                  <li key={p} className="flex items-start gap-2.5 text-sm text-bark/75">
                    <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-[#2f6b4f]" strokeWidth={2.5} />
                    {p}
                  </li>
                ))}
              </ul>
              <div className="mt-8 rounded-2xl border border-vetiver/8 bg-vetiver/5 p-4">
                <p className="text-[0.7rem] leading-relaxed text-mist">
                  Os dados de acesso são protegidos com hash Argon2id e sessões em cookie httpOnly. Nunca
                  compartilhamos sua senha.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-md">
          <div className="mb-7 text-center lg:text-left">
            <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
            <p className="mt-2 text-sm text-mist">{subtitle}</p>
          </div>
          <div className="card p-6 sm:p-7">{children}</div>
          {footer && <div className="mt-5 text-center text-sm text-mist">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { refresh, boot } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [twoFactor, setTwoFactor] = useState<{ ticket: string } | null>(null);
  const [code, setCode] = useState("");

  const enter = async (usedBackupCode?: boolean) => {
    const data = await refresh();
    toast(
      usedBackupCode ? "Código de recuperação usado. Gere novos em Segurança." : "Bem-vindo de volta!",
      "success",
    );
    const isAdmin = data?.user?.role === "admin" || data?.user?.role === "superadmin";
    navigate(next || (isAdmin ? "/admin" : "/conta"), { replace: true });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ twoFactorRequired?: boolean; ticket?: string }>("/auth/login", {
        method: "POST",
        body: { email, password },
      });
      if (res.twoFactorRequired && res.ticket) {
        setTwoFactor({ ticket: res.ticket });
        setCode("");
        setPassword("");
        return;
      }
      await enter();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível entrar.");
    } finally {
      setLoading(false);
    }
  };

  const submit2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFactor) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ usedBackupCode?: boolean }>("/auth/login/2fa", {
        method: "POST",
        body: { ticket: twoFactor.ticket, code },
      });
      await enter(res.usedBackupCode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Código inválido.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Entrar na sua conta"
      subtitle="Acesse seus pedidos, assinatura e preços exclusivos."
      footer={
        <>
          Ainda não tem conta?{" "}
          <Link to="/criar-conta" className="font-semibold text-[#3f4d39] hover:underline">
            Criar conta
          </Link>
        </>
      }
    >
      {twoFactor ? (
        <form onSubmit={submit2fa} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="rounded-2xl border border-violet/25 bg-violet/8 p-3.5">
            <p className="flex items-center gap-2 text-[0.78rem] font-semibold">
              <Icon name="shield" className="h-4 w-4 text-[#3f4d39]" /> Verificação em duas etapas
            </p>
            <p className="mt-1 text-[0.7rem] leading-relaxed text-mist">
              Abra o app autenticador desta conta e informe o código de 6 dígitos. Você também pode usar um código de
              recuperação.
            </p>
          </div>
          <Field label="Código do app autenticador" htmlFor="totp" hint="O código muda a cada 30 segundos.">
            <Input
              id="totp"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\s/g, ""))}
              placeholder="000000"
              className="text-center tracking-[0.4em]"
            />
          </Field>
          <Button type="submit" block size="lg" loading={loading} disabled={code.trim().length < 6}>
            Confirmar código
          </Button>
          <button
            type="button"
            onClick={() => {
              setTwoFactor(null);
              setCode("");
              setError(null);
            }}
            className="w-full text-center text-xs text-mist hover:text-bark"
          >
            Voltar para e-mail e senha
          </button>
        </form>
      ) : (
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="E-mail" htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="voce@email.com"
          />
        </Field>
        <Field
          label="Senha"
          htmlFor="password"
          hint={undefined}
        >
          <div className="relative">
            <Input
              id="password"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="pr-11"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-mist hover:text-bark"
              aria-label={show ? "Ocultar senha" : "Mostrar senha"}
            >
              <Icon name="eye" className="h-4 w-4" />
            </button>
          </div>
        </Field>

        <div className="flex justify-end">
          <Link to="/recuperar-senha" className="text-xs text-mist hover:text-bark">
            Esqueci minha senha
          </Link>
        </div>

        <Button type="submit" block size="lg" loading={loading}>
          Entrar
        </Button>
      </form>
      )}

      {boot?.settings.whatsappConfigured === false && (
        <p className="mt-4 text-center text-[0.68rem] text-mist">
          Problemas para entrar? Fale com {boot.settings.supportEmail}
        </p>
      )}
    </AuthShell>
  );
}

export function RegisterPage() {
  const { refresh } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");

  const [form, setForm] = useState({ name: "", email: "", instagram: "", password: "", confirmPassword: "" });
  const [accepted, setAccepted] = useState(false);
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = useMemo(() => {
    const p = form.password;
    let score = 0;
    if (p.length >= 8) score++;
    if (/[A-Z]/.test(p)) score++;
    if (/\d/.test(p)) score++;
    if (/[^A-Za-z0-9]/.test(p)) score++;
    return score;
  }, [form.password]);

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.password !== form.confirmPassword) {
      setError("As senhas não conferem.");
      return;
    }
    if (!accepted) {
      setError("Aceite os termos de uso para criar a conta.");
      return;
    }
    setLoading(true);
    try {
      let referralCode = "";
      try { referralCode = localStorage.getItem("postsallay_referral_user") || ""; } catch {}
      await api("/auth/register", { method: "POST", body: { ...form, referralCode } });
      await refresh();
      toast("Conta criada com sucesso.", "success");
      navigate(next || "/catalogo", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a conta.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Criar sua conta"
      subtitle="Leva menos de um minuto. O @ do Instagram já fica salvo para os pedidos."
      side={{ title: "Comece a comprar com preços de assinante.", points: [
        "Cadastro gratuito, sem cobrança automática",
        "@ do Instagram validado no cadastro",
        "Histórico completo de pedidos",
        "Desconto automático em planos ativos",
      ] }}
      footer={
        <>
          Já tem conta?{" "}
          <Link to="/entrar" className="font-semibold text-[#3f4d39] hover:underline">
            Entrar
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}

        <Field label="Nome completo" htmlFor="name">
          <Input id="name" required value={form.name} onChange={set("name")} placeholder="Seu nome" autoComplete="name" />
        </Field>

        <Field label="E-mail" htmlFor="reg-email">
          <Input
            id="reg-email"
            type="email"
            required
            value={form.email}
            onChange={set("email")}
            placeholder="voce@email.com"
            autoComplete="email"
          />
        </Field>

        <Field
          label="@ do Instagram"
          htmlFor="instagram"
          hint="Obrigatório: é o identificador onde o serviço será aplicado. Ex.: @seu.perfil"
        >
          <div className="relative">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mist">@</span>
            <Input
              id="instagram"
              required
              value={form.instagram.replace(/^@/, "")}
              onChange={(e) => setForm((prev) => ({ ...prev, instagram: e.target.value.replace(/^@/, "") }))}
              placeholder="seu.perfil"
              className="pl-8"
              autoComplete="off"
            />
          </div>
          <InstagramLive handle={form.instagram} />
        </Field>

        <Field label="Senha" htmlFor="reg-password">
          <div className="relative">
            <Input
              id="reg-password"
              type={show ? "text" : "password"}
              required
              minLength={8}
              value={form.password}
              onChange={set("password")}
              placeholder="Mínimo 8 caracteres com letras e números"
              className="pr-11"
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-mist hover:text-bark"
              aria-label={show ? "Ocultar senha" : "Mostrar senha"}
            >
              <Icon name="eye" className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2 flex gap-1">
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={`h-1 flex-1 rounded-full transition ${
                  form.password && strength > i
                    ? strength >= 3
                      ? "bg-vetiver"
                      : "bg-flame"
                    : "bg-vetiver/10"
                }`}
              />
            ))}
          </div>
        </Field>

        <Field label="Confirmar senha" htmlFor="confirm">
          <Input
            id="confirm"
            type={show ? "text" : "password"}
            required
            value={form.confirmPassword}
            onChange={set("confirmPassword")}
            placeholder="Repita a senha"
            autoComplete="new-password"
          />
        </Field>

        <label className="flex items-start gap-2.5 text-[0.72rem] leading-relaxed text-mist">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#5a6b4f]"
          />
          <span>
            Li e aceito os{" "}
            <Link to="/termos" className="text-bark underline">
              termos de uso
            </Link>{" "}
            e a{" "}
            <Link to="/privacidade" className="text-bark underline">
              política de privacidade
            </Link>
            .
          </span>
        </label>

        <Button type="submit" block size="lg" loading={loading}>
          Criar minha conta
        </Button>
      </form>
    </AuthShell>
  );
}

export function ForgotPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    resetUrl: string | null;
    localLinkEnabled: boolean;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const data = await api<{
        resetUrl: string | null;
        localLinkEnabled: boolean;
        message: string;
      }>("/auth/forgot", {
        method: "POST",
        body: { email },
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível processar o pedido.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Recuperar senha"
      subtitle="Informe seu e-mail para gerar um link de redefinição."
      footer={
        <Link to="/entrar" className="font-semibold text-[#3f4d39] hover:underline">
          Voltar para o login
        </Link>
      }
    >
      {result ? (
        <div className="space-y-4">
          <Alert tone="success">{result.message}</Alert>
          {result.resetUrl ? (
            <div className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4">
              <p className="text-[0.72rem] leading-relaxed text-mist">
                O envio de e-mail ainda não está configurado e o link local está habilitado nesta instalação. Ele
                expira em 1 hora e só funciona uma vez.
              </p>
              <Link to={result.resetUrl} className="btn btn-soft btn-sm mt-3">
                Abrir link de redefinição
              </Link>
            </div>
          ) : (
            <div className="rounded-2xl border border-vetiver/10 bg-vetiver/5 p-4 text-xs leading-relaxed text-mist">
              <p>
                Por segurança, o link não é exibido aqui. O envio automático de e-mail ainda não está
                configurado nesta instalação.
              </p>
              <p className="mt-2">
                Peça ao administrador um link de redefinição em <strong className="text-bark">Usuários</strong> no
                painel, ou fale com o atendimento pelo e-mail de suporte.
              </p>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="E-mail da conta" htmlFor="forgot-email">
            <Input
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@email.com"
            />
          </Field>
          <Button type="submit" block size="lg" loading={loading}>
            Gerar link
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("As senhas não conferem.");
      return;
    }
    setLoading(true);
    try {
      await api("/auth/reset", { method: "POST", body: { token, password } });
      toast("Senha redefinida. Faça login novamente.", "success");
      navigate("/entrar", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Link inválido ou expirado.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Definir nova senha" subtitle="Crie uma senha forte com letras e números.">
      {!token ? (
        <Alert tone="danger">Link inválido. Solicite um novo link de recuperação.</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="Nova senha" htmlFor="new-pass">
            <Input
              id="new-pass"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mínimo 8 caracteres"
            />
          </Field>
          <Field label="Confirmar nova senha" htmlFor="confirm-pass">
            <Input
              id="confirm-pass"
              type="password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>
          <Button type="submit" block size="lg" loading={loading}>
            Salvar nova senha
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
