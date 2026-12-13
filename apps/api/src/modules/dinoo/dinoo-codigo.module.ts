import { Module } from '@nestjs/common';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { DinooCodigoController } from './dinoo-codigo.controller';

/** Código de confirmação dos clientes do Dinoo, enviado pelo WhatsApp. */
@Module({
  imports: [WhatsappModule],
  controllers: [DinooCodigoController],
})
export class DinooCodigoModule {}
