import { HttpModule, HttpService } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MessageDelivery } from '../../database/postgres/entities/message-delivery.entity';
import { MessageChannelName } from '../../libs/enums/messaging.enum';
import MemberSchema from '../../schemas/Member.model';
import { AlimtalkChannel } from './channels/alimtalk.channel';
import { FakeChannel } from './channels/fake.channel';
import {
	ALIMTALK_CHANNEL,
	MessageChannel,
	SMS_CHANNEL,
} from './channels/message-channel';
import { SmsChannel } from './channels/sms.channel';
import { SolapiClient } from './channels/solapi.client';
import { MessagingConfig, messagingConfig } from './messaging.config';
import { MessagingService } from './messaging.service';

const MESSAGING_CONFIG = Symbol('MESSAGING_CONFIG');

/**
 * Text messages (SMS / 알림톡). Which channel is real is decided here once, from the
 * environment: the service and the booking code never know which provider is behind them.
 */
@Module({
	imports: [
		HttpModule,
		ConfigModule,
		TypeOrmModule.forFeature([MessageDelivery]),
		MongooseModule.forFeature([{ name: 'Member', schema: MemberSchema }]),
	],
	providers: [
		{
			provide: MESSAGING_CONFIG,
			inject: [ConfigService],
			useFactory: (config: ConfigService) =>
				messagingConfig((key) => config.get<string>(key)),
		},
		{
			// null with the fake provider (the default): nothing is ever sent
			provide: SolapiClient,
			inject: [MESSAGING_CONFIG, HttpService],
			useFactory: ({ solapi }: MessagingConfig, http: HttpService) =>
				solapi ? new SolapiClient(solapi, http) : null,
		},
		{
			provide: SMS_CHANNEL,
			inject: [SolapiClient],
			useFactory: (client: SolapiClient | null): MessageChannel =>
				client ? new SmsChannel(client) : new FakeChannel(MessageChannelName.SMS),
		},
		{
			// null while ALIMTALK_ENABLED is not "true": messages go straight to SMS
			provide: ALIMTALK_CHANNEL,
			inject: [MESSAGING_CONFIG, SolapiClient],
			useFactory: (
				{ alimtalk }: MessagingConfig,
				client: SolapiClient | null,
			): MessageChannel | null => {
				if (!alimtalk) return null;
				return client
					? new AlimtalkChannel(client, alimtalk)
					: new FakeChannel(MessageChannelName.ALIMTALK);
			},
		},
		MessagingService,
	],
	exports: [MessagingService],
})
export class MessagingModule {}
