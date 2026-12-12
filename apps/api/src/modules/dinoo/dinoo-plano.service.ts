import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { PrismaService } from '../../common/prisma/prisma.service';

/** A cada 6 horas. O vencimento é por dia; mais que isso é chamada à toa. */
const INTERVALO_MS = 6 * 60 * 60 * 1000;

/** O que o Dinoo responde em GET /bot/plano. */
export interface PlanoNoDinoo {
  incluido: boolean;
  plano: string | null;
  /** ISO. Até quando o plano do Dinoo está pago (ou em teste). */
  ate: string | null;
  respostas: number | null;
}

/**
 * Bellis incluído no plano do Dinoo.
 *
 * Quem assina um plano "+ Bellis" no Dinoo não assina nada aqui: a conta
 * fica liberada até o fim do período pago lá (`dinooIncluidoAte`, que o
 * `decidirAcesso` respeita). O Dinoo é a fonte da verdade; este serviço
 * só copia a data. Copia ao conectar, de 6 em 6 horas para todas as
 * empresas ligadas, e quando a própria empresa abre a tela de assinatura.
 *
 * Se o Dinoo não responder, a data guardada continua valendo: a loja não
 * pode ficar sem atendente porque o outro sistema piscou. Ela só vence
 * sozinha, no dia em que venceria de qualquer jeito.
 */
@Injectable()
export class DinooPlanoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DinooPlanoService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.varrer(), INTERVALO_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async varrer() {
    const ligadas = await this.prisma.client.dinooIntegration.findMany({
      select: { tenantId: true },
    });
    for (const { tenantId } of ligadas) {
      await this.sincronizar(tenantId).catch((e: Error) =>
        this.logger.warn(`plano do Dinoo (${tenantId}): ${e.message}`),
      );
    }
  }

  /** Lê o plano no Dinoo e grava na conta. Devolve o que gravou. */
  async sincronizar(tenantId: string): Promise<PlanoNoDinoo | null> {
    const i = await this.prisma.client.dinooIntegration.findUnique({
      where: { tenantId },
    });
    if (!i) {
      await this.gravar(tenantId, null);
      return null;
    }
    const res = await fetch(`${i.baseUrl}/bot/plano`, {
      headers: {
        Authorization: `Bearer ${this.crypto.decrypt(i.apiKeyEncrypted)}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    // Chave revogada no Dinoo: o vínculo acabou, a inclusão também.
    if (res.status === 401 || res.status === 403) {
      await this.gravar(tenantId, null);
      return null;
    }
    if (!res.ok) throw new Error(`Dinoo respondeu ${res.status}`);
    const plano = (await res.json()) as PlanoNoDinoo;
    await this.gravar(tenantId, plano);
    return plano;
  }

  private async gravar(tenantId: string, p: PlanoNoDinoo | null) {
    const ate = p?.incluido && p.ate ? new Date(p.ate) : null;
    const dados = {
      dinooIncluidoAte: ate && !Number.isNaN(ate.getTime()) ? ate : null,
      dinooPlano: p?.incluido ? p.plano : null,
    };
    await this.prisma.client.billingAccount.upsert({
      where: { tenantId },
      create: { tenantId, ...dados },
      update: dados,
    });
  }
}
