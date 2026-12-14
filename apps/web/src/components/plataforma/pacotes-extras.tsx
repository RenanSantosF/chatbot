"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/lib/api-error";
import { emReais, paraCentavos } from "./preco-do-plano";

interface Pacote {
  quantidade: number;
  centavos: number;
}

interface Linha {
  quantidade: string;
  preco: string;
}

const paraLinha = (p: Pacote): Linha => ({
  quantidade: String(p.quantidade),
  preco: emReais(p.centavos),
});

/** As linhas da tela como pacotes; null se alguma estiver incompleta. */
function paraPacotes(linhas: Linha[]): Pacote[] | null {
  const pacotes: Pacote[] = [];
  for (const l of linhas) {
    const quantidade = Number(l.quantidade.replace(/\D/g, ""));
    const centavos = paraCentavos(l.preco);
    if (!quantidade || centavos == null || centavos < 100) return null;
    pacotes.push({ quantidade, centavos });
  }
  return pacotes.sort((a, b) => a.quantidade - b.quantidade);
}

/**
 * Os pacotes de respostas extras de IA, editados aqui como o preço do
 * plano. A Stripe recebe os preços novos sozinha na próxima compra.
 */
export function PacotesExtras() {
  const [salvos, setSalvos] = useState<Pacote[] | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [salvando, setSalvando] = useState(false);
  // Nunca salvo aqui: o botão fica ativo pra gravar a lista de uma vez.
  const [jaSalvo, setJaSalvo] = useState(true);

  useEffect(() => {
    apiFetch<{ pacotes: Pacote[]; salvo?: boolean }>("/plataforma/pacotes")
      .then(({ pacotes, salvo }) => {
        setJaSalvo(salvo !== false);
        setSalvos(pacotes);
        setLinhas(pacotes.map(paraLinha));
      })
      .catch(() => toast.error("Não deu para carregar os pacotes extras."));
  }, []);

  const pacotes = paraPacotes(linhas);
  const mudou =
    pacotes != null &&
    (!jaSalvo || JSON.stringify(pacotes) !== JSON.stringify(salvos));

  function mudar(i: number, campo: keyof Linha, valor: string) {
    setLinhas((atual) =>
      atual.map((l, j) => (j === i ? { ...l, [campo]: valor } : l)),
    );
  }

  async function salvar() {
    if (pacotes == null) return;
    setSalvando(true);
    try {
      const r = await apiFetch<{ pacotes: Pacote[] }>("/plataforma/pacotes", {
        method: "POST",
        body: JSON.stringify({ pacotes }),
      });
      setSalvos(r.pacotes);
      setJaSalvo(true);
      setLinhas(r.pacotes.map(paraLinha));
      toast.success("Pacotes salvos.");
    } catch (e) {
      toast.error(
        e instanceof ApiError ? e.message : "Não deu para salvar os pacotes.",
      );
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pacotes de respostas extras</CardTitle>
        <p className="text-sm text-muted-foreground">
          O que o cliente compra quando acaba a cota do mês. Quem já comprou
          não é afetado.
        </p>
      </CardHeader>
      <CardContent>
        {salvos == null ? (
          <Skeleton className="h-32 w-full max-w-md" />
        ) : (
          <form
            className="flex max-w-md flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void salvar();
            }}
          >
            {linhas.map((l, i) => (
              <div key={i} className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Input
                    inputMode="numeric"
                    aria-label="Quantidade de respostas"
                    className="pr-20"
                    value={l.quantidade}
                    onChange={(e) => mudar(i, "quantidade", e.target.value)}
                  />
                  <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
                    respostas
                  </span>
                </div>
                <div className="relative flex-1">
                  <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">
                    R$
                  </span>
                  <Input
                    inputMode="decimal"
                    aria-label="Preço em reais"
                    className="pl-9"
                    value={l.preco}
                    onChange={(e) => mudar(i, "preco", e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Tirar pacote"
                  onClick={() =>
                    setLinhas((atual) => atual.filter((_, j) => j !== i))
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            <div className="flex items-center gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                disabled={linhas.length >= 6}
                onClick={() =>
                  setLinhas((atual) => [...atual, { quantidade: "", preco: "" }])
                }
              >
                <Plus className="size-4" /> Pacote
              </Button>
              <Button type="submit" disabled={!mudou || salvando}>
                {salvando ? "Salvando…" : "Salvar"}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
