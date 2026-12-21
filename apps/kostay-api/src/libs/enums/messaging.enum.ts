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

/** SENT means the provider accepted the message, not that the phone received it. */
export enum MessageDeliveryStatus {
	PENDING = 'PENDING',
	SENT = 'SENT',
	FAILED = 'FAILED',
}
