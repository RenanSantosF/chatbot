import { createHmac, timingSafeEqual } from 'node:crypto';

/** Janela aceita entre o carimbo de hora do Dinoo e o relógio daqui. */
export const JANELA_DO_CARIMBO_MS = 5 * 60 * 1000;

/**
 * Confere uma chamada de parceiro vinda do Dinoo.
 *
 * Assinatura = hex(HMAC-SHA256(segredo, `${carimbo}.${corpo}`)), com o
 * carimbo em milissegundos no X-Dinoo-Timestamp. O carimbo dentro da
 * assinatura impede que alguém guarde uma chamada válida e a repita depois.
 */
export function chamadaDoDinooValida(
  corpo: Buffer | string,
  segredo: string | undefined,
  carimbo: string | undefined,
  assinatura: string | undefined,
  agora = Date.now(),
): boolean {
  // Sem segredo configurado, ninguém entra: falha fechada.
  if (!segredo || !carimbo || !assinatura) return false;
  const quando = Number(carimbo);
  if (
    !Number.isFinite(quando) ||
    Math.abs(agora - quando) > JANELA_DO_CARIMBO_MS
  )
    return false;
  const esperada = Buffer.from(
    createHmac('sha256', segredo)
      .update(`${carimbo}.`)
      .update(corpo)
      .digest('hex'),
  );
  const recebida = Buffer.from(assinatura);
  return (
    esperada.length === recebida.length && timingSafeEqual(esperada, recebida)
  );
}

/**
 * "Código de conexão" do Dinoo: endereço e chave num campo só, para colar
 * de uma vez. Formato `dnc_` + base64url de `{"u":endereço,"k":chave}`.
 * Devolve null quando o texto não é um código (aí é uma chave comum).
 */
export function lerCodigoDeConexao(
  texto: string,
): { baseUrl: string; apiKey: string } | null {
  const limpo = texto.trim();
  if (!limpo.startsWith('dnc_')) return null;
  try {
    const dados = JSON.parse(
      Buffer.from(limpo.slice(4), 'base64url').toString('utf8'),
    ) as { u?: unknown; k?: unknown };
    if (typeof dados.u !== 'string' || typeof dados.k !== 'string') return null;
    return { baseUrl: dados.u, apiKey: dados.k };
  } catch {
    return null;
  }
}
