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
 * O Dinoo avisa aqui cada marco do pedido (aceito, saiu, chegando...). A
 * mensagem vai para a conversa do cliente no WhatsApp, como resposta da IA —
 * só se ele falou com a empresa nas últimas 24 h (regra da Meta, e o que
 * evita mandar mensagem a quem nunca puxou conversa).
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
    const integracao = await this.prisma.client.dinooIntegration.findUnique({ where: { tenantId } });
    if (!integracao?.webhookSecretEncrypted || !integracao.enabled) return { ok: true, ignorado: true };
    const segredo = this.crypto.decrypt(integracao.webhookSecretEncrypted);
    const bruto = req.rawBody ?? Buffer.from(JSON.stringify(corpo));
    if (!assinaturaValida(bruto, segredo, req.headers['x-dinoo-signature'] as string | undefined)) {
      throw new ForbiddenException('Assinatura inválida.');
    }
    const telefone = corpo.customer?.phone;
    const aviso = corpo.notice;
    if (corpo.event !== 'order.notice' || !telefone || !aviso?.body) return { ok: true, ignorado: true };

    req.user = {
      userId: 'dinoo-webhook',
      tenantId,
      role: 'OWNER',
      email: 'webhook@dinoo',
      name: 'Dinoo',
    };
    const codigo = corpo.order?.code ? ` (pedido #${corpo.order.code})` : '';
    const link = corpo.order?.trackingUrl ? `\nAcompanhe: ${corpo.order.trackingUrl}` : '';
    const texto = `*${aviso.title ?? 'Seu pedido'}*${codigo}\n${aviso.body}${link}`;
    const enviado = await this.conversations.avisarClientePorTelefone(telefone, texto);
    if (!enviado) this.logger.log(`Aviso ${corpo.key} sem conversa recente com ${telefone.slice(-4)}.`);
    return { ok: true, enviado };
  }
}
