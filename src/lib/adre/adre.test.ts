import { describe, expect, it } from "bun:test";
import { ADREEngine } from "./engine";
import { analyzeIncident } from "./analyzer";
import { DEFAULT_ADRE_CONFIG, mergeADREConfig } from "./config";
import { fingerprintOf, firstFrame, normalizeMessage } from "./fingerprint";
import { IncidentMemory } from "./memory";
import { buildPrompt } from "./prompt";
import { redact } from "./sanitize";
import { detectOverflow } from "./monitor";
import { RepairValidator } from "./validator";

function makeConfig(overrides: Parameters<typeof mergeADREConfig>[1] = {}) {
  return mergeADREConfig(
    {
      ...DEFAULT_ADRE_CONFIG,
      persist: false,
      storageKey: "test",
      appName: "Teste",
      environment: "test",
    },
    overrides,
  );
}

function makeMemory(clock: { value: number }, overrides: Parameters<typeof mergeADREConfig>[1] = {}) {
  return new IncidentMemory(makeConfig(overrides), {
    storage: null,
    now: () => clock.value,
  });
}

describe("sanitização", () => {
  it("remove e-mails, tokens e valores sensíveis mantendo o caminho útil", () => {
    const raw =
      "POST https://api.example.com/auth?token=abc123&user=me%40mail.com falhou para joao@example.com com Bearer abc.def-ghi";
    const clean = redact(raw);
    expect(clean).not.toContain("joao@example.com");
    expect(clean).not.toContain("abc123");
    expect(clean).not.toContain("abc.def-ghi");
    expect(clean).toContain("api.example.com/auth");
  });
});

describe("fingerprint", () => {
  it("agrupa o mesmo defeito mesmo com ids e números variáveis", () => {
    const a = fingerprintOf({
      category: "http",
      page: "/catalogo",
      message: "GET /api/items/1234 respondeu 500 na tentativa 77",
    });
    const b = fingerprintOf({
      category: "http",
      page: "/catalogo",
      message: "GET /api/items/9876 respondeu 500 na tentativa 12",
    });
    expect(a).toBe(b);
  });

  it("separa categorias e páginas diferentes", () => {
    const base = { message: "falha", page: "/a" } as const;
    expect(fingerprintOf({ ...base, category: "http" })).not.toBe(fingerprintOf({ ...base, category: "javascript" }));
    expect(fingerprintOf({ ...base, category: "http" })).not.toBe(
      fingerprintOf({ category: "http", message: "falha", page: "/b" }),
    );
  });

  it("normaliza mensagem removendo valores variáveis", () => {
    expect(normalizeMessage("Erro 500 no item 12345")).toBe("Erro # no item #");
  });

  it("extrai arquivo, linha e componente do stack", () => {
    const frame = firstFrame(
      "Error: boom\n    at Home (http://localhost:5173/src/pages/Home.tsx?t=123:45:12)\n    at renderWithHooks (/node_modules/react.js:1:2)",
    );
    expect(frame?.file).toBe("/src/pages/Home.tsx");
    expect(frame?.line).toBe(45);
    expect(frame?.component).toBe("Home");
  });
});

describe("memória de incidentes", () => {
  it("deduplica ocorrências da mesma falha e acumula evidências", () => {
    const clock = { value: 1_000 };
    const memory = makeMemory(clock);
    const first = memory.record({ category: "javascript", message: "TypeError: x is undefined", stack: "at A (a.ts:1:2)" });
    clock.value += 500;
    const second = memory.record({ category: "javascript", message: "TypeError: x is undefined", stack: "at A (a.ts:1:2)" });

    expect(memory.all()).toHaveLength(1);
    expect(second.id).toBe(first.id);
    expect(second.count).toBe(2);
    expect(first.rootCause.statement.length).toBeGreaterThan(0);
  });

  it("reabre como reincidente um incidente que havia sido corrigido", () => {
    const clock = { value: 1_000 };
    const memory = makeMemory(clock);
    const incident = memory.record({ category: "http", message: "GET /api/x falhou", status: 500 });
    memory.setStatus(incident.id, "fixed");
    clock.value += 1_000;
    memory.record({ category: "http", message: "GET /api/x falhou", status: 500 });
    expect(memory.get(incident.id)?.status).toBe("regressed");
  });

  it("respeita teto total e retenção por tempo", () => {
    const clock = { value: 10_000 };
    const memory = makeMemory(clock, { maxIncidents: 2, retentionMs: 5_000 });
    memory.record({ category: "javascript", message: "erro um" });
    memory.record({ category: "javascript", message: "erro dois" });
    memory.record({ category: "javascript", message: "erro três" });
    expect(memory.all()).toHaveLength(2);

    clock.value += 10_000;
    memory.record({ category: "javascript", message: "erro quatro" });
    expect(memory.all().every((incident) => incident.createdAt >= 10_000)).toBe(true);
  });

  it("ignora ruídos configurados sem contá-los como falha ativa", () => {
    const memory = makeMemory({ value: 1_000 }, { ignorePatterns: [/ResizeObserver loop/i] });
    const incident = memory.record({ category: "javascript", message: "ResizeObserver loop completed" });
    expect(incident.status).toBe("ignored");
    expect(memory.open()).toHaveLength(0);
  });
});

describe("análise de causa raiz", () => {
  it("confirma erro de servidor 5xx e eleva a severidade", () => {
    const analysis = analyzeIncident({
      category: "http",
      message: "POST /api/pedidos respondeu 500",
      status: 500,
      url: "/api/pedidos",
      method: "POST",
    });
    expect(analysis.severity).toBe("high");
    expect(analysis.rootCause.confidence).toBe("confirmed");
    expect(analysis.rootCause.statement).toContain("servidor");
  });

  it("trata CORS como causa confirmada e aponta dependências", () => {
    const analysis = analyzeIncident({
      category: "javascript",
      message: "Access to fetch blocked by CORS policy: No 'Access-Control-Allow-Origin' header",
    });
    expect(analysis.rootCause.confidence).toBe("confirmed");
    expect(analysis.dependencies.join(" ")).toContain("CORS");
  });

  it("não inventa causa quando não há evidência suficiente", () => {
    const analysis = analyzeIncident({ category: "javascript", message: "Algo inesperado aconteceu" });
    expect(analysis.rootCause.confidence).toBe("unknown");
    expect(analysis.rootCause.unknowns.length).toBeGreaterThan(0);
  });
});

describe("prompt técnico", () => {
  it("inclui todas as seções obrigatórias, evidências e restrições", () => {
    const clock = { value: 1_000 };
    const memory = makeMemory(clock);
    const incident = memory.record({
      category: "http",
      message: "GET /api/catalogo respondeu 503",
      status: 503,
      url: "/api/catalogo",
      method: "GET",
      stack: "Error: 503\n    at loadCatalog (/src/lib/api.ts:42:7)",
    });
    const prompt = buildPrompt(incident, memory.config);

    for (const section of [
      "## CONTEXT",
      "## INCIDENT",
      "## TECHNICAL EVIDENCE",
      "## ROOT CAUSE",
      "## AFFECTED COMPONENTS",
      "## REPAIR OBJECTIVE",
      "## IMPLEMENTATION STRATEGY",
      "## RESTRICTIONS",
      "## VALIDATION",
      "## REGRESSION PREVENTION",
    ]) {
      expect(prompt).toContain(section);
    }
    expect(prompt).toContain(incident.id);
    expect(prompt).toContain("/src/lib/api.ts:42");
    expect(prompt).toContain("Não mascarar erros");
    expect(prompt).toContain("Não alterar partes não relacionadas ao incidente");
    expect(prompt).toContain("CONFIRMADA");
  });
});

describe("validação de correção", () => {
  it("não aprova apenas porque o erro parou de aparecer", async () => {
    const clock = { value: 10_000 };
    const memory = makeMemory(clock);
    const incident = memory.record({ category: "javascript", message: "TypeError: falha" });
    const validator = new RepairValidator(memory, () => clock.value);

    validator.start(incident.id);
    clock.value += 10_000;
    const result = await validator.finish(incident.id, { minWindowMs: 5_000 });

    expect(result?.verdict).toBe("failed");
    expect(result?.checks).toHaveLength(0);
    expect(memory.get(incident.id)?.status).toBe("open");
    expect(result?.notes.join(" ")).toContain("Nenhuma verificação");
  });

  it("reprova quando a mesma falha recorre durante a validação", async () => {
    const clock = { value: 10_000 };
    const memory = makeMemory(clock);
    const incident = memory.record({ category: "http", message: "GET /api/x 500", status: 500 });
    const validator = new RepairValidator(memory, () => clock.value);
    validator.registerCheck({ id: "smoke", run: () => true, description: "smoke ok" });

    validator.start(incident.id);
    clock.value += 3_000;
    memory.record({ category: "http", message: "GET /api/x 500", status: 500 });
    clock.value += 4_000;
    const result = await validator.finish(incident.id, { minWindowMs: 5_000 });

    expect(result?.recurring).toBe(true);
    expect(result?.verdict).toBe("failed");
    expect(memory.get(incident.id)?.status).toBe("regressed");
  });

  it("aprova somente com verificação, janela mínima e sem recorrência", async () => {
    const clock = { value: 10_000 };
    const memory = makeMemory(clock);
    const incident = memory.record({ category: "javascript", message: "ReferenceError: foo" });
    const validator = new RepairValidator(memory, () => clock.value);
    validator.registerCheck({ id: "home-render", run: () => true, description: "home renderizou" });

    validator.start(incident.id);
    clock.value += 6_000;
    const result = await validator.finish(incident.id, { minWindowMs: 5_000 });

    expect(result?.verdict).toBe("passed");
    expect(result?.checks).toHaveLength(1);
    expect(memory.get(incident.id)?.status).toBe("fixed");
  });

  it("reprova verificação que lança erro, sem esconder a falha", async () => {
    const clock = { value: 10_000 };
    const memory = makeMemory(clock);
    const incident = memory.record({ category: "javascript", message: "TypeError: y" });
    const validator = new RepairValidator(memory, () => clock.value);
    validator.registerCheck({
      id: "quebrada",
      run: () => {
        throw new Error("check explodiu");
      },
    });

    validator.start(incident.id);
    clock.value += 6_000;
    const result = await validator.finish(incident.id, { minWindowMs: 5_000 });

    expect(result?.verdict).toBe("failed");
    expect(result?.checks[0].detail).toContain("check explodiu");
  });
});

describe("saúde e utilidades", () => {
  it("calcula overflow apenas quando existe excesso real", () => {
    expect(detectOverflow(390, 390)).toBe(0);
    expect(detectOverflow(384, 390)).toBe(0);
    expect(detectOverflow(412, 390)).toBe(22);
  });

  it("penaliza a saúde apenas com incidentes ativos", () => {
    const engine = new ADREEngine({ persist: false });
    expect(engine.snapshot().health.score).toBe(100);

    const incident = engine.report({ category: "javascript", message: "TypeError: crítica" });
    expect(engine.snapshot().health.open).toBe(1);
    expect(engine.snapshot().health.score).toBeLessThan(100);

    engine.setStatus(incident.id, "fixed");
    expect(engine.snapshot().health.open).toBe(0);
    expect(engine.snapshot().health.score).toBe(100);
  });

  it("gera prompt sob demanda e invalida cache quando há nova evidência", () => {
    const engine = new ADREEngine({ persist: false });
    const incident = engine.report({ category: "javascript", message: "erro X" });
    const first = engine.promptFor(incident.id);
    expect(first).toContain(incident.id);
    expect(engine.promptFor(incident.id)).toBe(first);

    engine.report({ category: "javascript", message: "erro X" });
    expect(engine.memory.get(incident.id)?.prompt).toBe("");
  });
});
