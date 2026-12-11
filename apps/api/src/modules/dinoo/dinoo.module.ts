import { Module } from '@nestjs/common';
import { DinooController } from './dinoo.controller';
import { DinooNumeroService } from './dinoo-numero.service';
import { DinooService } from './dinoo.service';

/** Cliente e configurações. A IA usa o DinooService nas ferramentas. */
@Module({
  controllers: [DinooController],
  providers: [DinooService, DinooNumeroService],
  exports: [DinooService, DinooNumeroService],
})
export class DinooModule {}
