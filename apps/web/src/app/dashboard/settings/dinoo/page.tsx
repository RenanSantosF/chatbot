"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PageSkeleton } from "@/components/page-skeleton";
import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/lib/api-error";

/** GET /integrations/dinoo/saude: o que falta para o robô vender. */
interface Saude {
  dinoo: {
    ok: boolean;
    erro?: "desligada" | "chave" | "fora";
    detalhe?: string;
    loja?: string;
    aberta?: boolean;
    produtos?: number;
  };
  whatsapp: { ok: boolean; estado: string };
  ia: {
    ok: boolean;
    motivo: "desligada" | "sem-chave" | "limite-mensal" | null;
  };
  ferramentas: { ok: boolean; desligadas: string[]; comAprovacao: string[] };
  avisos: { ok: boolean };
}

const MOTIVO_IA: Record<string, string> = {
  desligada: "A IA está desligada: ninguém responde o cliente sozinho.",
  "sem-chave": "Falta configurar a chave da IA.",
  "limite-mensal": "Acabaram as respostas da IA deste mês.",
};

interface Item {
  ok: boolean;
  titulo: string;
  texto: string;
  acao?: { rotulo: string; href?: string; onClick?: () => void };
}

function itensDaSaude(s: Saude, abrirCodigo: () => void): Item[] {
  const d = s.dinoo;
  return [
    {
      ok: d.ok && (d.produtos ?? 0) > 0,
      titulo: "Dinoo respondendo",
      texto: d.ok
        ? !d.produtos
          ? "Nenhum produto à venda no Dinoo: o robô não tem o que oferecer. Cadastre ou ative produtos no Catálogo do Dinoo."
          : `${d.aberta ? "Loja aberta agora" : "Loja fechada agora"} · ${d.produtos ?? 0} produto${d.produtos === 1 ? "" : "s"} à venda.`
        : d.erro === "chave"
          ? "O Dinoo recusou a chave: alguém gerou um código novo lá. Cole o código novo aqui."
          : d.erro === "desligada"
            ? "Integração pausada: a IA não vê o cardápio nem faz pedidos."
            : `O Dinoo não respondeu${d.detalhe ? ` (${d.detalhe})` : ""}.`,
      acao: d.erro === "chave" ? { rotulo: "Colar código novo", onClick: abrirCodigo } : undefined,
    },
    {
      ok: s.whatsapp.ok,
      titulo: "WhatsApp conectado",
      texto: s.whatsapp.ok
        ? "As mensagens dos clientes chegam aqui e os avisos do pedido saem deste número."
        : "Sem WhatsApp conectado, o cliente não fala com o robô e os avisos do pedido não saem.",
      acao: s.whatsapp.ok ? undefined : { rotulo: "Conectar", href: "/dashboard/settings/whatsapp" },
    },
    {
      ok: s.ia.ok,
      titulo: "IA respondendo",
      texto: s.ia.ok
        ? "A IA atende, manda o cardápio e fecha pedidos."
        : (MOTIVO_IA[s.ia.motivo ?? ""] ?? "A IA não está respondendo."),
      acao: s.ia.ok ? undefined : { rotulo: "Abrir a IA", href: "/dashboard/settings/ai" },
    },
    {
      ok: s.ferramentas.ok,
      titulo: "Ferramentas do Dinoo",
      texto: s.ferramentas.ok
        ? "Cardápio, taxa de entrega, pedido e consulta de pedido ligados."
        : [
            s.ferramentas.desligadas.length ? `Desligadas: ${s.ferramentas.desligadas.join(", ")}.` : "",
            s.ferramentas.comAprovacao.length
              ? `Pedem aprovação de alguém da equipe: ${s.ferramentas.comAprovacao.join(", ")}.`
              : "",
          ]
            .filter(Boolean)
            .join(" "),
      acao: s.ferramentas.ok ? undefined : { rotulo: "Ajustar", href: "/dashboard/settings/ai" },
    },
    {
      ok: s.avisos.ok,
      titulo: "Avisos do pedido",
      texto: s.avisos.ok
        ? "Recebido, aceito, saiu e chegando vão para o cliente na conversa, com o link de acompanhar."
        : "Desligados: falta o endereço público da API (API_PUBLIC_URL) no servidor do Bellis.",
    },
  ];
}

function ListaDeSaude({ itens }: { itens: Item[] }) {
  return (
    <ul className="flex flex-col divide-y rounded-md border">
      {itens.map((item) => (
        <li key={item.titulo} className="flex items-start gap-3 p-3 text-sm">
          {item.ok ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="ok" />
          ) : (
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-label="falta" />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-medium">{item.titulo}</p>
            <p className="text-muted-foreground">{item.texto}</p>
          </div>
          {item.acao &&
            (item.acao.href ? (
              <Link
                href={item.acao.href}
                className={buttonVariants({
                  size: "sm",
                  variant: "outline",
                  className: "shrink-0",
                })}
              >
                {item.acao.rotulo}
              </Link>
            ) : (
              <Button size="sm" variant="outline" className="shrink-0" onClick={item.acao.onClick}>
                {item.acao.rotulo}
              </Button>
            ))}
        </li>
      ))}
    </ul>
  );
}

interface Estado {
  conectado: boolean;
  enabled: boolean;
  baseUrl: string | null;
  loja: string | null;
  avisos: boolean;
}

/**
 * Integração com o Dinoo (cardápio e pedidos). Com ela ligada, a IA manda o
 * cardápio, calcula a entrega, fecha pedidos e avisa o andamento na conversa.
 */
export default function DinooPage() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  // O Dinoo entrega endereço e chave num código só (dnc_…). Os dois campos
  // separados ficam para quem gerou a chave do jeito antigo.
  const [separados, setSeparados] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [saude, setSaude] = useState<Saude | null>(null);
  const [testando, setTestando] = useState(false);
  // Conectado, o campo do código fica guardado: ele só serve para trocar a
  // chave, e na frente de tudo parecia que ainda faltava conectar.
  const [mostrarCodigo, setMostrarCodigo] = useState(false);

  const testar = useCallback(async () => {
    setTestando(true);
    try {
      setSaude(await apiFetch<Saude>("/integrations/dinoo/saude"));
    } catch {
      setSaude(null);
    } finally {
      setTestando(false);
    }
  }, []);

  useEffect(() => {
    apiFetch<Estado>("/integrations/dinoo")
      .then((e) => {
        setEstado(e);
        setBaseUrl(e.baseUrl ?? "");
        if (e.conectado) void testar();
      })
      .catch(() => toast.error("Não deu pra carregar a integração."));
  }, [testar]);

  async function conectar(event: React.FormEvent) {
    event.preventDefault();
    setSalvando(true);
    try {
      const e = await apiFetch<Estado>("/integrations/dinoo", {
        method: "PUT",
        body: JSON.stringify(separados ? { baseUrl, apiKey } : { apiKey }),
      });
      setEstado(e);
      setApiKey("");
      setMostrarCodigo(false);
      toast.success(`Conectado à loja ${e.loja ?? ""}.`);
      void testar();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Não deu pra conectar.");
    } finally {
      setSalvando(false);
    }
  }

  async function alternar(enabled: boolean) {
    const e = await apiFetch<Estado>("/integrations/dinoo", {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    });
    setEstado(e);
    void testar();
  }

  async function desconectar() {
    if (!window.confirm("Desconectar do Dinoo? A IA deixa de ver o cardápio e de fazer pedidos.")) return;
    setEstado(await apiFetch<Estado>("/integrations/dinoo", { method: "DELETE" }));
  }

  if (!estado) return <PageSkeleton />;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Integração Dinoo</CardTitle>
          <CardDescription>Cardápio, taxa de entrega, pedidos e avisos do pedido direto na conversa.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {estado.conectado && (
            <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
              <div>
                <p className="font-medium">Loja: {estado.loja}</p>
                <p className="text-muted-foreground">
                  O WhatsApp conectado aqui vira o WhatsApp da loja no Dinoo: o pedido do site chega nele e os avisos
                  saem dele.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={estado.enabled} onCheckedChange={(v) => void alternar(v)} />
                <span>{estado.enabled ? "Ligada" : "Pausada"}</span>
              </div>
            </div>
          )}

          {estado.conectado && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {saude
                    ? itensDaSaude(saude, () => setMostrarCodigo(true)).every((i) => i.ok)
                      ? "Tudo pronto: o robô já vende pelo WhatsApp."
                      : "Para o robô vender pelo WhatsApp, falta:"
                    : "Conferindo a integração…"}
                </p>
                <Button size="sm" variant="ghost" onClick={() => void testar()} disabled={testando}>
                  <RefreshCw className={testando ? "animate-spin" : ""} />
                  Testar de novo
                </Button>
              </div>
              {saude && <ListaDeSaude itens={itensDaSaude(saude, () => setMostrarCodigo(true))} />}
            </div>
          )}

          {estado.conectado && !mostrarCodigo ? (
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setMostrarCodigo(true)}>
                Trocar código
              </Button>
              <Button type="button" variant="ghost" onClick={() => void desconectar()}>
                Desconectar
              </Button>
            </div>
          ) : (
            <form onSubmit={conectar} className="flex flex-col gap-3">
              {separados ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="dinoo-url">Endereço da API do Dinoo</Label>
                    <Input
                      id="dinoo-url"
                      placeholder="https://api.seudominio.com.br"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      required
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="dinoo-key">Chave da integração</Label>
                    <Input
                      id="dinoo-key"
                      placeholder="dnk_..."
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      required
                    />
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="dinoo-codigo">Código de conexão</Label>
                  <Input
                    id="dinoo-codigo"
                    placeholder="dnc_..."
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    No Dinoo, abra &quot;WhatsApp com IA&quot; e toque em &quot;Ativar o Bellis&quot; (liga sozinho, sem
                    copiar nada) ou em &quot;Gerar código&quot; e cole aqui.
                  </p>
                </div>
              )}
              <button
                type="button"
                className="self-start text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                onClick={() => setSeparados((v) => !v)}
              >
                {separados ? "Usar o código de conexão" : "Tenho endereço e chave separados"}
              </button>
              <div className="flex gap-2">
                <Button type="submit" disabled={salvando}>
                  {salvando ? "Conectando…" : estado.conectado ? "Trocar código" : "Conectar"}
                </Button>
                {estado.conectado && (
                  <Button type="button" variant="ghost" onClick={() => setMostrarCodigo(false)}>
                    Cancelar
                  </Button>
                )}
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>O que a IA passa a fazer</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          <ul className="list-disc space-y-1 pl-5">
            <li>Mandar o cardápio e o link, só com o que está disponível agora.</li>
            <li>Calcular a taxa de entrega pelo bairro.</li>
            <li>Montar o pedido, confirmar o resumo com o cliente e registrar na loja.</li>
            <li>Responder &quot;cadê meu pedido?&quot; e avisar quando é aceito, sai e chega.</li>
          </ul>
          <p className="mt-3">
            As ferramentas aparecem em Configurações → IA → Ferramentas, onde dá para desligar cada uma.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
