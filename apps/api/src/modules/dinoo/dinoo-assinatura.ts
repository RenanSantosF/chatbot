import { createHmac, timingSafeEqual } from 'node:crypto';

/** Confere o X-Dinoo-Signature (hex de HMAC-SHA256 do corpo bruto). */
export function assinaturaValida(
  corpo: Buffer | string,
  segredo: string,
  assinatura?: string,
): boolean {
  if (!assinatura) return false;
  const esperada = Buffer.from(
    createHmac('sha256', segredo).update(corpo).digest('hex'),
  );
  const recebida = Buffer.from(assinatura);
  return (
    esperada.length === recebida.length && timingSafeEqual(esperada, recebida)
  );
}

/** Os últimos 8 dígitos: o WhatsApp às vezes come o 9 e o 55 vem ou não. */
export function finalDoTelefone(telefone: string): string {
  return (telefone ?? '').replace(/\D/g, '').slice(-8);
}

/** Endereço da API sem barra no fim e com protocolo. */
export function normalizarUrl(url: string): string {
  const limpa = url.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(limpa) ? limpa : `https://${limpa}`;
}

/**
 * Endereço público desta API, com o esquema e sem barra no fim. Só o
 * domínio mora em `API_PUBLIC_URL`; o `/api` do prefixo global é posto por
 * quem monta a rota (ver EvolutionService.urlDoWebhook, mesmo cuidado).
 */
export function urlPublicaDaApi(bruto: string | undefined): string | null {
  const limpo = bruto
    ?.trim()
    .replace(/\/+$/, '')
    .replace(/\/api$/i, '');
  if (!limpo) return null;
  return /^https?:\/\//i.test(limpo) ? limpo : `https://${limpo}`;
}
