// Camada de banco para Cloudflare D1.
//
// A API antiga usava `bun:sqlite` (síncrono). A D1 só tem API assíncrona, então
// este módulo expõe `all/first/run/exec` como Promises. Toda função que consulta
// o banco precisa de `await`.

export type Row = Record<string, any>;

export type Db = {
  all<T = Row>(sql: string, ...params: unknown[]): Promise<T[]>;
  first<T = Row>(sql: string, ...params: unknown[]): Promise<T | null>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
};

// D1 recusa `undefined` e não sabe o que fazer com booleanos.
function clean(params: unknown[]): unknown[] {
  return params.map((v) => {
    if (v === undefined) return null;
    if (typeof v === "boolean") return v ? 1 : 0;
    return v;
  });
}

export function makeDb(d1: any): Db {
  return {
    async all<T>(sql: string, ...params: unknown[]) {
      const res = await d1.prepare(sql).bind(...clean(params)).all();
      return (res?.results ?? []) as T[];
    },
    async first<T>(sql: string, ...params: unknown[]) {
      const row = await d1.prepare(sql).bind(...clean(params)).first();
      return (row ?? null) as T | null;
    },
    async run(sql: string, ...params: unknown[]) {
      const res = await d1.prepare(sql).bind(...clean(params)).run();
      return { changes: res?.meta?.changes ?? 0 };
    },
    // `d1.exec()` divide o texto por linha, então uma tabela com várias linhas
    // quebra. Aqui cada comando já vem isolado: usamos prepare().run().
    async exec(sql: string) {
      await d1.prepare(sql).run();
    },
  };
}

export const uuid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
