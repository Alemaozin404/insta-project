import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Alert, Button, CopyButton, Field, Input } from "@/components/ui";
import { AdminError, AdminLoading, AdminSection, ConfirmAction, useAdminData, useSaver } from "./shared";

type Status = {
  enabled: boolean;
  pending: boolean;
  backupCodesLeft: number;
  account: string;
  issuer: string;
};

type Setup = { secret: string; otpauthUrl: string; issuer: string; account: string };

export default function SecurityAdmin() {
  const { data, loading, error, reload } = useAdminData<Status>("/admin/security");
  const { save, busy } = useSaver();
  const toast = useToast();

  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  const [disableOpen, setDisableOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  const [regenOpen, setRegenOpen] = useState(false);
  const [regenCode, setRegenCode] = useState("");

  const startSetup = async () => {
    const ok = await save("setup", async () => {
      const res = await api<Setup>("/admin/security/setup", { method: "POST" });
      setSetup(res);
      setCode("");
      setBackupCodes(null);
    });
    if (!ok) return;
  };

  const enable = async () => {
    if (!setup) return;
    const ok = await save("enable", async () => {
      const res = await api<{ backupCodes: string[] }>("/admin/security/enable", {
        method: "POST",
        body: { code },
      });
      setBackupCodes(res.backupCodes);
      setSetup(null);
      setCode("");
      toast("App autenticador ativado.", "success");
    });
    if (ok) await reload();
  };

  const regenerate = async () => {
    const ok = await save("regen", async () => {
      const res = await api<{ backupCodes: string[] }>("/admin/security/backup-codes", {
        method: "POST",
        body: { code: regenCode },
      });
      setBackupCodes(res.backupCodes);
      setRegenOpen(false);
      setRegenCode("");
      toast("Novos códigos de recuperação gerados.", "success");
    });
    if (ok) await reload();
  };

  const disable = async () => {
    const ok = await save("disable", async () => {
      await api("/admin/security/disable", { method: "POST", body: { password, code: disableCode } });
      setDisableOpen(false);
      setPassword("");
      setDisableCode("");
      setBackupCodes(null);
      toast("Verificação em duas etapas desativada.", "success");
    });
    if (ok) await reload();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Segurança</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">App autenticador</h1>
          <p className="mt-1 text-xs text-mist">
            Verificação em duas etapas (TOTP) exigida depois da senha em todo login administrativo.
          </p>
        </div>
        <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
          <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
        </button>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={3} />
      ) : (
        <>
          <div
            className={`card p-5 ${data.enabled ? "border-emerald-400/25" : "border-flame/30"}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                    data.enabled ? "bg-emerald-400/15 text-emerald-300" : "bg-flame/15 text-[#ffe0c9]"
                  }`}
                >
                  <Icon name={data.enabled ? "shield" : "lock"} className="h-5 w-5" />
                </span>
                <div>
                  <p className="font-display text-sm font-semibold">
                    {data.enabled ? "Proteção ativa" : "Proteção desativada"}
                  </p>
                  <p className="mt-0.5 max-w-lg text-[0.72rem] leading-relaxed text-mist">
                    {data.enabled
                      ? `A conta ${data.account} pede o código de 6 dígitos do app autenticador em cada login. Códigos de recuperação restantes: ${data.backupCodesLeft}.`
                      : `A conta ${data.account} entra apenas com senha. Ative o app autenticador para exigir um segundo fator nos logins administrativos.`}
                  </p>
                </div>
              </div>
              {data.enabled ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setRegenOpen(true)} icon="refresh">
                    Novos códigos
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setDisableOpen(true)} icon="lock">
                    Desativar
                  </Button>
                </div>
              ) : (
                <Button size="sm" loading={busy === "setup"} onClick={() => void startSetup()} icon="shield">
                  Configurar agora
                </Button>
              )}
            </div>

            {data.enabled && data.backupCodesLeft <= 2 && (
              <div className="mt-4">
                <Alert tone="warning">
                  Restam {data.backupCodesLeft} código(s) de recuperação. Gere novos antes que acabem: sem eles, perder
                  o celular exige redefinir o acesso pela base de dados.
                </Alert>
              </div>
            )}
          </div>

          {setup && (
            <AdminSection
              title="1. Adicione a conta no app autenticador"
              description="Google Authenticator, Authy, 1Password, Microsoft Authenticator ou qualquer app TOTP."
            >
              <ol className="space-y-3 text-[0.78rem] leading-relaxed text-white/80">
                <li>
                  Abra o app e escolha <strong>Adicionar conta → Inserir chave de configuração</strong>.
                </li>
                <li>
                  Nome da conta: <strong>{setup.account}</strong> · Emissor: <strong>{setup.issuer}</strong>
                </li>
                <li>
                  Chave (base32):
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <code className="break-all rounded-lg bg-black/35 px-2.5 py-1.5 text-[0.72rem] tracking-widest text-white">
                      {setup.secret}
                    </code>
                    <CopyButton value={setup.secret} label="Copiar chave" />
                  </div>
                </li>
                <li className="text-[0.7rem] text-mist">
                  Alternativa: copie o endereço <code className="text-white/80">otpauth://</code> e abra no app.
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <code className="max-w-full break-all rounded-lg bg-black/35 px-2.5 py-1.5 text-[0.62rem] text-white/70">
                      {setup.otpauthUrl}
                    </code>
                    <CopyButton value={setup.otpauthUrl} label="Copiar link" />
                  </div>
                </li>
              </ol>

              <div className="mt-5 max-w-xs">
                <Field label="2. Código de 6 dígitos do app" htmlFor="totp-code" hint="O código muda a cada 30 segundos.">
                  <Input
                    id="totp-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    className="tracking-[0.4em]"
                  />
                </Field>
                <div className="mt-3 flex gap-2">
                  <Button
                    block
                    loading={busy === "enable"}
                    disabled={code.length !== 6}
                    onClick={() => void enable()}
                    icon="check"
                  >
                    Ativar proteção
                  </Button>
                  <Button variant="ghost" onClick={() => setSetup(null)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            </AdminSection>
          )}

          {backupCodes && (
            <AdminSection
              title="Códigos de recuperação"
              description="Cada código funciona uma única vez, no lugar do app. Guarde agora: não mostramos novamente."
            >
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {backupCodes.map((backup) => (
                  <code
                    key={backup}
                    className="rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-center text-[0.75rem] tracking-wider"
                  >
                    {backup}
                  </code>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <CopyButton value={backupCodes.join("\n")} label="Copiar todos" />
                <button onClick={() => setBackupCodes(null)} className="text-[0.7rem] text-mist underline">
                  Já guardei, ocultar
                </button>
              </div>
            </AdminSection>
          )}

          <AdminSection title="Como funciona" description="Sem dependência de serviços externos.">
            <ul className="space-y-2 text-[0.74rem] leading-relaxed text-mist">
              <li className="flex gap-2">
                <span className="text-[#5ee7b0]">•</span>
                O código é gerado localmente no seu app a partir de uma chave secreta guardada no servidor (TOTP,
                SHA-1, 6 dígitos, 30 segundos).
              </li>
              <li className="flex gap-2">
                <span className="text-[#5ee7b0]">•</span>
                Depois da senha, o login retorna apenas um ticket de 5 minutos: a sessão só nasce com o código
                correto, limitado a 5 tentativas.
              </li>
              <li className="flex gap-2">
                <span className="text-[#5ee7b0]">•</span>
                Códigos de recuperação são guardados com hash SHA-256 e consumidos ao serem usados.
              </li>
            </ul>
          </AdminSection>
        </>
      )}

      <ConfirmAction
        open={disableOpen}
        title="Desativar o app autenticador?"
        question="Confirme com sua senha e o código atual. Sem o segundo fator, o painel volta a entrar apenas com senha."
        consequences={[
          "Todos os códigos de recuperação existentes são apagados.",
          "Qualquer pessoa com a senha do painel volta a conseguir entrar.",
        ]}
        confirmLabel="Desativar proteção"
        onClose={() => setDisableOpen(false)}
        onConfirm={disable}
      >
        <div className="space-y-3">
          <Field label="Senha da sua conta" htmlFor="disable-password">
            <Input
              id="disable-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label="Código do app autenticador" htmlFor="disable-code">
            <Input
              id="disable-code"
              inputMode="numeric"
              maxLength={6}
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, ""))}
              placeholder="000000"
            />
          </Field>
        </div>
      </ConfirmAction>

      <ConfirmAction
        open={regenOpen}
        title="Gerar novos códigos de recuperação?"
        question="Informe um código atual do app autenticador. Os códigos antigos param de funcionar imediatamente."
        consequences={["Os 8 códigos anteriores são invalidados.", "Os novos códigos aparecem uma única vez na tela."]}
        confirmLabel="Gerar códigos"
        onClose={() => setRegenOpen(false)}
        onConfirm={regenerate}
      >
        <Field label="Código do app autenticador" htmlFor="regen-code">
          <Input
            id="regen-code"
            inputMode="numeric"
            maxLength={6}
            value={regenCode}
            onChange={(e) => setRegenCode(e.target.value.replace(/\D/g, ""))}
            placeholder="000000"
          />
        </Field>
      </ConfirmAction>
    </div>
  );
}

export const securityErrorMessage = (err: unknown) =>
  err instanceof ApiError ? err.message : "Não foi possível concluir a operação.";
