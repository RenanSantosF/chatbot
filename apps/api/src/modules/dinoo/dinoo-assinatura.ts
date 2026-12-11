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
