import { Field, InputType, Int } from '@nestjs/graphql';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { MessageDeliveryStatus, MessageEvent } from '../../enums/messaging.enum';

@InputType()
export class MessageDeliveriesInquiry {
	@IsInt()
	@Min(1)
	@Field(() => Int)
	page: number;

	@IsInt()
	@Min(1)
	@Max(100)
	@Field(() => Int)
	limit: number;

	@IsOptional()
	@IsEnum(MessageDeliveryStatus)
	@Field(() => MessageDeliveryStatus, { nullable: true })
	status?: MessageDeliveryStatus;

	@IsOptional()
	@IsEnum(MessageEvent)
	@Field(() => MessageEvent, { nullable: true })
	event?: MessageEvent;
}
