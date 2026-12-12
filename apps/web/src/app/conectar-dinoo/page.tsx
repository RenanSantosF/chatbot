"use client";

import { Store } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Marca } from "@/components/marca";
import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/lib/api-error";

/**
 * Convite do "Ativar o Bellis" do Dinoo, para quem já tinha conta aqui.
 *
 * Fica fora do /dashboard de propósito: conta sem assinatura cai na tela de
 * bloqueio lá dentro, e é justamente quem assinou o plano do Dinoo com
 * Bellis que precisa aceitar para ser liberado.
 */
export default function ConectarDinooPage() {
  return (
    <Suspense>
      <Convite />
    </Suspense>
  );
}

type Estado =
  | { tipo: "carregando" }
  | { tipo: "pronto"; loja: string | null }
  | { tipo: "erro"; mensagem: string; outraConta: boolean };

function Convite() {
  const router = useRouter();
  const token = useSearchParams().get("convite");
  const [estado, setEstado] = useState<Estado>({ tipo: "carregando" });
  const [ligando, setLigando] = useState(false);

  useEffect(() => {
    if (!token) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEstado({ tipo: "erro", mensagem: "Link incompleto. Toque em \"Ativar o Bellis\" no Dinoo de novo.", outraConta: false });
      return;
    }
    apiFetch<{ loja: string | null }>(`/integrations/dinoo/convite?token=${encodeURIComponent(token)}`)
      .then((c) => setEstado({ tipo: "pronto", loja: c.loja }))
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) {
          const volta = `/conectar-dinoo?convite=${encodeURIComponent(token)}`;
          router.replace(`/login?proximo=${encodeURIComponent(volta)}`);
          return;
        }
        setEstado({
          tipo: "erro",
          mensagem: e instanceof ApiError ? e.message : "Não deu pra abrir o convite.",
          outraConta: e instanceof ApiError && e.status === 403,
        });
      });
  }, [token, router]);

  async function aceitar() {
    setLigando(true);
    try {
      await apiFetch("/integrations/dinoo/convite", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
      toast.success("Bellis ligado à sua loja do Dinoo.");
      router.push("/dashboard/settings/dinoo");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Não deu pra ligar agora.");
      setLigando(false);
    }
  }

  async function trocarDeConta() {
    await apiFetch("/auth/logout", { method: "POST" }).catch(() => undefined);
    const volta = `/conectar-dinoo?convite=${encodeURIComponent(token ?? "")}`;
    router.replace(`/login?proximo=${encodeURIComponent(volta)}`);
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-6 text-center">
      <Marca className="size-8" />
      {estado.tipo === "carregando" ? (
        <div className="flex w-full max-w-sm flex-col items-center gap-3">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-4 w-72" />
          <Skeleton className="h-10 w-40" />
        </div>
      ) : estado.tipo === "erro" ? (
        <div className="flex max-w-sm flex-col items-center gap-3">
          <h1 className="text-lg font-semibold">Não deu pra ligar</h1>
          <p className="text-sm text-muted-foreground text-pretty">{estado.mensagem}</p>
          <div className="flex gap-2">
            {estado.outraConta ? (
              <Button onClick={() => void trocarDeConta()}>Entrar com outra conta</Button>
            ) : null}
            <Button variant="ghost" render={<Link href="/dashboard" />}>
              Ir para o painel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex max-w-sm flex-col items-center gap-4">
          <div className="flex size-12 items-center justify-center rounded-md border bg-muted/40">
            <Store className="size-6" />
          </div>
          <div className="flex flex-col gap-1.5">
            <h1 className="text-xl font-semibold tracking-tight">
              Ligar o Bellis {estado.loja ? `à ${estado.loja}` : "à sua loja"}?
            </h1>
            <p className="text-sm text-muted-foreground text-pretty">
              A IA passa a mandar o cardápio, calcular a entrega, fechar pedidos e avisar o cliente a cada
              etapa — tudo direto no Dinoo.
            </p>
          </div>
          <Button size="lg" disabled={ligando} onClick={() => void aceitar()}>
            {ligando ? <Spinner className="size-4" /> : null}
            Ligar agora
          </Button>
        </div>
      )}
    </main>
  );
}
