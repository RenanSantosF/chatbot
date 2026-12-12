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
import { Public } from '../../common/auth/public.decorator';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { AtivarPeloDinooDto } from './dto/parceiro.dto';
import { chamadaDoDinooValida } from './dinoo-parceiro';
import { DinooParceiroService } from './dinoo-parceiro.service';
import { DinooService } from './dinoo.service';

/**
 * O servidor do Dinoo chama aqui quando a loja toca em "Ativar o Bellis".
 * Autenticado pelo segredo compartilhado DINOO_BELLIS_SECRET (o mesmo nas
 * duas APIs, posto no painel da hospedagem). Sem ele, a rota fica fechada.
 */
@Public()
@Controller('parceiro/dinoo')
export class DinooParceiroController {
  private readonly logger = new Logger(DinooParceiroController.name);

  constructor(
    private readonly parceiro: DinooParceiroService,
    private readonly dinoo: DinooService,
  ) {}

  @Post('ativar')
  @HttpCode(200)
  @Throttle({ curto: { ttl: seconds(60), limit: 10 } })
  async ativar(
    @Req() req: RawBodyRequest<AuthenticatedRequest>,
    @Body() dto: AtivarPeloDinooDto,
  ) {
    const segredo = process.env.DINOO_BELLIS_SECRET?.trim();
    if (!segredo)
      throw new ServiceUnavailableException(
        'Ativação pelo Dinoo desligada neste servidor.',
      );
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

    const existente = await this.parceiro.contaDoEmail(dto.email);
    if (existente) {
      const link = await this.parceiro.criarConvite(existente.tenantId, dto);
      return { conta: 'existente' as const, link };
    }

    const nova = await this.parceiro.criarConta(dto);
    // Mesmo truque do webhook: a integração é por empresa, e o
    // DinooService descobre a empresa pelo usuário da requisição.
    req.user = {
      userId: nova.userId,
      tenantId: nova.tenantId,
      role: 'OWNER',
      email: dto.email,
      name: dto.nomeDono,
    };
    try {
      await this.dinoo.conectar(dto.baseUrl, dto.apiKey);
    } catch (e) {
      await this.parceiro.desfazerConta(nova.tenantId);
      throw e;
    }
    this.logger.log(`Conta criada pelo Dinoo (${nova.tenantId}).`);
    return {
      conta: 'nova' as const,
      link: await this.parceiro.linkDeCriarSenha(nova.userId),
    };
  }
}
