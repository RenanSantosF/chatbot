import { Module } from '@nestjs/common';
import { DinooController } from './dinoo.controller';
import { DinooService } from './dinoo.service';

/** Cliente e configurações. A IA usa o DinooService nas ferramentas. */
@Module({
  controllers: [DinooController],
  providers: [DinooService],
  exports: [DinooService],
})
export class DinooModule {}
