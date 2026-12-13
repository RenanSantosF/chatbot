"use client";

import { useEffect, useState } from "react";
import { ExternalLink, ShoppingBag } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { cn } from "@/lib/utils";

interface PedidoResumido {
  id: string;
  codigo: string;
  status: string;
  tipo: string;
  total: string;
  feitoEm: string;
  agendadoPara?: string;
  itens: string[];
  acompanhar: string;
}

/** Cor pelo momento do pedido: concluído some no cinza, cancelado em vermelho. */
function corDoStatus(status: string) {
  const s = status.toLowerCase();
  if (s.includes("cancel")) return "bg-destructive/10 text-destructive";
  if (s.includes("entregue") || s.includes("conclu") || s.includes("retirado")) return "bg-muted text-muted-foreground";
  if (s.includes("saiu") || s.includes("caminho")) return "bg-blue-500/10 text-blue-700 dark:text-blue-300";
  if (s.includes("aguardando a loja")) return "bg-amber-500/15 text-amber-800 dark:text-amber-300";
  return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
}

/**
 * Pedidos do cliente no Dinoo, no painel da conversa.
 *
 * Quem assume a conversa da IA responde "cadê meu pedido?" vendo o status
 * ali mesmo, sem trocar de sistema nem procurar pelo telefone. Sem
 * integração ligada a seção não aparece.
 */
export function PedidosDinoo({ conversationId }: { conversationId: string }) {
  const [dados, setDados] = useState<{ ligada: boolean; pedidos: PedidoResumido[] } | null>(null);

  useEffect(() => {
    let cancelado = false;
    apiFetch<{ ligada: boolean; pedidos: PedidoResumido[] }>(
      `/integrations/dinoo/pedidos?conversa=${encodeURIComponent(conversationId)}`,
    )
      .then((r) => {
        if (!cancelado) setDados(r);
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [conversationId]);

  if (!dados?.ligada) return null;

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
        <ShoppingBag className="size-3.5" />
        Pedidos no Dinoo
      </h3>
      {dados.pedidos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum pedido nos últimos 30 dias.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {dados.pedidos.map((p) => (
            <div key={p.id} className="flex flex-col gap-1 rounded-md border p-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">#{p.codigo}</span>
                <span className="font-semibold tabular-nums">{p.total}</span>
              </div>
              <span className={cn("self-start rounded px-1.5 py-0.5 text-[11px] font-semibold", corDoStatus(p.status))}>
                {p.status}
              </span>
              <p className="line-clamp-2 text-xs text-muted-foreground">{p.itens.join(", ")}</p>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="min-w-0">
                  {p.tipo} · {p.agendadoPara ? `agendado: ${p.agendadoPara}` : p.feitoEm}
                </span>
                <a
                  href={p.acompanhar}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
                >
                  Acompanhar
                  <ExternalLink className="size-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
