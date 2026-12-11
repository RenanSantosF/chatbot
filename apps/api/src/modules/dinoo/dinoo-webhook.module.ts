import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module';
import { DinooWebhookController } from './dinoo-webhook.controller';

/** Separado do DinooModule: a IA importa aquele, e este depende das conversas. */
@Module({
  imports: [ConversationsModule],
  controllers: [DinooWebhookController],
})
export class DinooWebhookModule {}
