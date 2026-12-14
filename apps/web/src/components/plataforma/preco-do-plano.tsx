"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/lib/api-error";

export const emReais = (centavos: number) =>
  (centavos / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });

/** "89", "89,9", "1.089,90" → centavos; null se não for um valor. */
export function paraCentavos(texto: string): number | null {
  const limpo = texto.replace(/[^\d,]/g, "").replace(",", ".");
  const n = Number(limpo);
  return limpo && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

/**
 * O preço do plano, editado aqui — como no Dinoo. A Stripe recebe o preço
 * novo sozinha na próxima assinatura; quem já assina segue no antigo.
 */
export function PrecoDoPlano() {
  const [salvo, setSalvo] = useState<number | null>(null);
  const [texto, setTexto] = useState("");
  const [salvando, setSalvando] = useState(false);
  // Nunca salvo aqui: o botão fica ativo pra gravar o valor de uma vez.
  const [jaSalvo, setJaSalvo] = useState(true);

  useEffect(() => {
    apiFetch<{ centavos: number; salvo?: boolean }>("/plataforma/preco")
      .then((r) => {
        setSalvo(r.centavos);
        setJaSalvo(r.salvo !== false);
        setTexto(emReais(r.centavos));
      })
      .catch(() => toast.error("Não deu para carregar o preço do plano."));
  }, []);

  const centavos = paraCentavos(texto);
  const mudou = centavos != null && (centavos !== salvo || !jaSalvo);

  async function salvar() {
    if (centavos == null) return;
    setSalvando(true);
    try {
      await apiFetch("/plataforma/preco", {
        method: "POST",
        body: JSON.stringify({ centavos }),
      });
      setSalvo(centavos);
      setJaSalvo(true);
      setTexto(emReais(centavos));
      toast.success(`Preço salvo: R$ ${emReais(centavos)} por mês.`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Não deu para salvar o preço.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Preço do plano (por mês)</CardTitle>
        <p className="text-sm text-muted-foreground">
          A Stripe recebe o preço novo sozinha na próxima assinatura; quem já
          assina continua pagando o valor antigo. O site e o cadastro mostram
          este valor.
        </p>
      </CardHeader>
      <CardContent>
        {salvo == null ? (
          <Skeleton className="h-10 w-full max-w-sm" />
        ) : (
          <form
            className="flex max-w-sm items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void salvar();
            }}
          >
            <div className="relative flex-1">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">
                R$
              </span>
              <Input
                inputMode="decimal"
                aria-label="Preço mensal em reais"
                className="pl-9"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={!mudou || salvando}>
              {salvando ? "Salvando…" : "Salvar"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
