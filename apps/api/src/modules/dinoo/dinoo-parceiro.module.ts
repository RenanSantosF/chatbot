import { Module } from '@nestjs/common';
import { TenantsService } from '../tenants/tenants.service';
import { DinooModule } from './dinoo.module';
import { DinooParceiroController } from './dinoo-parceiro.controller';
import { DinooParceiroService } from './dinoo-parceiro.service';

/**
 * Ativação pelo Dinoo. Módulo à parte porque cria conta (precisa do
 * TenantsService) e o TenantsModule já depende, por tabela, do DinooModule.
 */
@Module({
  imports: [DinooModule],
  controllers: [DinooParceiroController],
  providers: [DinooParceiroService, TenantsService],
})
export class DinooParceiroModule {}
