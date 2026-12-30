import { useState } from "react";
import { Icon } from "@/components/icons";
import { Button, Input, Textarea, Select, Alert } from "@/components/ui";
import { api } from "@/lib/api";

export default function NotificationsAdmin() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [type, setType] = useState("news");
  const [channel, setChannel] = useState("all");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError("Informe o título.");
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api<{ ok: boolean; count: number }>("/admin/notifications/broadcast", {
        method: "POST",
        body: {
          title: title.trim(),
          body: body.trim() || null,
          link: link.trim() || null,
          type,
          channel: channel === "all" ? null : channel,
        },
      });
      setMessage(`Notificação enviada para ${res.count} usuário(s).`);
      setTitle("");
      setBody("");
      setLink("");
    } catch (err: any) {
      setError(err?.message ?? "Não foi possível enviar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="container-x py-8">
      <div className="mb-6">
        <h1 className="font-display text-2xl font-bold">Notificações</h1>
        <p className="mt-1 text-sm text-mist">
          Envie avisos, novidades e ofertas para os usuários (aparecem no sino do cabeçalho).
        </p>
      </div>

      <div className="card max-w-2xl p-6">
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          {message && <Alert tone="success">{message}</Alert>}

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-mist">Título</label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Nova oferta no TikTok" />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-mist">Mensagem</label>
            <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} placeholder="Detalhes da novidade ou oferta." />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-mist">Link (opcional)</label>
            <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="/catalogo ou /planos" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-mist">Tipo</label>
              <Select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="news">Novidade</option>
                <option value="offer">Oferta</option>
                <option value="order">Pedido</option>
                <option value="info">Informação</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-mist">Canal</label>
              <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
                <option value="all">Todos os canais</option>
                <option value="instagram">Instagram</option>
                <option value="tiktok">TikTok</option>
              </Select>
            </div>
          </div>

          <div className="pt-2">
            <Button type="submit" disabled={saving} icon="bell">
              {saving ? "Enviando..." : "Enviar notificação"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
