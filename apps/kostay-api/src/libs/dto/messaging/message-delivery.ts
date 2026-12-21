import { Field, Int, ObjectType } from '@nestjs/graphql';
import {
	MessageChannelName,
	MessageDeliveryStatus,
	MessageEvent,
} from '../../enums/messaging.enum';

/** One text message as the admin sees it: the masked number only, never the full one. */
@ObjectType('MessageDelivery')
export class MessageDeliveryDto {
	@Field(() => String)
	id: string;

	@Field(() => MessageEvent)
	event: MessageEvent;

	// the booking id
	@Field(() => String)
	refId: string;

	@Field(() => String)
	recipientId: string;

	// from MongoDB, for display; null when the member is gone
	@Field(() => String, { nullable: true })
	recipientNick?: string | null;

	@Field(() => String)
	templateKey: string;

	@Field(() => String)
	phoneMasked: string;

	@Field(() => MessageChannelName, { nullable: true })
	channel: MessageChannelName | null;

	@Field(() => MessageDeliveryStatus)
	status: MessageDeliveryStatus;

	@Field(() => Int)
	attempts: number;

	@Field(() => Boolean)
	retryable: boolean;

	// when the batch server tries again; null when it will not
	@Field(() => Date, { nullable: true })
	nextAttemptAt: Date | null;

	@Field(() => String, { nullable: true })
	lastError: string | null;

	@Field(() => Date, { nullable: true })
	sentAt: Date | null;

	@Field(() => Date, { nullable: true })
	deliveredAt: Date | null;

	@Field(() => Date)
	createdAt: Date;
}

@ObjectType('MessageDeliveryStatusCount')
export class MessageDeliveryStatusCount {
	@Field(() => MessageDeliveryStatus)
	status: MessageDeliveryStatus;

	@Field(() => Int)
	count: number;
}

@ObjectType('MessageDeliveries')
export class MessageDeliveriesDto {
	@Field(() => [MessageDeliveryDto])
	list: MessageDeliveryDto[];

	@Field(() => Int)
	total: number;

	// counts per status for the tabs (the selected status does not narrow them)
	@Field(() => [MessageDeliveryStatusCount])
	statusCounter: MessageDeliveryStatusCount[];
}
