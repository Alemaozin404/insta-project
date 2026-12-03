import { describe, expect, test } from "bun:test";
import { DEFAULT_CONFIG, mergeConfig } from "./config";
import { ContextManager } from "./context";
import { hasSequence, hoverIntent, isRepeat } from "./analyzer";
import { InteractionMemory } from "./memory";
import { createThrottle } from "./performance";
import { selectResponse } from "./selector";

const limits = { maxEvents: 20, maxPerSection: 8, ttlMs: 60_000 };

const record = (memory: InteractionMemory, kind: "click" | "scroll" | "hover", at: number, section = "s", target = "a") =>
  memory.add({ kind, at, section, tab: section, target, response: "" });

describe("UIIE core", () => {
  test("memória respeita TTL, teto global e teto por seção", () => {
    const memory = new InteractionMemory({ maxEvents: 5, maxPerSection: 3, ttlMs: 1_000 });
    const now = 10_000;
    for (let i = 0; i < 5; i++) record(memory, "click", now + i, "a");
    record(memory, "click", now - 5_000, "a"); // expirado
    expect(memory.recent("a", "click", 1_000, now + 10).length).toBe(3);
    expect(memory.size()).toBeLessThanOrEqual(5);
  });

  test("clique repetido no mesmo alvo é reconhecido só dentro da janela", () => {
    const memory = new InteractionMemory(limits);
    memory.add({ kind: "click", at: 1_000, section: "s", tab: "s", target: "button", response: "" });
    expect(isRepeat(memory, "s", "button", 700, 1_400)).toBe(true);
    expect(isRepeat(memory, "s", "button", 700, 2_400)).toBe(false);
    expect(isRepeat(memory, "s", "other", 700, 1_400)).toBe(false);
  });

  test("sequência de interações é reconhecida", () => {
    const memory = new InteractionMemory(limits);
    const base = 5_000;
    record(memory, "click", base, "s", "a");
    record(memory, "scroll", base + 10, "s", "document");
    record(memory, "click", base + 20, "s", "b");
    expect(hasSequence(memory, "s", ["click", "scroll", "click"], 5_000, base + 30)).toBe(true);
    expect(hasSequence(memory, "s", ["scroll", "click"], 5_000, base + 30)).toBe(true);
    expect(hasSequence(memory, "s", ["click", "click"], 5_000, base + 30)).toBe(false);
  });

  test("hover só vira intenção depois da permanência", () => {
    expect(hoverIntent(0, 140, 1_000)).toBe(false);
    expect(hoverIntent(1_000, 140, 1_100)).toBe(false);
    expect(hoverIntent(1_000, 140, 1_150)).toBe(true);
  });

  test("seletor evita repetir a última resposta da seção", () => {
    const memory = new InteractionMemory(limits);
    memory.add({ kind: "click", at: 1_000, section: "s", tab: "s", target: "a", response: "press" });
    expect(selectResponse(memory, "s", ["press", "tap"], () => 0)).toBe("tap");
    expect(selectResponse(memory, "outra", ["press"], () => 0)).toBe("press");
    expect(selectResponse(memory, "s", [], () => 0)).toBe("none");
  });

  test("throttle agrupa chamadas repetidas em uma execução", async () => {
    const throttle = createThrottle(10);
    let calls = 0;
    throttle.run(() => calls++);
    throttle.run(() => calls++);
    throttle.run(() => calls++);
    await Bun.sleep(60);
    expect(calls).toBe(1);
    throttle.cancel();
  });

  test("config mescla parcialmente sem perder sensores", () => {
    const config = mergeConfig(DEFAULT_CONFIG, {
      sensors: { keyboard: false },
      feedback: { hover: true },
      resolve: { section: () => "minha-secao" },
    });
    expect(config.sensors.keyboard).toBe(false);
    expect(config.sensors.mouse).toBe(true);
    expect(config.feedback.hover).toBe(true);
    expect(config.feedback.press).toBe(true);
    expect(config.resolve.section?.()).toBe("minha-secao");
  });

  test("contexto detecta troca de seção e de aba", () => {
    let section = "a";
    let tab = "a";
    const context = new ContextManager({ section: () => section, tab: () => tab });
    expect(context.changed().kind).toBe("none");

    tab = "a-2";
    const tabChange = context.changed();
    expect(tabChange.changed).toBe(true);
    expect(tabChange.kind).toBe("tab");

    section = "b";
    const navigation = context.changed();
    expect(navigation.changed).toBe(true);
    expect(navigation.kind).toBe("navigation");
  });
});
