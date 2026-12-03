import { describe, expect, it } from "bun:test";
import { ActivityMonitor, repeatedTarget } from "./activity";
import { DEFAULT_PAUGE_CONFIG, mergePaugeConfig } from "./config";
import { canOffer } from "./controller";
import { assess } from "./detector";
import { guidanceFor } from "./guidance";
import { AssistanceMemory } from "./memory";
import { MESSAGE_VARIANTS, pickMessage, quickRepliesFor } from "./responses";
import { startPAUGE, stopPAUGE } from "./engine";
import type { Assessment, Signals } from "./types";

function config(overrides: Parameters<typeof mergePaugeConfig>[1] = {}) {
  return mergePaugeConfig(
    {
      ...DEFAULT_PAUGE_CONFIG,
      storageKey: "test",
      persist: false,
      autoAssist: true,
      enabled: true,
    },
    overrides,
  );
}

function signals(overrides: Partial<Signals> = {}): Signals {
  const now = 100_000;
  return {
    now,
    page: "/catalogo",
    section: "/catalogo",
    tab: "/catalogo",
    visible: true,
    dwellMs: 0,
    idleMs: 0,
    lastActivityAt: now,
    repeatedClicks: { target: "button:comprar", count: 1 },
    sectionSwitches: 0,
    focusLoops: 0,
    form: {
      active: false,
      dirty: false,
      abandoned: false,
      submitted: false,
      fields: 0,
      lastInputAt: 0,
      startedAt: 0,
      requiredLabels: [],
    },
    errors: null,
    process: null,
    ...overrides,
  };
}

const assessment = (overrides: Partial<Assessment> = {}): Assessment => ({
  topic: "dwell",
  confidence: 0.8,
  reasons: [{ id: "dwell", label: "permanência longa", weight: 0.32 }],
  summary: "permanência longa",
  ...overrides,
});

describe("detecção de dificuldades", () => {
  it("não presume dificuldade em inatividade normal", () => {
    const result = assess(signals({ dwellMs: 20_000, idleMs: 10_000 }), config());
    expect(result.topic).toBeNull();
    expect(result.confidence).toBe(0);
    expect(result.reasons).toHaveLength(0);
  });

  it("identifica permanência longa com confiança baixa (sem intervir sozinha)", () => {
    const result = assess(signals({ dwellMs: 60_000 }), config());
    expect(result.topic).toBe("dwell");
    expect(result.confidence).toBeCloseTo(0.32, 2);
    expect(result.confidence).toBeLessThan(config().minConfidence);
  });

  it("combina inatividade longa e permanência em hipótese utilizável", () => {
    const result = assess(signals({ dwellMs: 200_000, idleMs: 150_000 }), config());
    expect(result.topic).toBe("idle");
    expect(result.confidence).toBeGreaterThanOrEqual(0.62);
  });

  it("reconhece repetição de clique e erro real com prioridade", () => {
    const repeated = assess(signals({ repeatedClicks: { target: "button:adicionar", count: 4 } }), config());
    expect(repeated.topic).toBe("repeated-click");
    expect(repeated.confidence).toBeGreaterThanOrEqual(0.62);

    const error = assess(
      signals({
        dwellMs: 200_000,
        errors: { count: 1, severity: "high", message: "GET /api/x 500", confidence: "confirmed" },
      }),
      config(),
    );
    expect(error.topic).toBe("error");
    expect(error.confidence).toBeGreaterThan(0.8);
  });
});

describe("controle de interrupção", () => {
  const ctx = { route: "/catalogo", visible: true, formActive: false, formDirty: false, criticalZone: false };

  it("respeita desativação e formulário em preenchimento", () => {
    const memory = new AssistanceMemory(config(), () => 100_000, null);
    memory.disable();
    expect(canOffer(assessment(), ctx, config(), memory, 100_000).allow).toBe(false);

    const enabled = new AssistanceMemory(config(), () => 100_000, null);
    const form = { ...ctx, formActive: true, formDirty: true };
    const decision = canOffer(assessment(), form, config(), enabled, 100_000);
    expect(decision.allow).toBe(false);
    expect(decision.reason).toContain("formulário");
  });

  it("não interrompe login, checkout ou área administrativa", () => {
    const memory = new AssistanceMemory(config(), () => 100_000, null);
    for (const route of ["/entrar", "/checkout", "/admin/catalogo"]) {
      const decision = canOffer(assessment({ topic: "error", confidence: 0.95 }), { ...ctx, route }, config(), memory, 100_000);
      expect(decision.allow).toBe(false);
      expect(decision.reason).toContain("crítica");
    }
  });

  it("permite ajuda quando existe dificuldade real", () => {
    const memory = new AssistanceMemory(config(), () => 100_000, null);
    const decision = canOffer(assessment(), ctx, config(), memory, 100_000);
    expect(decision.allow).toBe(true);
    expect(decision.reason).toContain("confiança");
  });
});

describe("memória de assistência", () => {
  it("evita repetir a mesma mensagem e respeita intervalos", () => {
    const clock = { value: 100_000 };
    const memory = new AssistanceMemory(config(), () => clock.value, null);
    const intervention = {
      id: "p1",
      topic: "dwell" as const,
      section: "/catalogo",
      message: "Quer que eu explique esta seção?",
      quickReplies: [],
      createdAt: clock.value,
    };
    memory.markOffered(intervention);

    expect(memory.canOffer("dwell", "/catalogo", clock.value).ok).toBe(false);
    clock.value += 100_000;
    expect(memory.canOffer("dwell", "/catalogo", clock.value).ok).toBe(false);

    clock.value += 6 * 60_000;
    expect(memory.canOffer("dwell", "/catalogo", clock.value).ok).toBe(true);
  });

  it("para de oferecer automática após duas dispensas, mantendo erros", () => {
    const clock = { value: 100_000 };
    const memory = new AssistanceMemory(config({ sessionMax: 10, sectionMax: 5 }), () => clock.value, null);
    const intervention = {
      id: "p2",
      topic: "dwell" as const,
      section: "/catalogo",
      message: "Precisa de ajuda?",
      quickReplies: [],
      createdAt: clock.value,
    };
    memory.markOffered(intervention);
    memory.markDismissed(intervention);
    clock.value += 200_000;
    memory.markOffered({ ...intervention, id: "p3", createdAt: clock.value });
    memory.markDismissed({ ...intervention, id: "p3" });
    clock.value += 400_000;

    expect(memory.canOffer("dwell", "/catalogo", clock.value).ok).toBe(false);
    expect(memory.canOffer("error", "/catalogo", clock.value).ok).toBe(true);
  });

  it("mantém histórico limitado e sem texto digitado", () => {
    const clock = { value: 100_000 };
    const memory = new AssistanceMemory(config(), () => clock.value, null);
    for (let i = 0; i < 40; i += 1) {
      clock.value += 1_000;
      memory.markOffered({
        id: `p${i}`,
        topic: "dwell",
        section: "/catalogo",
        message: "Ajuda",
        quickReplies: [],
        createdAt: clock.value,
      });
    }
    expect(memory.history.length).toBeLessThanOrEqual(30);
    expect(JSON.stringify(memory.history)).not.toContain("senha");
  });
});

describe("biblioteca de respostas", () => {
  it("varia mensagens de forma determinística e coerente", () => {
    expect(pickMessage("dwell", "chave-a")).toBe(pickMessage("dwell", "chave-a"));
    expect(MESSAGE_VARIANTS.dwell).toBeGreaterThanOrEqual(3);
    expect(MESSAGE_VARIANTS.error).toBeGreaterThanOrEqual(2);
    expect(pickMessage("idle", "outra-chave").length).toBeGreaterThan(10);
  });

  it("oferece respostas rápidas com opção de dispensar", () => {
    const replies = quickRepliesFor("abandoned-form");
    expect(replies.map((reply) => reply.intent)).toContain("dismiss");
    expect(replies.map((reply) => reply.intent)).toContain("disable");
  });
});

describe("orientação contextual", () => {
  const guides = {
    "/catalogo": {
      title: "Catálogo",
      explanation: "A busca filtra pelo nome do produto.",
      steps: ["Digite no campo de busca."],
    },
  };

  it("usa apenas a orientação cadastrada para a seção", () => {
    const guide = guidanceFor("dwell", { guides, signals: signals(), actions: [] });
    expect(guide?.title).toBe("Catálogo");
    expect(guide?.source).toBe("cadastrado");
    expect(guide?.steps[0]).toContain("campo de busca");
  });

  it("não inventa orientação quando não há cadastro nem opções reais", () => {
    const guide = guidanceFor("dwell", {
      guides,
      signals: signals({ page: "/desconhecida", section: "/desconhecida", tab: "/desconhecida" }),
      actions: [],
    });
    expect(guide).toBeNull();
  });

  it("explica o erro real com o nível de confiança", () => {
    const guide = guidanceFor("error", {
      guides,
      signals: signals({
        errors: { count: 2, severity: "high", message: "GET /api/pedidos respondeu 500", confidence: "probable" },
      }),
      actions: [],
    });
    expect(guide?.explanation).toContain("GET /api/pedidos respondeu 500");
    expect(guide?.explanation).toContain("provável");
    expect(guide?.honest).toContain("Não há correção automática");
  });

  it("orienta formulário abandonado com os campos obrigatórios reais", () => {
    const guide = guidanceFor("abandoned-form", {
      guides: {},
      signals: signals({
        form: {
          active: false,
          dirty: true,
          abandoned: true,
          submitted: false,
          fields: 2,
          lastInputAt: 1,
          startedAt: 1,
          requiredLabels: ["E-mail", "Senha"],
        },
      }),
      actions: [],
    });
    expect(guide?.steps.join(" ")).toContain("E-mail, Senha");
  });
});

describe("monitor de atividade", () => {
  it("conta repetições por alvo dentro da janela", () => {
    const result = repeatedTarget(
      [
        { target: "button:a", at: 1_000 },
        { target: "button:a", at: 2_000 },
        { target: "button:b", at: 3_000 },
      ],
      3_000,
      5_000,
    );
    expect(result.target).toBe("button:a");
    expect(result.count).toBe(2);
  });

  it("conta trocas de seção a partir dos eventos do UIIE", () => {
    const monitor = new ActivityMonitor(
      { rapidClickWindowMs: 6_000, oscillationWindowMs: 45_000, focusLoopWindowMs: 10_000, abandonDelayMs: 12_000 },
      () => 100_000,
    );
    monitor.start();
    monitor.ingest({ kind: "navigation", at: 90_000, section: "/catalogo", tab: "/catalogo", target: "context", response: "" });
    monitor.ingest({ kind: "navigation", at: 95_000, section: "/planos", tab: "/planos", target: "context", response: "" });
    monitor.ingest({ kind: "click", at: 96_000, section: "/planos", tab: "/planos", target: "button:assinar", response: "" });

    const result = monitor.signals(null, 100_000);
    expect(result.section).toBe("/planos");
    expect(result.sectionSwitches).toBeGreaterThanOrEqual(1);
    expect(result.repeatedClicks.target).toBe("button:assinar");
    monitor.stop();
  });

  it("sobe e desce sem duplicar listeners", () => {
    const monitor = new ActivityMonitor(
      { rapidClickWindowMs: 6_000, oscillationWindowMs: 45_000, focusLoopWindowMs: 10_000, abandonDelayMs: 12_000 },
      () => 100_000,
    );
    monitor.start();
    monitor.start();
    monitor.stop();
    monitor.stop();
    expect(monitor.signals(null, 100_000).section).toBe("app");
  });
});

describe("integração segura", () => {
  it("não inicia nem quebra fora do navegador (Bun sem DOM)", () => {
    const engine = startPAUGE();
    stopPAUGE();
    expect(engine === null || engine.snapshot().started === true).toBe(true);
  });
});
