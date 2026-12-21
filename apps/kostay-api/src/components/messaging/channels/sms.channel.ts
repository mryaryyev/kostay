import { MessageChannelName } from '../../../libs/enums/messaging.enum';
import { MessageChannel, OutboundMessage, SendResult } from './message-channel';
import { SolapiClient } from './solapi.client';

/** SMS through Solapi from the registered sender number. Solapi picks SMS or LMS by length. */
export class SmsChannel implements MessageChannel {
	public readonly name = MessageChannelName.SMS;

	constructor(private readonly client: SolapiClient) {}

	public send(message: OutboundMessage): Promise<SendResult> {
		return this.client.send({
			to: message.to,
			from: this.client.sender,
			text: message.text,
		});
	}
}
