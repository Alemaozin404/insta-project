import { useEffect, useState } from "react";
import { API_BASE } from "@/lib/api";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Modal, Textarea, Toggle } from "@/components/ui";
import { useApp, useToast } from "@/lib/store";
import { applyAppearance, normalizeAppearance, type Appearance } from "@/lib/appearance";
import { AdminError, AdminLoading, AdminSection, ConfirmAction, useAdminData, useSaver } from "./shared";

type SettingsData = { settings: Record<string, string>; rules: Record<string, unknown> };

const FAQ_KEY = "faq_json";

export default function SettingsAdmin() {
  const { data, loading, error, reload } = useAdminData<SettingsData>("/admin/settings");
  const { save, busy } = useSaver();
  const { refresh } = useApp();
  const toast = useToast();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [faq, setFaq] = useState<{ q: string; a: string }[]>([]);
  const [confirmSave, setConfirmSave] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyingHome, setApplyingHome] = useState(false);

  useEffect(() => {
    if (!data) return;
    setSettings(data.settings);
    try {
      const parsed = JSON.parse(data.settings[FAQ_KEY] ?? "[]");
      setFaq(Array.isArray(parsed) ? parsed : []);
    } catch {
      setFaq([]);
    }
  }, [data]);

  const set = (key: string, value: string) => setSettings((prev) => ({ ...prev, [key]: value }));

  const currentAppearance = normalizeAppearance(settings.appearance);
  const currentHome: "instagram" | "tiktok" = settings.home_channel === "tiktok" ? "tiktok" : "instagram";

  const chooseHomeChannel = async (next: "instagram" | "tiktok") => {
    if (next === currentHome) return;
    const previous = currentHome;
    setApplyingHome(true);
    setSettings((prev) => ({ ...prev, home_channel: next }));
    try {
      const res = await fetch(`${API_BASE}/api/admin/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ home_channel: next }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Falha ao salvar a aba inicial");
      toast(next === "tiktok" ? "A página inicial agora abre na aba TikTok." : "A página inicial agora abre na aba Instagram.", "success");
    } catch (err: any) {
      setSettings((prev) => ({ ...prev, home_channel: previous }));
      toast(err?.message ?? "Não foi possível salvar a aba inicial.", "error");
    } finally {
      setApplyingHome(false);
    }
  };

  const chooseAppearance = async (next: Appearance) => {
    if (next === currentAppearance) {
      setAppearanceOpen(false);
      return;
    }
    const previous = currentAppearance;
    setApplying(true);
    setSettings((prev) => ({ ...prev, appearance: next }));
    applyAppearance(next);
    try {
      const res = await fetch(`${API_BASE}/api/admin/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ appearance: next }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Falha ao salvar aparência");
      toast(next === "classic" ? "Aparência Clássico aplicada." : "Aparência Verde Elegante aplicada.", "success");
      setAppearanceOpen(false);
    } catch (err: any) {
      setSettings((prev) => ({ ...prev, appearance: previous }));
      applyAppearance(previous);
      toast(err?.message ?? "Não foi possível salvar a aparência.", "error");
    } finally {
      setApplying(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <AdminLoading rows={3} />
        {error && <AdminError message={error} onRetry={() => void reload()} />}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Plataforma</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Configurações</h1>
          <p className="mt-1 text-xs text-mist">
            Identidade, textos, contatos e conteúdo institucional. As mudanças valem para o site imediatamente.
          </p>
        </div>
        <Button size="sm" loading={busy === "save"} onClick={() => setConfirmSave(true)} icon="check">
          Salvar tudo
        </Button>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {!settings.whatsapp_number && (
        <Alert tone="warning">
          O WhatsApp comercial não está configurado. Pedidos são registrados, mas o cliente não é redirecionado
          automaticamente. Configure o número abaixo.
        </Alert>
      )}

      <AdminSection title="Identidade" description="Nome, logotipo e cores da marca.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome da plataforma" htmlFor="s-name">
            <Input id="s-name" value={settings.platform_name ?? ""} onChange={(e) => set("platform_name", e.target.value)} />
          </Field>
          <Field label="E-mail de suporte" htmlFor="s-email">
            <Input id="s-email" value={settings.support_email ?? ""} onChange={(e) => set("support_email", e.target.value)} />
          </Field>
          <Field label="URL do logotipo" htmlFor="s-logo" hint="Deixe vazio para usar a marca padrão">
            <Input id="s-logo" value={settings.logo_url ?? ""} onChange={(e) => set("logo_url", e.target.value)} placeholder="https://…" />
          </Field>
          <Field label="URL do favicon" htmlFor="s-favicon">
            <Input id="s-favicon" value={settings.favicon_url ?? ""} onChange={(e) => set("favicon_url", e.target.value)} placeholder="https://…" />
          </Field>
          <Field label="Cor principal" htmlFor="s-primary">
            <Input id="s-primary" value={settings.color_primary ?? ""} onChange={(e) => set("color_primary", e.target.value)} />
          </Field>
          <Field label="Cor de destaque" htmlFor="s-accent">
            <Input id="s-accent" value={settings.color_accent ?? ""} onChange={(e) => set("color_accent", e.target.value)} />
          </Field>
        </div>
      </AdminSection>

      <AdminSection
        title="Aparências"
        description="Visual do site: Verde Elegante ou Clássico."
        action={
          <Button size="sm" icon="spark" variant="soft" onClick={() => setAppearanceOpen(true)}>
            Aparências
          </Button>
        }
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold">
              Aparência atual: {currentAppearance === "classic" ? "Clássico" : "Verde Elegante"}
            </p>
            <p className="mt-1 text-xs text-mist">
              Clique em Aparências para escolher o visual. A mudança vale para todas as páginas do site.
            </p>
          </div>
          <Button size="sm" icon="spark" variant="ghost" onClick={() => setAppearanceOpen(true)}>
            Abrir aparências
          </Button>
        </div>
      </AdminSection>

      <AdminSection
        title="Aba inicial do site"
        description="Qual aba abre quando o visitante entra na página inicial. A troca vale na hora."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            {
              value: "instagram" as const,
              name: "Instagram",
              description: "A página inicial abre a loja do Instagram.",
            },
            {
              value: "tiktok" as const,
              name: "TikTok",
              description: "A página inicial abre a loja do TikTok, com preços e ofertas do TikTok.",
            },
          ]).map((option) => {
            const active = currentHome === option.value;
            return (
              <button
                key={option.value}
                type="button"
                disabled={applyingHome}
                aria-pressed={active}
                onClick={() => void chooseHomeChannel(option.value)}
                className={`rounded-2xl border-2 p-4 text-left transition ${
                  active
                    ? "border-vetiver bg-vetiver/10"
                    : "border-vetiver/45 bg-paper hover:border-vetiver hover:bg-vetiver/10"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-base font-extrabold">{option.name}</span>
                  {active ? (
                    <span
                      className="rounded-full px-3 py-1 text-[0.66rem] font-bold uppercase tracking-wider"
                      style={{ background: "#243329", color: "#D9C7A3" }}
                    >
                      Em uso
                    </span>
                  ) : (
                    <span
                      className="rounded-full px-3 py-1 text-[0.66rem] font-bold uppercase tracking-wider"
                      style={{ background: "#2A3A30", color: "#D9C7A3" }}
                    >
                      Usar
                    </span>
                  )}
                </div>
                <p className="mt-2 text-[0.78rem] font-medium leading-relaxed text-bark/90">{option.description}</p>
              </button>
            );
          })}
        </div>
      </AdminSection>

      <AdminSection
        title="WhatsApp e redes"
        description="Número usado para receber os pedidos. Formato: DDI + DDD + número."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="WhatsApp comercial" htmlFor="s-whatsapp" hint="Ex.: 5511999998888">
            <Input
              id="s-whatsapp"
              value={settings.whatsapp_number ?? ""}
              onChange={(e) => set("whatsapp_number", e.target.value)}
              placeholder="5511999998888"
            />
          </Field>
          <Field label="Instagram (link)" htmlFor="s-instagram">
            <Input id="s-instagram" value={settings.instagram_url ?? ""} onChange={(e) => set("instagram_url", e.target.value)} />
          </Field>
          <Field label="TikTok (link)" htmlFor="s-tiktok">
            <Input id="s-tiktok" value={settings.tiktok_url ?? ""} onChange={(e) => set("tiktok_url", e.target.value)} />
          </Field>
        </div>
        <div className="mt-3">
          <Field label="Aviso no topo do site" htmlFor="s-notice" hint="Deixe vazio para ocultar">
            <Input id="s-notice" value={settings.notice_bar ?? ""} onChange={(e) => set("notice_bar", e.target.value)} />
          </Field>
        </div>
      </AdminSection>

      <AdminSection
        title="Pagamento automático (PIX)"
        description="Cobrança PIX pelo Mercado Pago com confirmação automática do pedido."
      >
        <div className="mb-3 rounded-2xl border border-flame/25 bg-flame/8 p-3.5">
          <Toggle
            checked={settings.pix_enabled === "1"}
            onChange={(next) => set("pix_enabled", next ? "1" : "0")}
            label="Aceitar PIX automático no checkout"
          />
          <p className="mt-2 text-[0.68rem] leading-relaxed text-[#E3A03A]/85">
            Ligado, o cliente paga com PIX na tela do pedido e o pedido vira "Pago" sozinho quando o Mercado Pago
            confirma. Desligado, o checkout continua como antes, com atendimento pelo WhatsApp.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Access Token do Mercado Pago"
            htmlFor="s-mp-token"
            hint="Produção. Em Mercado Pago → Suas integrações → Credenciais."
          >
            <Input
              id="s-mp-token"
              type="password"
              autoComplete="off"
              value={settings.mercadopago_access_token ?? ""}
              onChange={(e) => set("mercadopago_access_token", e.target.value)}
              placeholder="APP_USR-…"
            />
          </Field>
          <Field
            label="Segredo do webhook (opcional)"
            htmlFor="s-mp-secret"
            hint="Confere a assinatura das notificações. Recomendado."
          >
            <Input
              id="s-mp-secret"
              type="password"
              autoComplete="off"
              value={settings.mercadopago_webhook_secret ?? ""}
              onChange={(e) => set("mercadopago_webhook_secret", e.target.value)}
            />
          </Field>
        </div>
        <div className="mt-3 rounded-xl border border-vetiver/10 bg-vetiver/5 p-3 text-[0.7rem] leading-relaxed text-mist">
          <p className="font-semibold text-bark/85">URL de notificação do webhook</p>
          <p className="mt-1 break-all font-mono text-[0.68rem] text-bark/80">
            {typeof window !== "undefined" ? window.location.origin : ""}/api/payments/mercadopago/webhook
          </p>
          <p className="mt-1">
            No Mercado Pago, crie uma aplicação, copie o Access Token de produção e cadastre esta URL para o evento{" "}
            <strong>Pagamentos</strong>.
          </p>
        </div>
      </AdminSection>

      <AdminSection title="Banner principal" description="Todos os textos do banner são editáveis.">
        <div className="space-y-3">
          <Field label="Chamada superior" htmlFor="s-eyebrow">
            <Input id="s-eyebrow" value={settings.hero_eyebrow ?? ""} onChange={(e) => set("hero_eyebrow", e.target.value)} />
          </Field>
          <Field label="Título" htmlFor="s-title">
            <Input id="s-title" value={settings.hero_title ?? ""} onChange={(e) => set("hero_title", e.target.value)} />
          </Field>
          <Field label="Subtítulo" htmlFor="s-subtitle">
            <Textarea id="s-subtitle" value={settings.hero_subtitle ?? ""} onChange={(e) => set("hero_subtitle", e.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Botão principal" htmlFor="s-primary-label">
              <Input id="s-primary-label" value={settings.hero_primary_label ?? ""} onChange={(e) => set("hero_primary_label", e.target.value)} />
            </Field>
            <Field label="Botão secundário" htmlFor="s-secondary-label">
              <Input id="s-secondary-label" value={settings.hero_secondary_label ?? ""} onChange={(e) => set("hero_secondary_label", e.target.value)} />
            </Field>
            <Field label="Selo do banner" htmlFor="s-badge">
              <Input id="s-badge" value={settings.hero_badge ?? ""} onChange={(e) => set("hero_badge", e.target.value)} />
            </Field>
            <Field label="Imagem do banner (URL)" htmlFor="s-hero-image">
              <Input id="s-hero-image" value={settings.hero_image_url ?? ""} onChange={(e) => set("hero_image_url", e.target.value)} />
            </Field>
          </div>
        </div>
      </AdminSection>

      <AdminSection title="SEO e avisos" description="Título, descrição e aviso do checkout.">
        <div className="space-y-3">
          <Field label="Título da página" htmlFor="s-seo-title">
            <Input id="s-seo-title" value={settings.seo_title ?? ""} onChange={(e) => set("seo_title", e.target.value)} />
          </Field>
          <Field label="Descrição (SEO)" htmlFor="s-seo-desc">
            <Textarea id="s-seo-desc" value={settings.seo_description ?? ""} onChange={(e) => set("seo_description", e.target.value)} />
          </Field>
          <Field label="Aviso no checkout" htmlFor="s-checkout">
            <Textarea id="s-checkout" value={settings.checkout_notice ?? ""} onChange={(e) => set("checkout_notice", e.target.value)} />
          </Field>
        </div>
      </AdminSection>

      <AdminSection title="Perguntas frequentes" description="Exibidas na home.">
        <div className="space-y-3">
          {faq.map((item, i) => (
            <div key={i} className="rounded-2xl border border-vetiver/8 bg-vetiver/5 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[0.68rem] font-semibold uppercase tracking-wider text-mist">Pergunta {i + 1}</span>
                <button
                  className="text-mist hover:text-pink"
                  onClick={() => setFaq(faq.filter((_, index) => index !== i))}
                  aria-label="Remover pergunta"
                >
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
              <Input
                value={item.q}
                onChange={(e) => setFaq(faq.map((f, index) => (index === i ? { ...f, q: e.target.value } : f)))}
                placeholder="Pergunta"
              />
              <Textarea
                value={item.a}
                onChange={(e) => setFaq(faq.map((f, index) => (index === i ? { ...f, a: e.target.value } : f)))}
                placeholder="Resposta"
                className="mt-2"
              />
            </div>
          ))}
          <Button
            variant="ghost"
            size="sm"
            icon="plus"
            onClick={() => setFaq([...faq, { q: "", a: "" }])}
          >
            Adicionar pergunta
          </Button>
        </div>
      </AdminSection>

      <AdminSection title="Institucional" description="Termos de uso, regras e política de privacidade.">
        <div className="space-y-3">
          <Field label="Título das regras e restrições" htmlFor="s-rules-title" hint="Exibido no topo da página /regras">
            <Input
              id="s-rules-title"
              value={settings.rules_title ?? ""}
              onChange={(e) => set("rules_title", e.target.value)}
              placeholder="Regras e restrições"
            />
          </Field>
          <Field
            label="Regras e restrições"
            htmlFor="s-rules"
            hint="Separe cada parágrafo com uma linha em branco. A página fica em /regras e tem link no rodapé."
          >
            <Textarea id="s-rules" rows={8} value={settings.rules_text ?? ""} onChange={(e) => set("rules_text", e.target.value)} />
          </Field>
          <Field label="Termos de uso" htmlFor="s-terms">
            <Textarea id="s-terms" rows={7} value={settings.terms_text ?? ""} onChange={(e) => set("terms_text", e.target.value)} />
          </Field>
          <Field label="Política de privacidade" htmlFor="s-privacy">
            <Textarea id="s-privacy" rows={7} value={settings.privacy_text ?? ""} onChange={(e) => set("privacy_text", e.target.value)} />
          </Field>
        </div>
      </AdminSection>

      <AdminSection
        title="Recuperação de senha"
        description="Por padrão nenhum link é exibido. Somente o administrador gera links, em Usuários."
      >
        <Alert tone="info">
          Não há provedor de e-mail configurado. O caminho normal é: abra <strong>Usuários</strong> → detalhes da
          conta → <strong>Gerar link de redefinição</strong> e entregue o link por um canal seguro.
        </Alert>
        <div className="mt-4 rounded-2xl border border-flame/25 bg-flame/8 p-3.5">
          <Toggle
            checked={settings.show_reset_link === "1"}
            onChange={(next) => set("show_reset_link", next ? "1" : "0")}
            label="Exibir link de redefinição em requisições locais (127.0.0.1)"
          />
          <p className="mt-2 text-[0.68rem] leading-relaxed text-[#E3A03A]/85">
            Opção de desenvolvimento, desligada por padrão. Mesmo ativada, o link só aparece para requisições
            vindas de <code>127.0.0.1</code>/<code>localhost</code>: em qualquer domínio público a resposta nunca
            contém o token. Use apenas enquanto não houver envio de e-mail.
          </p>
        </div>
      </AdminSection>

      <div className="flex justify-end">
        <Button loading={busy === "save"} onClick={() => setConfirmSave(true)} icon="check">
          Salvar tudo
        </Button>
      </div>

      <Modal
        open={appearanceOpen}
        onClose={() => setAppearanceOpen(false)}
        title="Aparências"
        description="Visual padrão do site para visitantes e contas sem escolha pessoal. Cada usuário pode escolher o próprio visual em Minha conta → Perfil."
        size="md"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              {
                value: "verde" as Appearance,
                name: "Verde Elegante",
                description: "Fundo verde-floresta escuro com botões e linhas em bege e mel.",
                preview: (
                  <div className="flex h-24 w-full items-end gap-2 rounded-xl p-3" style={{ background: "#f4f3ef" }}>
                    <span className="h-8 flex-1 rounded-lg" style={{ background: "#D9C7A3" }} />
                    <span className="h-12 flex-1 rounded-lg border" style={{ borderColor: "#D9C7A3", background: "#1C2B24" }} />
                    <span className="h-6 flex-1 rounded-full" style={{ background: "#E3A03A" }} />
                  </div>
                ),
              },
              {
                value: "classic" as Appearance,
                name: "Clássico",
                description: "Fundo verde-escuro com detalhes em bege e mel.",
                preview: (
                  <div className="flex h-24 w-full items-end gap-2 rounded-xl p-3" style={{ background: "#1C2B24" }}>
                    <span
                      className="h-8 flex-1 rounded-lg"
                      style={{ background: "#E3A03A" }}
                    />
                    <span
                      className="h-12 flex-1 rounded-lg border"
                      style={{ borderColor: "#D9C7A3", background: "#243329" }}
                    />
                    <span className="h-6 flex-1 rounded-full" style={{ background: "#D9C7A3" }} />
                  </div>
                ),
              },
            ]
          ).map((option) => {
            const active = currentAppearance === option.value;
            return (
              <button
                key={option.value}
                type="button"
                disabled={applying}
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
                      style={{ background: "#243329", color: "#D9C7A3" }}
                    >
                      Em uso
                    </span>
                  ) : (
                    <span
                      className="rounded-full px-3 py-1 text-[0.66rem] font-bold uppercase tracking-wider"
                      style={{ background: "#2A3A30", color: "#D9C7A3" }}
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
      </Modal>

      <ConfirmAction
        open={confirmSave}
        title="Salvar todas as configurações?"
        question="Identidade, contatos, textos, FAQ e políticas serão atualizados no site."
        consequences={[
          settings.show_reset_link === "1"
            ? "O link de redefinição local ficará habilitado (apenas 127.0.0.1)."
            : "O link de redefinição local permanece desligado.",
          "A alteração é registrada no log de auditoria.",
        ]}
        confirmLabel="Salvar tudo"
        onClose={() => setConfirmSave(false)}
        onConfirm={async () => {
          const ok = await save("save", () =>
            fetch(`${API_BASE}/api/admin/settings`, {
              method: "PUT",
              headers: { "content-type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ ...settings, faq }),
            }).then(async (r) => {
              if (!r.ok) throw new Error((await r.json()).error ?? "Falha ao salvar");
            }),
          );
          if (ok) {
            await reload();
            await refresh();
          }
          setConfirmSave(false);
        }}
      />
    </div>
  );
}
