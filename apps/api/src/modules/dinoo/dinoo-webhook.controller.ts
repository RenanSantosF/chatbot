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
    const telefone = corpo.customer?.phone;
    const aviso = corpo.notice;
    if (corpo.event !== 'order.notice' || !telefone || !aviso?.body)
      return { ok: true, ignorado: true };

    req.user = {
      userId: 'dinoo-webhook',
      tenantId,
      role: 'OWNER',
      email: 'webhook@dinoo',
      name: 'Dinoo',
    };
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
}
