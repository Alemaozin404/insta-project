import { dateTimeBR } from "@/lib/api";
import { AdminError, AdminLoading, useAdminData } from "./shared";

type Log = {
  id: string;
  user_id: string | null;
  actor_email: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  details: string | null;
  created_at: string;
};

export default function ActivityAdmin() {
  const { data, loading, error, reload } = useAdminData<{ logs: Log[] }>("/admin/logs");

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Auditoria</p>
          <h1 className="font-display text-2xl font-bold tracking-tight">Atividade administrativa</h1>
          <p className="mt-1 text-xs text-mist">
            Registro de alterações de catálogo, preços, planos, cupons, pedidos e configurações.
          </p>
        </div>
        <button onClick={() => void reload()} className="btn btn-ghost btn-sm">
          Atualizar
        </button>
      </div>

      {error && <AdminError message={error} onRetry={() => void reload()} />}

      {loading || !data ? (
        <AdminLoading rows={6} />
      ) : data.logs.length === 0 ? (
        <div className="card p-10 text-center text-sm text-mist">Nenhum registro de atividade ainda.</div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Data</th>
                <th>Ação</th>
                <th>Responsável</th>
                <th>Entidade</th>
                <th>Detalhes</th>
              </tr>
            </thead>
            <tbody>
              {data.logs.map((log) => (
                <tr key={log.id}>
                  <td data-label="Data" className="whitespace-nowrap text-[0.7rem] text-mist">{dateTimeBR(log.created_at)}</td>
                  <td data-label="Ação" className="font-medium">{log.action}</td>
                  <td data-label="Responsável" className="text-mist">{log.actor_email ?? "sistema"}</td>
                  <td data-label="Entidade" className="text-mist">{log.entity ?? "—"}</td>
                  <td data-label="Detalhes" className="text-[0.68rem] text-mist">
                    <span className="block max-w-[22rem] truncate" title={log.details ?? ""}>
                      {log.details ?? "—"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
