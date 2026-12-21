import { registerEnumType } from '@nestjs/graphql';

/** Events that send a text message. Only bookings: likes, follows and comments stay in-app. */
export enum MessageEvent {
	BOOKING_CONFIRMED = 'BOOKING_CONFIRMED',
	BOOKING_CANCELLED = 'BOOKING_CANCELLED',
}

export enum MessageRecipientRole {
	GUEST = 'GUEST',
	HOST = 'HOST',
}

export enum MessageChannelName {
	ALIMTALK = 'ALIMTALK',
	SMS = 'SMS',
}

/**
 * SENT: the provider accepted the message. DELIVERED: the provider reported that the phone
 * received it. FAILED: not sent, or the carrier reported that it never arrived.
 */
export enum MessageDeliveryStatus {
	PENDING = 'PENDING',
	SENT = 'SENT',
	DELIVERED = 'DELIVERED',
	FAILED = 'FAILED',
}

registerEnumType(MessageEvent, { name: 'MessageEvent' });
registerEnumType(MessageRecipientRole, { name: 'MessageRecipientRole' });
registerEnumType(MessageChannelName, { name: 'MessageChannelName' });
registerEnumType(MessageDeliveryStatus, { name: 'MessageDeliveryStatus' });
