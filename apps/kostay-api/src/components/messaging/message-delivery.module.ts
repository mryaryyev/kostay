import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MessageDeliveryController } from './message-delivery.controller';
import { MessageDeliveryResolver } from './message-delivery.resolver';
import { MessagingModule } from './messaging.module';

/**
 * The API side of text messages: the provider's delivery reports and the admin history.
 * Kept apart from MessagingModule, which the batch server also imports and must not expose routes.
 */
@Module({
	imports: [MessagingModule, AuthModule],
	controllers: [MessageDeliveryController],
	providers: [MessageDeliveryResolver],
})
export class MessageDeliveryModule {}
