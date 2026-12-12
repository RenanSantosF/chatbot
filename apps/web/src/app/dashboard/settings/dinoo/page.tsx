"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PageSkeleton } from "@/components/page-skeleton";
import { apiFetch } from "@/lib/api-client";
import { ApiError } from "@/lib/api-error";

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

  useEffect(() => {
    apiFetch<Estado>("/integrations/dinoo")
      .then((e) => {
        setEstado(e);
        setBaseUrl(e.baseUrl ?? "");
      })
      .catch(() => toast.error("Não deu pra carregar a integração."));
  }, []);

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
      toast.success(`Conectado à loja ${e.loja ?? ""}.`);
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
          <CardDescription>
            Cardápio, taxa de entrega, pedidos e avisos do pedido direto na conversa.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {estado.conectado && (
            <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
              <div>
                <p className="font-medium">Loja: {estado.loja}</p>
                <p className="text-muted-foreground">
                  {estado.avisos ? "Avisos de pedido ligados." : "Avisos de pedido desligados (falta API_PUBLIC_URL no servidor)."}
                </p>
                <p className="text-muted-foreground">
                  O WhatsApp conectado aqui vira o WhatsApp da loja no Dinoo: o pedido do site chega nele e os
                  avisos (recebido, saiu, chegando) saem dele, com o link para acompanhar.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={estado.enabled} onCheckedChange={(v) => void alternar(v)} />
                <span>{estado.enabled ? "Ligada" : "Pausada"}</span>
              </div>
            </div>
          )}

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
                  No Dinoo: Mais → WhatsApp com IA → Copiar código. Ou, mais fácil ainda, toque em
                  &quot;Ativar o Bellis&quot; lá e pronto.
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
                {salvando ? "Conectando…" : estado.conectado ? "Trocar chave" : "Conectar"}
              </Button>
              {estado.conectado && (
                <Button type="button" variant="ghost" onClick={() => void desconectar()}>
                  Desconectar
                </Button>
              )}
            </div>
          </form>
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
          <p className="mt-3">As ferramentas aparecem em Configurações → IA → Ferramentas, onde dá para desligar cada uma.</p>
        </CardContent>
      </Card>
    </div>
  );
}
