import { Logger } from '@nestjs/common';
import { MessageChannelName } from '../../../libs/enums/messaging.enum';
import { maskPhone } from '../phone';
import { MessageChannel, OutboundMessage, SendResult } from './message-channel';

/**
 * Sends nothing. Used in development and tests (MESSAGING_PROVIDER=fake, the default),
 * so a local run can never text a real person. It keeps what it "sent" for tests to check.
 */
export class FakeChannel implements MessageChannel {
	public readonly sent: OutboundMessage[] = [];
	private readonly logger = new Logger(FakeChannel.name);

	constructor(public readonly name: MessageChannelName) {}

	public send(message: OutboundMessage): Promise<SendResult> {
		this.sent.push(message);
		this.logger.log(
			`${this.name} (not sent) to ${maskPhone(message.to)}: ${message.text}`,
		);
		return Promise.resolve({ ok: true, providerMessageId: `fake-${this.sent.length}` });
	}
}
