import { MessageChannelName } from '../../../libs/enums/messaging.enum';
import { MessageChannel, OutboundMessage, SendResult } from './message-channel';
import { SolapiClient } from './solapi.client';

export interface AlimtalkConfig {
	/** The KakaoTalk channel (플러스친구) id registered with Solapi. */
	pfId: string;
	/** Template key (e.g. BOOKING_CONFIRMED_GUEST) -> approved template id. */
	templates: Record<string, string>;
}

/**
 * 알림톡 through Solapi. Solapi's own SMS fallback is turned off (disableSms): the messaging
 * service falls back to SmsChannel itself, so the fallback works the same with any provider
 * and the delivery log shows which channel really delivered.
 */
export class AlimtalkChannel implements MessageChannel {
	public readonly name = MessageChannelName.ALIMTALK;

	constructor(
		private readonly client: SolapiClient,
		private readonly config: AlimtalkConfig,
	) {}

	public send(message: OutboundMessage): Promise<SendResult> {
		const templateId = this.config.templates[message.templateKey];
		if (!templateId)
			return Promise.resolve({
				ok: false,
				retryable: false,
				error: `no 알림톡 template for ${message.templateKey}`,
			});

		const variables: Record<string, string> = {};
		for (const [key, value] of Object.entries(message.variables))
			variables[`#{${key}}`] = value;

		return this.client.send({
			to: message.to,
			from: this.client.sender,
			text: message.text,
			kakaoOptions: { pfId: this.config.pfId, templateId, variables, disableSms: true },
		});
	}
}
