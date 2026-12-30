import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "@/lib/api";
import { useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Alert, Button, Field, Input, Select, Spinner, Textarea } from "@/components/ui";
import {
  AdminError,
  AdminLoading,
  AdminSection,
  ConfirmAction,
  useAdminData,
} from "./shared";

type AgentConfigView = {
  hasKey: boolean;
  keyHint: string | null;
  model: string;
  fallbackModel: string;
  agentName: string;
  personality: string;
  extraPrompt: string;
  updatedAt: string | null;
};

type Personality = { id: string; label: string; description: string };

type AgentAction = {
  tool: string;
  title: string;
  ok: boolean;
  status: "ok" | "pending" | "error";
};

type AgentMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string | null;
  tokens?: number;
  actions?: AgentAction[];
  createdAt: string;
};

type AgentData = {
  config: AgentConfigView;
  personalities: Personality[];
  messages: AgentMessage[];
};

type AgentModel = {
  id: string;
  name: string;
  contextLength: number;
  promptPrice: number;
  completionPrice: number;
  free: boolean;
  description: string;
};

type KeyInfo = {
  ok: boolean;
  label: string | null;
  usage: number;
  limit: number | null;
  limitRemaining: number | null;
  isFreeTier: boolean;
};

type ModelTestInfo = {
  ok: boolean;
  model: string;
  requestedModel: string;
  usedFallback: boolean;
  tokens: number;
  ms: number;
};

const SUGGESTIONS = [
  "Como está o negócio hoje? Me dê um resumo e o que priorizar.",
  "Crie um cupom de 10% para o Instagram válido até domingo e libere para todos.",
  "Liste os colaboradores ativos e quanto cada um vendeu.",
  "Envie uma mensagem para os colaboradores sobre a campanha da semana.",
  "Envie uma notificação para os clientes avisando da oferta de hoje.",
  "Analise meus preços e margens. Tem algum pacote errado?",
];

const usd = (value: number) =>
  `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

const contextLabel = (tokens: number) => {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
};

const timeShort = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
};

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-${i}`} className="font-semibold text-bark">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={`${keyPrefix}-${i}`} className="rounded bg-vetiver/10 px-1 py-0.5 text-[0.72rem]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}-${i}`}>{part}</span>;
  });
}

function AssistantText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];

  const flushBullets = () => {
    if (bullets.length === 0) return;
    const items = bullets;
    bullets = [];
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="my-1.5 list-disc space-y-1 pl-5">
        {items.map((item, i) => (
          <li key={i}>{renderInline(item, `b-${blocks.length}-${i}`)}</li>
        ))}
      </ul>,
    );
  };

  lines.forEach((raw, idx) => {
    const line = raw.trimEnd();
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      bullets.push(bullet[1]);
      return;
    }
    flushBullets();
    if (!line.trim()) return;
    if (heading) {
      blocks.push(
        <p key={`h-${idx}`} className="mt-2 font-display text-sm font-bold text-bark">
          {renderInline(heading[1], `h-${idx}`)}
        </p>,
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} className="leading-relaxed">
        {renderInline(line, `p-${idx}`)}
      </p>,
    );
  });
  flushBullets();

  return <div className="space-y-1.5 text-sm text-bark/90">{blocks}</div>;
}

export default function AgentAdmin() {
  const toast = useToast();
  const { data, loading, error, reload } = useAdminData<AgentData>("/admin/agent");

  const [config, setConfig] = useState<AgentConfigView | null>(null);
  const [personalities, setPersonalities] = useState<Personality[]>([]);
  const [messages, setMessages] = useState<AgentMessage[]>([]);

  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState("");
  const [fallbackModel, setFallbackModel] = useState("");
  const [agentName, setAgentName] = useState("Allay");
  const [personality, setPersonality] = useState("parceiro");
  const [extraPrompt, setExtraPrompt] = useState("");
  const [saving, setSaving] = useState(false);

  const [testing, setTesting] = useState(false);
  const [keyInfo, setKeyInfo] = useState<KeyInfo | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [testingModel, setTestingModel] = useState(false);
  const [modelTestInfo, setModelTestInfo] = useState<ModelTestInfo | null>(null);
  const [modelTestError, setModelTestError] = useState<string | null>(null);

  const [models, setModels] = useState<AgentModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelQuery, setModelQuery] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmRemoveKey, setConfirmRemoveKey] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!data) return;
    setConfig(data.config);
    setPersonalities(data.personalities ?? []);
    setMessages(data.messages ?? []);
    setModel(data.config.model ?? "");
    setFallbackModel(data.config.fallbackModel ?? "");
    setAgentName(data.config.agentName || "Allay");
    setPersonality(data.config.personality || "parceiro");
    setExtraPrompt(data.config.extraPrompt ?? "");
  }, [data]);

  const loadModels = useCallback(async () => {
    setModelsLoading(true);
    setModelsError(null);
    try {
      const res = await api<{ models: AgentModel[] }>("/admin/agent/models");
      setModels(res.models ?? []);
    } catch (err) {
      setModelsError(err instanceof ApiError ? err.message : "Não foi possível carregar os modelos.");
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    return models.filter((m) => {
      if (freeOnly && !m.free) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
  }, [models, modelQuery, freeOnly]);

  const visibleModels = useMemo(() => filteredModels.slice(0, 150), [filteredModels]);
  const selectedModel = useMemo(() => models.find((m) => m.id === model), [models, model]);
  const selectedPersonality = personalities.find((p) => p.id === personality);

  const saveConfig = async (extra?: { clearKey?: boolean }): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await api<{ config: AgentConfigView; personalities: Personality[] }>("/admin/agent/config", {
        method: "PUT",
        body: {
          ...(extra?.clearKey ? { clearKey: true } : { apiKey: apiKey.trim() || undefined }),
          model: model.trim(),
          fallbackModel: fallbackModel.trim(),
          agentName,
          personality,
          extraPrompt,
        },
      });
      setConfig(res.config);
      setPersonalities(res.personalities ?? personalities);
      setModelTestInfo(null);
      setModelTestError(null);
      setApiKey("");
      setShowKey(false);
      if (extra?.clearKey) {
        setKeyInfo(null);
        setTestError(null);
        toast("Chave da OpenRouter removida.", "info");
      } else {
        toast("Configuração do agente salva.", "success");
      }
      return true;
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível salvar a configuração.", "error");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const testModel = async () => {
    if (!config?.hasKey) {
      setModelTestError("Salve a chave da OpenRouter antes de testar o modelo.");
      return;
    }
    if (!model.trim()) {
      setModelTestError("Escolha um modelo antes de testar.");
      return;
    }
    if (
      model.trim() !== config.model ||
      fallbackModel.trim() !== (config.fallbackModel ?? "") ||
      apiKey.trim().length > 0
    ) {
      setModelTestError("Salve a configuração antes de testar o modelo.");
      return;
    }
    setTestingModel(true);
    setModelTestInfo(null);
    setModelTestError(null);
    try {
      const res = await api<ModelTestInfo>("/admin/agent/test-model", { method: "POST" });
      setModelTestInfo(res);
    } catch (err) {
      setModelTestError(err instanceof ApiError ? err.message : "Não foi possível testar o modelo.");
    } finally {
      setTestingModel(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setTestError(null);
    setKeyInfo(null);
    try {
      const res = await api<KeyInfo>("/admin/agent/test", {
        method: "POST",
        body: { apiKey: apiKey.trim() || undefined },
      });
      setKeyInfo(res);
    } catch (err) {
      setTestError(err instanceof ApiError ? err.message : "Não foi possível testar a conexão.");
    } finally {
      setTesting(false);
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    if (!config?.hasKey && !apiKey.trim()) {
      setChatError("Salve a chave da OpenRouter na seção Conexão para começar a conversar.");
      return;
    }
    if (!model.trim()) {
      setChatError("Escolha um modelo na seção Modelo e salve a configuração.");
      return;
    }
    if (
      config &&
      (model.trim() !== config.model || fallbackModel.trim() !== (config.fallbackModel ?? ""))
    ) {
      setChatError("O modelo escolhido ainda não foi salvo. Clique em Salvar configuração e tente de novo.");
      return;
    }
    if (apiKey.trim()) {
      setChatError("A chave nova ainda não foi salva. Clique em Salvar configuração para usá-la no chat.");
      return;
    }

    setChatError(null);
    const tempId = `temp-${Date.now()}`;
    const optimistic: AgentMessage = {
      id: tempId,
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setInput("");
    setSending(true);
    try {
      const res = await api<{ userMessage: AgentMessage; reply: AgentMessage }>("/admin/agent/chat", {
        method: "POST",
        body: { message: text },
      });
      setMessages((prev) => [...prev.filter((m) => m.id !== tempId), res.userMessage, res.reply]);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Não foi possível falar com o agente.";
      setChatError(message);
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const clearConversation = async () => {
    try {
      await api("/admin/agent/messages", { method: "DELETE" });
      setMessages([]);
      setConfirmClear(false);
      setChatError(null);
      toast("Conversa limpa.", "info");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Não foi possível limpar a conversa.", "error");
    }
  };

  if (loading || !config) {
    return (
      <div className="space-y-4">
        <AdminLoading rows={3} />
        {error && <AdminError message={error} onRetry={() => void reload()} />}
      </div>
    );
  }

  const displayName = agentName.trim() || "o agente";
  const configured = config.hasKey && !!config.model;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Inteligência artificial · OpenRouter</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Agente</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-mist">
            Sua sócia de IA com poderes de administradora: analisa os dados reais da loja e executa ações — cupons,
            colaboradores, mensagens, notificações, ofertas, preços e mais. Escolha o modelo e informe sua chave da
            OpenRouter aqui mesmo.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="chip chip-green">Administradora</span>
            <span className={`chip ${config.hasKey ? "chip-green" : "chip-flame"}`}>
              {config.hasKey ? `Chave salva ${config.keyHint ?? ""}` : "Sem chave"}
            </span>
            <span className={`chip ${config.model ? "chip-violet" : "chip-muted"}`}>
              {config.model ? `Modelo: ${config.model}` : "Sem modelo"}
            </span>
            {config.fallbackModel && (
              <span className="chip chip-muted">Reserva: {config.fallbackModel}</span>
            )}
          </div>
        </div>
        <Button size="sm" loading={saving} onClick={() => void saveConfig()} icon="check">
          Salvar configuração
        </Button>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {!config.hasKey && (
        <Alert tone="info">
          Para ativar o agente, crie uma chave em{" "}
          <a
            href="https://openrouter.ai/keys"
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-bark underline"
          >
            openrouter.ai/keys
          </a>
          , cole no campo abaixo, escolha um modelo e salve. A chave fica guardada no servidor e nunca volta inteira
          para o navegador.
        </Alert>
      )}

      <AdminSection
        title="Conexão OpenRouter"
        description="Chave da API e teste de conexão. A chave fica guardada no servidor."
      >
        <div className="grid gap-3 lg:grid-cols-[1fr_auto] lg:items-end">
          <Field
            label="Chave da API da OpenRouter"
            htmlFor="agent-key"
            hint={
              config.hasKey
                ? `Chave atual: ${config.keyHint}. Deixe em branco para manter a chave salva.`
                : "Começa com sk-or-. Crie em openrouter.ai/keys."
            }
          >
            <div className="relative">
              <Input
                id="agent-key"
                type={showKey ? "text" : "password"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={config.hasKey ? "•••••••••••• (chave salva)" : "sk-or-v1-..."}
                autoComplete="off"
                spellCheck={false}
                className="pr-11"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-mist hover:text-bark"
                aria-label={showKey ? "Ocultar chave" : "Mostrar chave"}
              >
                <Icon name={showKey ? "lock" : "eye"} className="h-4 w-4" />
              </button>
            </div>
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" loading={testing} onClick={() => void testConnection()} icon="zap">
              Testar conexão
            </Button>
            {config.hasKey && (
              <Button variant="ghost" size="sm" onClick={() => setConfirmRemoveKey(true)} icon="trash">
                Remover chave
              </Button>
            )}
          </div>
        </div>

        {keyInfo && (
          <div className="mt-3">
            <Alert tone="success">
              Chave válida{keyInfo.label ? ` (${keyInfo.label})` : ""}.{" "}
              {keyInfo.limit === null
                ? `Uso até agora: ${usd(keyInfo.usage)}. Sem limite definido na OpenRouter.`
                : `Uso: ${usd(keyInfo.usage)} de ${usd(keyInfo.limit)}. Restam ${usd(keyInfo.limitRemaining ?? 0)}.`}
              {keyInfo.isFreeTier ? " Conta sem créditos pagos." : ""}
            </Alert>
          </div>
        )}
        {testError && (
          <div className="mt-3">
            <Alert tone="danger">{testError}</Alert>
          </div>
        )}
      </AdminSection>

      <AdminSection
        title="Modelo"
        description="Escolha o modelo principal. Se ele falhar, o agente tenta o modelo reserva e depois o roteador grátis da OpenRouter. Modelos grátis têm custo zero."
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              size="sm"
              loading={testingModel}
              onClick={() => void testModel()}
              icon="zap"
            >
              Testar modelo
            </Button>
            <button
              type="button"
              onClick={() => void loadModels()}
              className="btn btn-ghost btn-sm"
              disabled={modelsLoading}
            >
              <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar lista
            </button>
          </div>
        }
      >
        {modelsError && (
          <div className="mb-3">
            <Alert tone="warning">{modelsError} Você ainda pode digitar o ID do modelo abaixo.</Alert>
          </div>
        )}
        <div className="grid gap-3 lg:grid-cols-2">
          <Field label="Buscar modelo" htmlFor="agent-model-search" hint={`${filteredModels.length} modelo(s) encontrado(s)`}>
            <div className="flex gap-2">
              <Input
                id="agent-model-search"
                value={modelQuery}
                onChange={(e) => setModelQuery(e.target.value)}
                placeholder="Ex.: gpt, gemini, claude, grátis..."
              />
              <button
                type="button"
                onClick={() => setFreeOnly((v) => !v)}
                className={`btn btn-sm shrink-0 ${freeOnly ? "btn-primary" : "btn-ghost"}`}
                aria-pressed={freeOnly}
              >
                Só grátis
              </button>
            </div>
          </Field>
          <Field label="Modelo selecionado" htmlFor="agent-model-select" hint="Selecione na lista ou informe o ID manualmente.">
            <Select
              id="agent-model-select"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              disabled={modelsLoading && models.length === 0}
            >
              <option value="">Escolha um modelo…</option>
              {model && !visibleModels.some((m) => m.id === model) && (
                <option value={model}>{selectedModel ? `${selectedModel.name} — ${model}` : `${model} (atual)`}</option>
              )}
              {visibleModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} — {m.id}
                  {m.free ? " · grátis" : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <Field
            label="ID do modelo (avançado)"
            htmlFor="agent-model-id"
            hint="Use para modelos recém-lançados que ainda não aparecem na lista."
          >
                          <Input
                id="agent-model-id"
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                  setModelTestInfo(null);
                  setModelTestError(null);
                }}
                placeholder="ex.: openai/gpt-4o-mini"
              spellCheck={false}
              autoComplete="off"
            />
          </Field>
          <Field
            label="Modelo reserva (opcional)"
            htmlFor="agent-fallback-model"
            hint="Usado automaticamente se o principal falhar. Em branco: roteador grátis da OpenRouter. Um reserva pago é cobrado como pago."
          >
            <Select
              id="agent-fallback-model"
              value={fallbackModel}
              onChange={(e) => {
                setFallbackModel(e.target.value);
                setModelTestInfo(null);
                setModelTestError(null);
              }}
            >
              <option value="">Automático — roteador grátis da OpenRouter</option>
              {fallbackModel &&
                fallbackModel !== model.trim() &&
                !models.some((m) => m.id === fallbackModel) && (
                  <option value={fallbackModel}>{fallbackModel} (atual)</option>
                )}
              {models
                .filter((m) => m.id !== model.trim())
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} — {m.id}
                    {m.free ? " · grátis" : ""}
                  </option>
                ))}
            </Select>
          </Field>
          <div className="rounded-2xl border border-vetiver/8 bg-vetiver/5 p-3 text-[0.72rem] leading-relaxed text-mist lg:col-span-2">
            {modelsLoading && models.length === 0 ? (
              <span className="inline-flex items-center gap-2">
                <Spinner className="h-3.5 w-3.5" /> Carregando modelos da OpenRouter…
              </span>
            ) : selectedModel ? (
              <>
                <p className="font-semibold text-bark">{selectedModel.name}</p>
                <p className="mt-1">
                  Contexto: {selectedModel.contextLength ? `${contextLabel(selectedModel.contextLength)} tokens` : "—"}
                  {" · "}Entrada: {selectedModel.free ? "grátis" : `${usd(selectedModel.promptPrice)} / 1M tokens`}
                  {" · "}Saída: {selectedModel.free ? "grátis" : `${usd(selectedModel.completionPrice)} / 1M tokens`}
                </p>
                {selectedModel.description && <p className="mt-1 line-clamp-3">{selectedModel.description}</p>}
              </>
            ) : model ? (
              <p>
                Modelo informado manualmente: <span className="font-semibold text-bark">{model}</span>. Salve e teste a
                conexão para confirmar que ele existe.
              </p>
            ) : (
              <p>
                Nenhum modelo selecionado. Dica: modelos com “:free” no ID são gratuitos na OpenRouter.
              </p>
            )}
          </div>
        </div>

        {modelTestInfo && (
          <div className="mt-3">
            <Alert tone="success">
              Modelo respondeu: <strong className="font-semibold">{modelTestInfo.model}</strong>
              {modelTestInfo.usedFallback ? " (modelo reserva automático)" : " (modelo principal)"} em{" "}
              {(modelTestInfo.ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}s.
              {modelTestInfo.usedFallback
                ? " O principal falhou ou está indisponível agora."
                : " O principal está funcionando."}
            </Alert>
          </div>
        )}
        {modelTestError && (
          <div className="mt-3">
            <Alert tone="danger">{modelTestError}</Alert>
          </div>
        )}
      </AdminSection>

      <AdminSection title="Personalidade" description="Como o agente fala e se comporta com você.">
        <div className="grid gap-3 lg:grid-cols-2">
          <Field label="Nome do agente" htmlFor="agent-name" hint="Aparece nas respostas e no topo da conversa.">
            <Input
              id="agent-name"
              value={agentName}
              maxLength={40}
              onChange={(e) => setAgentName(e.target.value)}
              placeholder="Allay"
            />
          </Field>
          <Field label="Estilo" htmlFor="agent-personality" hint={selectedPersonality?.description}>
            <Select id="agent-personality" value={personality} onChange={(e) => setPersonality(e.target.value)}>
              {personalities.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-3">
          <Field
            label="Instruções extras (opcional)"
            htmlFor="agent-extra"
            hint="Ex.: foque em margem; sugira campanhas para datas comemorativas; fale de um jeito mais descontraído."
          >
            <Textarea
              id="agent-extra"
              rows={3}
              maxLength={3000}
              value={extraPrompt}
              onChange={(e) => setExtraPrompt(e.target.value)}
              placeholder="Regras ou preferências que o agente deve seguir sempre."
            />
          </Field>
        </div>
      </AdminSection>

      <AdminSection
        title={`Conversa com ${displayName}`}
        description="O agente recebe os dados atuais da loja e pode consultar e executar ações do painel. Exclusões, cancelamentos e envios em massa pedem sua confirmação antes."
        action={
          messages.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmClear(true)}
              icon="trash"
              disabled={sending}
            >
              Limpar conversa
            </Button>
          ) : undefined
        }
      >
        <div
          ref={scrollRef}
          className="max-h-[30rem] overflow-y-auto rounded-2xl border border-vetiver/8 bg-vetiver/5 p-4"
        >
          {messages.length === 0 && !sending ? (
            <div className="py-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-violet/30 bg-violet/10 text-violet">
                <Icon name="spark" className="h-5 w-5" />
              </div>
              <p className="mt-3 font-display text-base font-semibold">Pergunte ou peça uma ação administrativa</p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-mist">
                {configured
                  ? "Escolha uma sugestão ou escreva o que quer fazer abaixo."
                  : "Configure a chave e o modelo acima para começar."}
              </p>
              <div className="mx-auto mt-4 grid max-w-2xl gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void sendMessage(suggestion)}
                    disabled={sending}
                    className="rounded-xl border border-vetiver/10 bg-vetiver/[0.03] px-3 py-2.5 text-left text-[0.74rem] leading-snug text-bark/80 transition hover:border-violet/40 hover:bg-violet/10 hover:text-bark disabled:opacity-50"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-md bg-gradient-to-br from-violet to-pink px-4 py-2.5 text-sm leading-relaxed text-bark">
                      <p className="whitespace-pre-wrap break-words">{m.content}</p>
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="flex gap-2.5">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-violet/30 bg-violet/15 text-violet">
                      <Icon name="spark" className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 max-w-[90%]">
                      <div className="rounded-2xl rounded-tl-md border border-vetiver/8 bg-vetiver/[0.04] px-4 py-3">
                        <p className="mb-1 font-display text-[0.68rem] font-bold uppercase tracking-wider text-violet/90">
                          {agentName.trim() || "Agente"}
                        </p>
                        <AssistantText text={m.content} />
                        {m.actions && m.actions.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {m.actions.map((action, index) => (
                              <span
                                key={`${action.tool}-${index}`}
                                className={`chip ${action.ok ? "chip-green" : action.status === "pending" ? "chip-violet" : "chip-flame"}`}
                              >
                                {action.ok ? "✓" : action.status === "pending" ? "⏳" : "✕"} {action.title}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <p className="mt-1 pl-1 text-[0.6rem] text-mist">
                        {m.model ? `${m.model} · ` : ""}
                        {timeShort(m.createdAt)}
                      </p>
                    </div>
                  </div>
                ),
              )}
              {sending && (
                <div className="flex gap-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-violet/30 bg-violet/15 text-violet">
                    <Icon name="spark" className="h-3.5 w-3.5" />
                  </span>
                  <div className="flex items-center gap-2 rounded-2xl border border-vetiver/8 bg-vetiver/[0.04] px-4 py-3 text-xs text-mist">
                    <Spinner className="h-3.5 w-3.5" /> {displayName} está trabalhando nos dados da loja…
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {chatError && (
          <div className="mt-3">
            <Alert tone="danger">{chatError}</Alert>
          </div>
        )}

        <div className="mt-3 rounded-2xl border border-vetiver/10 bg-vetiver/5 p-2.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Textarea
              id="agent-input"
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder={
                configured ? "Peça uma análise ou uma ação administrativa…" : "Salve a chave e o modelo para conversar…"
              }
              className="min-h-[3.2rem] flex-1"
              disabled={sending}
            />
            <Button
              size="sm"
              loading={sending}
              onClick={() => void sendMessage()}
              icon="arrowRight"
              disabled={!input.trim()}
              className="shrink-0"
            >
              Enviar
            </Button>
          </div>
          <p className="mt-1 px-1 text-[0.62rem] text-mist">
            Enter envia · Shift+Enter quebra linha. A {displayName} pode executar ações administrativas; exclusões e
            envios em massa pedem sua confirmação.
          </p>
        </div>
      </AdminSection>

      <ConfirmAction
        open={confirmClear}
        title="Limpar conversa"
        question="Isso apaga todo o histórico de mensagens com o agente. A configuração e o modelo continuam salvos."
        consequences={[
          "As mensagens antigas somem do painel e não podem ser recuperadas.",
          "O agente passa a responder sem lembrar do que foi falado antes.",
        ]}
        confirmLabel="Limpar conversa"
        cancelLabel="Cancelar"
        variant="soft"
        onClose={() => setConfirmClear(false)}
        onConfirm={clearConversation}
      />

      <ConfirmAction
        open={confirmRemoveKey}
        title="Remover chave da OpenRouter"
        question="A chave da OpenRouter será apagada do servidor. O agente para de responder até você informar outra chave."
        consequences={[
          "A chave apagada não pode ser recuperada pelo painel.",
          "O histórico da conversa é mantido.",
        ]}
        confirmLabel="Remover chave"
        cancelLabel="Cancelar"
        onClose={() => setConfirmRemoveKey(false)}
        onConfirm={async () => {
          const ok = await saveConfig({ clearKey: true });
          if (ok) setConfirmRemoveKey(false);
        }}
      />
    </div>
  );
}
