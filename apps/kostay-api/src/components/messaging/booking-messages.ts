import { MessageEvent, MessageRecipientRole } from '../../libs/enums/messaging.enum';

export interface BookingMessageData {
	stay: string;
	checkIn: string;
	checkOut: string;
}

/**
 * The texts, one per event and recipient. 알림톡 templates must be registered with exactly
 * this wording, with #{stay}, #{checkIn} and #{checkOut} as variables.
 */
const TEMPLATES: Record<string, string> = {
	BOOKING_CONFIRMED_GUEST:
		'[Kostay] 예약이 확정되었습니다.\n#{stay}\n#{checkIn} ~ #{checkOut}',
	BOOKING_CONFIRMED_HOST:
		'[Kostay] 새 예약이 들어왔습니다.\n#{stay}\n#{checkIn} ~ #{checkOut}',
	BOOKING_CANCELLED_GUEST:
		'[Kostay] 예약이 취소되었습니다.\n#{stay}\n#{checkIn} ~ #{checkOut}',
	BOOKING_CANCELLED_HOST:
		'[Kostay] 예약이 취소되었습니다.\n#{stay}\n#{checkIn} ~ #{checkOut}',
};

const MAX_STAY_LENGTH = 30;

export function templateKey(event: MessageEvent, role: MessageRecipientRole): string {
	return `${event}_${role}`;
}

export function renderBookingMessage(
	key: string,
	data: BookingMessageData,
): { text: string; variables: Record<string, string> } {
	const variables: Record<string, string> = {
		stay:
			data.stay.length > MAX_STAY_LENGTH
				? `${data.stay.slice(0, MAX_STAY_LENGTH - 1)}…`
				: data.stay,
		checkIn: data.checkIn,
		checkOut: data.checkOut,
	};
	const text = TEMPLATES[key].replace(
		/#\{(\w+)\}/g,
		(_m, name: string) => variables[name] ?? '',
	);
	return { text, variables };
}
