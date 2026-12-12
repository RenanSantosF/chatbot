import { Module } from '@nestjs/common';
import { DinooController } from './dinoo.controller';
import { DinooNumeroService } from './dinoo-numero.service';
import { DinooPlanoService } from './dinoo-plano.service';
import { DinooService } from './dinoo.service';

/** Cliente e configurações. A IA usa o DinooService nas ferramentas. */
@Module({
  controllers: [DinooController],
  providers: [DinooService, DinooNumeroService, DinooPlanoService],
  exports: [DinooService, DinooNumeroService, DinooPlanoService],
})
export class DinooModule {}
