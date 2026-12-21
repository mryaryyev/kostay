import { UseGuards } from '@nestjs/common';
import { Args, Query, Resolver } from '@nestjs/graphql';
import { MessageDeliveriesDto } from '../../libs/dto/messaging/message-delivery';
import { MessageDeliveriesInquiry } from '../../libs/dto/messaging/message-delivery.input';
import { MemberType } from '../../libs/enums/member.enum';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { MessagingService } from './messaging.service';

@Resolver()
export class MessageDeliveryResolver {
	constructor(private readonly messagingService: MessagingService) {}

	/** ADMIN **/

	@Roles(MemberType.ADMIN)
	@UseGuards(RolesGuard)
	@Query(() => MessageDeliveriesDto)
	public async getMessageDeliveriesByAdmin(
		@Args('input') input: MessageDeliveriesInquiry,
	): Promise<MessageDeliveriesDto> {
		console.log('Query: getMessageDeliveriesByAdmin');
		return await this.messagingService.getDeliveriesByAdmin(input);
	}
}
