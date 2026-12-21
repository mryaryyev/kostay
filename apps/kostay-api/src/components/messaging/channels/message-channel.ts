import { MessageChannelName } from '../../../libs/enums/messaging.enum';

export interface OutboundMessage {
	/** Normalized Korean mobile number, digits only (01012345678). */
	to: string;
	/** Plain text, used by SMS and as the 알림톡 body. */
	text: string;
	/** 알림톡 needs a template approved in advance; the key picks it. */
	templateKey: string;
	/** Values for the template's #{...} variables. */
	variables: Record<string, string>;
}

export interface SendResult {
	ok: boolean;
	providerMessageId?: string;
	error?: string;
	/** true for timeouts, network errors, 5xx and 429: trying later may work. */
	retryable?: boolean;
}

/**
 * A way to reach a member's phone. The messaging service only talks to this interface,
 * so a provider (Solapi today) can be swapped without touching the booking code.
 */
export interface MessageChannel {
	readonly name: MessageChannelName;
	send(message: OutboundMessage): Promise<SendResult>;
}

export const SMS_CHANNEL = Symbol('SMS_CHANNEL');
/** Provides MessageChannel | null: null while 알림톡 is switched off. */
export const ALIMTALK_CHANNEL = Symbol('ALIMTALK_CHANNEL');
