import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/auth/public.decorator';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { ConversationsService } from '../conversations/conversations.service';
import { assinaturaValida } from './dinoo-assinatura';

interface AvisoDoPedido {
  event?: string;
  /** `ia.estado`: a chave do topo do painel do Dinoo. */
  ativa?: boolean;
  /** `ia.estado`: o que responder no primeiro contato com a IA desligada. */
  saudacao?: string;
  /** `mensagem.loja`: promoção ou "sentimos sua falta", já com o nome. */
  texto?: string;
  key?: string;
  order?: { code?: string; status?: string; trackingUrl?: string };
  customer?: { name?: string; phone?: string };
  notice?: { title?: string; body?: string };
}

/**
 * O Dinoo avisa aqui cada marco do pedido (recebido, aceito, saiu,
 * chegando...). A mensagem sai do WhatsApp da própria empresa, na conversa
 * do cliente — aberta agora se ele nunca tinha escrito, como quem pediu pelo
 * site. Ver `ConversationsService.avisarClientePorTelefone`.
 */
@Public()
@SkipThrottle()
@Controller('integrations/dinoo/webhook')
export class DinooWebhookController {
  private readonly logger = new Logger(DinooWebhookController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
    private readonly conversations: ConversationsService,
  ) {}

  @Post(':tenantId')
  @HttpCode(200)
  async receber(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Req() req: RawBodyRequest<AuthenticatedRequest>,
    @Body() corpo: AvisoDoPedido,
  ) {
    const integracao = await this.prisma.client.dinooIntegration.findUnique({
      where: { tenantId },
    });
    if (!integracao?.webhookSecretEncrypted || !integracao.enabled)
      return { ok: true, ignorado: true };
    const segredo = this.crypto.decrypt(integracao.webhookSecretEncrypted);
    const bruto = req.rawBody ?? Buffer.from(JSON.stringify(corpo));
    if (
      !assinaturaValida(
        bruto,
        segredo,
        req.headers['x-dinoo-signature'] as string | undefined,
      )
    ) {
      throw new ForbiddenException('Assinatura inválida.');
    }
    req.user = {
      userId: 'dinoo-webhook',
      tenantId,
      role: 'OWNER',
      email: 'webhook@dinoo',
      name: 'Dinoo',
    };

    if (corpo.event === 'ia.estado' && typeof corpo.ativa === 'boolean')
      return this.estadoDaIa(tenantId, corpo.ativa, corpo.saudacao);

    if (corpo.event === 'mensagem.loja') {
      const destino = corpo.customer?.phone;
      const texto = corpo.texto?.trim();
      if (!destino || !texto) return { ok: true, ignorado: true };
      const enviado = await this.conversations.avisarClientePorTelefone(
        destino,
        texto.slice(0, 1000),
        corpo.customer?.name,
      );
      return { ok: true, enviado };
    }

    const telefone = corpo.customer?.phone;
    const aviso = corpo.notice;
    if (corpo.event !== 'order.notice' || !telefone || !aviso?.body)
      return { ok: true, ignorado: true };

    const codigo = corpo.order?.code ? ` · #${corpo.order.code}` : '';
    const link = corpo.order?.trackingUrl
      ? `\n\n📍 Acompanhe aqui: ${corpo.order.trackingUrl}`
      : '';
    const texto = `*${aviso.title ?? 'Seu pedido'}*${codigo}\n${aviso.body}${link}`;
    const enviado = await this.conversations.avisarClientePorTelefone(
      telefone,
      texto,
      corpo.customer?.name,
    );
    if (!enviado) {
      this.logger.log(
        `Aviso ${corpo.key} não saiu: ${telefone.slice(-4)} sem WhatsApp.`,
      );
    }
    return { ok: true, enviado };
  }

  /**
   * A chave "IA" do painel do Dinoo.
   *
   * Desligada: a IA para de responder e a saudação automática (que só vale
   * com a IA desligada) passa a mandar o link do cardápio no primeiro
   * contato — o mesmo que o WhatsApp automático do Dinoo faria, sem um
   * segundo QR code. Ligada de novo: a saudação volta a ficar desligada,
   * mas só se ainda for a nossa (a empresa pode ter escrito a dela).
   */
  private async estadoDaIa(
    tenantId: string,
    ativa: boolean,
    saudacao?: string,
  ) {
    const db = this.prisma.client;
    await db.aiSettings.upsert({
      where: { tenantId },
      create: { tenantId, active: ativa },
      update: { active: ativa },
    });
    const texto = saudacao?.trim().slice(0, 1000);
    if (!ativa && texto && texto.length >= 5) {
      await db.inboxSettings.upsert({
        where: { tenantId },
        create: { tenantId, greetingEnabled: true, greetingMessage: texto },
        update: { greetingEnabled: true, greetingMessage: texto },
      });
    } else if (ativa && texto) {
      await db.inboxSettings.updateMany({
        where: { tenantId, greetingMessage: texto },
        data: { greetingEnabled: false },
      });
    }
    this.logger.log(`IA ${ativa ? 'ligada' : 'desligada'} pelo Dinoo.`);
    return { ok: true, ativa };
  }
}
