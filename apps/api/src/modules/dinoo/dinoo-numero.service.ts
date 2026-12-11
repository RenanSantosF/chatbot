import { Injectable, Logger } from '@nestjs/common';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { PrismaService } from '../../common/prisma/prisma.service';

/**
 * Conta ao Dinoo qual número de WhatsApp está pareado aqui.
 *
 * Para o Dinoo, esse número passa a ser o WhatsApp da loja: o pedido feito
 * no site vai para ele, e é dele que saem os avisos do pedido. Sem isto
 * eram dois cadastros soltos, e o cliente mandava o pedido para um número
 * e recebia as respostas de outro.
 *
 * Fica fora do DinooService porque é chamado pelo webhook da Evolution,
 * que não tem empresa logada: a empresa vem da sessão que conectou.
 */
@Injectable()
export class DinooNumeroService {
  private readonly logger = new Logger(DinooNumeroService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
  ) {}

  /** Nunca lança: a conexão do WhatsApp não pode depender do Dinoo. */
  async informar(tenantId: string, numero: string | null): Promise<void> {
    try {
      const i = await this.prisma.client.dinooIntegration.findUnique({
        where: { tenantId },
      });
      if (!i?.enabled) return;
      const res = await fetch(`${i.baseUrl}/bot/whatsapp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.crypto.decrypt(i.apiKeyEncrypted)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ number: numero }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        this.logger.warn(`Dinoo respondeu ${res.status} ao número conectado.`);
      }
    } catch (e) {
      this.logger.warn(
        `Não deu para informar o número ao Dinoo: ${(e as Error).message}`,
      );
    }
  }
}

/**
 * O número de quem pareou, a partir do `wuid` que a Evolution manda ao
 * conectar ("5527999998888@s.whatsapp.net", às vezes com ":12" do aparelho).
 */
export function numeroDoWuid(wuid: unknown): string | null {
  if (typeof wuid !== 'string') return null;
  const digitos = wuid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return digitos.length >= 10 && digitos.length <= 15 ? digitos : null;
}
