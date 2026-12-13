import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Logger,
  Post,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { IsString, Matches } from 'class-validator';
import { Public } from '../../common/auth/public.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { emailsDaPlataforma } from '../plataforma/plataforma.guard';
import { CanalService } from '../whatsapp/canal/canal.service';
import { chamadaDoDinooValida } from './dinoo-parceiro';
import { textoDoCodigo } from './codigo-do-dinoo';

export class CodigoDoDinooDto {
  @IsString()
  @Matches(/^\d{10,13}$/)
  telefone: string;

  @IsString()
  @Matches(/^\d{4,8}$/)
  codigo: string;
}

/**
 * O código de confirmação do cliente do Dinoo sai daqui, pelo WhatsApp da
 * conta do dono da plataforma (PLATFORM_ADMIN_EMAILS) — sem custo por
 * mensagem, ao contrário do SMS e do modelo pago da Meta.
 *
 * Só manda: não abre conversa no painel. O código não pode ficar à vista de
 * quem atende, e a IA não tem o que responder sobre ele.
 */
@Public()
@Controller('parceiro/dinoo/codigo')
export class DinooCodigoController {
  private readonly logger = new Logger(DinooCodigoController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly canal: CanalService,
  ) {}

  @Post()
  @HttpCode(200)
  @Throttle({ curto: { ttl: seconds(60), limit: 30 } })
  async enviar(
    @Req() req: RawBodyRequest<AuthenticatedRequest>,
    @Body() dto: CodigoDoDinooDto,
  ) {
    const segredo = process.env.DINOO_BELLIS_SECRET?.trim();
    if (!segredo) throw new ServiceUnavailableException('Desligado.');
    const bruto = req.rawBody ?? Buffer.from(JSON.stringify(dto));
    if (
      !chamadaDoDinooValida(
        bruto,
        segredo,
        req.headers['x-dinoo-timestamp'] as string | undefined,
        req.headers['x-dinoo-signature'] as string | undefined,
      )
    )
      throw new ForbiddenException('Assinatura inválida.');

    const remetente = await this.contaQueEnvia();
    if (!remetente)
      throw new ServiceUnavailableException(
        'Nenhuma conta da plataforma com WhatsApp conectado.',
      );

    req.user = {
      userId: remetente.userId,
      tenantId: remetente.tenantId,
      role: 'OWNER',
      email: remetente.email,
      name: 'Códigos do Dinoo',
    };
    const para = dto.telefone.length <= 11 ? `55${dto.telefone}` : dto.telefone;
    const id = await this.canal.enviarTexto(para, textoDoCodigo(dto.codigo));
    if (!id) {
      this.logger.warn(`Código para ...${para.slice(-4)} não saiu.`);
      throw new ServiceUnavailableException('O WhatsApp recusou o envio.');
    }
    return { ok: true };
  }

  /**
   * A conta do dono da plataforma com o WhatsApp conectado. Na ordem da
   * lista PLATFORM_ADMIN_EMAILS: a primeira que estiver pareada envia.
   */
  private async contaQueEnvia() {
    const emails = emailsDaPlataforma();
    if (emails.length === 0) return null;
    const usuarios = await this.prisma.client.user.findMany({
      where: {
        email: { in: emails, mode: 'insensitive' },
        tenant: { evolutionSettings: { estado: 'CONECTADO' } },
      },
      select: { id: true, email: true, tenantId: true },
    });
    usuarios.sort(
      (a, b) =>
        emails.indexOf(a.email.toLowerCase()) -
        emails.indexOf(b.email.toLowerCase()),
    );
    const u = usuarios[0];
    return u ? { userId: u.id, tenantId: u.tenantId, email: u.email } : null;
  }
}
