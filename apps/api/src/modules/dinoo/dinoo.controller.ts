import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { BillingExempt } from '../../common/billing/billing-exempt.decorator';
import { TenantPrismaService } from '../../common/prisma/tenant-prisma.service';
import { DinooPlanoService } from './dinoo-plano.service';
import { RequiresPermission } from '../../common/auth/permission.decorator';
import { AtualizarDinooDto, ConectarDinooDto } from './dto/dinoo.dto';
import { AceitarConviteDto } from './dto/parceiro.dto';
import { DinooService } from './dinoo.service';

/** Configurações → Integração Dinoo. */
@Controller('integrations/dinoo')
export class DinooController {
  constructor(
    private readonly dinoo: DinooService,
    private readonly plano: DinooPlanoService,
    private readonly prisma: TenantPrismaService,
  ) {}

  /**
   * Relê no Dinoo se o Bellis está incluído no plano da loja.
   * Isento da cobrança: é justamente o que a conta bloqueada chama para
   * descobrir que já está paga do lado de lá.
   */
  @Post('plano')
  @BillingExempt()
  sincronizarPlano() {
    return this.plano.sincronizar(this.prisma.tenantId).catch(() => null);
  }

  @Get()
  get() {
    return this.dinoo.paraOPainel();
  }

  /** Pedidos do cliente da conversa, para o painel do atendimento. */
  @Get('pedidos')
  pedidosDaConversa(@Query('conversa') conversa: string) {
    return this.dinoo.pedidosDaConversa(conversa ?? '');
  }

  /** Convite vindo do "Ativar o Bellis" do Dinoo (conta que já existia). */
  @Get('convite')
  @BillingExempt()
  @RequiresPermission('ai.manage')
  verConvite(@Query('token') token: string) {
    return this.dinoo.convite(token ?? '');
  }

  @Post('convite')
  @BillingExempt()
  @RequiresPermission('ai.manage')
  aceitarConvite(@Body() dto: AceitarConviteDto) {
    return this.dinoo.aceitarConvite(dto.token);
  }

  @Put()
  @RequiresPermission('ai.manage')
  conectar(@Body() dto: ConectarDinooDto) {
    return this.dinoo.conectar(dto.baseUrl, dto.apiKey);
  }

  @Patch()
  @RequiresPermission('ai.manage')
  atualizar(@Body() dto: AtualizarDinooDto) {
    return this.dinoo.atualizar(dto.enabled ?? true);
  }

  @Delete()
  @RequiresPermission('ai.manage')
  desconectar() {
    return this.dinoo.desconectar();
  }
}
