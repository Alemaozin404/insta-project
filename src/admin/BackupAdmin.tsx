import { API_BASE, api, dateTimeBR } from "@/lib/api";
import { useToast } from "@/lib/store";
import { Icon } from "@/components/icons";
import { Alert, Button } from "@/components/ui";
import { AdminError, AdminLoading, useAdminData, useSaver } from "./shared";

type BackupRow = {
  id: string;
  kind: string;
  rowCount: number;
  sizeBytes: number;
  status: string;
  error: string | null;
  createdAt: string;
};

type Overview = {
  backups: BackupRow[];
  lastAuto: { at: string | null; status: string | null; error: string | null; id: string | null };
  lastOkAt: string | null;
  healthy: boolean;
  overdue: boolean;
  keep: number;
};

function sizeLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function BackupAdmin() {
  const { data, loading, error, reload } = useAdminData<Overview>("/admin/backup");
  const { save, busy } = useSaver();
  const toast = useToast();

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Segurança dos dados</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Backup do banco</h1>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Cópia automática uma vez por dia das tabelas principais (pedidos, cupons, assinaturas, catálogo e
            configurações). As últimas {data?.keep ?? 7} cópias ficam guardadas no próprio banco.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
            <Icon name="refresh" className="h-3.5 w-3.5" /> Atualizar
          </button>
          <Button
            size="sm"
            icon="shield"
            loading={busy === "backup"}
            onClick={async () => {
              const ok = await save("backup", () => api("/admin/backup", { method: "POST" }), "Backup criado.");
              if (ok) await reload();
            }}
          >
            Fazer backup agora
          </Button>
        </div>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={4} />
      ) : (
        <>
          {!data.healthy && (
            <Alert tone={data.lastAuto.status === "failed" ? "danger" : "warning"}>
              {data.lastAuto.status === "failed"
                ? `O último backup automático falhou${data.lastAuto.error ? `: ${data.lastAuto.error}` : "."} Use “Fazer backup agora” e verifique o banco.`
                : data.overdue
                  ? "O backup automático está atrasado (mais de 26 horas sem cópia). Ele roda na próxima visita ao site; você também pode gerar uma cópia agora."
                  : "O status do backup automático precisa de atenção."}
            </Alert>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="card p-4">
              <p className="text-[0.66rem] font-semibold uppercase tracking-[0.1em] text-mist">Último backup automático</p>
              <p className="mt-3 font-display text-sm font-bold">
                {data.lastAuto.at ? dateTimeBR(data.lastAuto.at) : "Ainda não rodou"}
              </p>
              <p className="mt-1 text-[0.68rem] text-mist">
                {data.lastAuto.status === "ok" ? "Concluído com sucesso" : data.lastAuto.status === "failed" ? "Falhou" : "Aguardando primeira execução"}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-[0.66rem] font-semibold uppercase tracking-[0.1em] text-mist">Última cópia válida</p>
              <p className="mt-3 font-display text-sm font-bold">
                {data.lastOkAt ? dateTimeBR(data.lastOkAt) : "Nenhuma ainda"}
              </p>
              <p className="mt-1 text-[0.68rem] text-mist">Automatica ou manual</p>
            </div>
            <div className="card p-4">
              <p className="text-[0.66rem] font-semibold uppercase tracking-[0.1em] text-mist">Cópias guardadas</p>
              <p className="mt-3 font-display text-2xl font-bold">{data.backups.length}</p>
              <p className="mt-1 text-[0.68rem] text-mist">Limite de {data.keep} mais recentes</p>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="border-b border-vetiver/8 px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold">Cópias recentes</h2>
            </div>
            {data.backups.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-mist">Nenhum backup criado ainda.</p>
            ) : (
              <div className="tbl-wrap border-0">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Tipo</th>
                      <th>Linhas</th>
                      <th>Tamanho</th>
                      <th>Status</th>
                      <th className="tbl-actions text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.backups.map((row) => (
                      <tr key={row.id}>
                        <td data-label="Data" className="text-[0.72rem]">{dateTimeBR(row.createdAt)}</td>
                        <td data-label="Tipo" className="text-mist">{row.kind === "auto" ? "Automático" : "Manual"}</td>
                        <td data-label="Linhas">{row.rowCount.toLocaleString("pt-BR")}</td>
                        <td data-label="Tamanho">{sizeLabel(row.sizeBytes)}</td>
                        <td data-label="Status">
                          <span className={row.status === "ok" ? "chip chip-green" : "chip chip-pink"}>
                            {row.status === "ok" ? "ok" : "falhou"}
                          </span>
                          {row.error && <p className="mt-1 max-w-xs text-[0.64rem] text-mist">{row.error}</p>}
                        </td>
                        <td data-label="Ações" className="text-right">
                          {row.status === "ok" && (
                            <a
                              className="btn btn-ghost btn-sm"
                              href={`${API_BASE}/api/admin/backup/${row.id}/download`}
                              download
                            >
                              Baixar JSON
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <Alert tone="info">
            O backup automático roda na primeira visita à API depois de 24 horas do último backup e guarda uma cópia em
            JSON das tabelas principais. Para guardar uma cópia fora do servidor, use “Baixar JSON”.
          </Alert>
        </>
      )}
    </div>
  );
}
