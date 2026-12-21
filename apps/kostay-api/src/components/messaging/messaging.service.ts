import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { InjectRepository } from '@nestjs/typeorm';
import { Model } from 'mongoose';
import { Repository } from 'typeorm';
import { MessageDelivery } from '../../database/postgres/entities/message-delivery.entity';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { Member } from '../../libs/dto/member/member';
import { MemberStatus } from '../../libs/enums/member.enum';
import {
	MessageDeliveryStatus,
	MessageEvent,
	MessageRecipientRole,
} from '../../libs/enums/messaging.enum';
import {
	BookingMessageData,
	renderBookingMessage,
	templateKey,
} from './booking-messages';
import {
	ALIMTALK_CHANNEL,
	MessageChannel,
	OutboundMessage,
	SMS_CHANNEL,
	SendResult,
} from './channels/message-channel';
import { maskPhone, normalizePhone } from './phone';

export interface BookingRef {
	id: string;
	checkIn: string;
	checkOut: string;
}

export interface MessageRecipient {
	memberId: string;
	role: MessageRecipientRole;
}

/**
 * Text messages for booking events, next to the in-app notifications (which stay as they are).
 * 알림톡 first when it is switched on, SMS when it is off or fails. Every message gets a row in
 * message_deliveries. Nothing here throws: a failed send must never fail or slow the booking.
 */
@Injectable()
export class MessagingService {
	private readonly logger = new Logger(MessagingService.name);

	constructor(
		@InjectRepository(MessageDelivery)
		private readonly deliveryRepository: Repository<MessageDelivery>,
		@InjectModel('Member') private readonly memberModel: Model<Member>,
		@Inject(SMS_CHANNEL) private readonly sms: MessageChannel,
		@Inject(ALIMTALK_CHANNEL) private readonly alimtalk: MessageChannel | null,
	) {}

	public async sendBookingMessages(
		event: MessageEvent,
		booking: BookingRef,
		stay: string,
		recipients: MessageRecipient[],
	): Promise<void> {
		const data: BookingMessageData = {
			stay,
			checkIn: booking.checkIn,
			checkOut: booking.checkOut,
		};
		await Promise.all(
			recipients.map((recipient) =>
				this.deliver(event, booking.id, recipient, data).catch((err) =>
					this.logger.warn(
						`sendBookingMessages failed: ${err instanceof Error ? err.message : err}`,
					),
				),
			),
		);
	}

	private async deliver(
		event: MessageEvent,
		refId: string,
		recipient: MessageRecipient,
		data: BookingMessageData,
	): Promise<void> {
		const member = await this.memberModel
			.findOne({
				_id: shapeIntoMongoObjectId(recipient.memberId),
				memberStatus: MemberStatus.ACTIVE,
			})
			.select('memberPhone memberSmsConsent')
			.lean()
			.exec();
		// no consent, no text: the member turns this on in the profile (off by default)
		if (!member?.memberSmsConsent) return;

		const key = templateKey(event, recipient.role);
		const phone = normalizePhone(member.memberPhone);

		let delivery: MessageDelivery;
		try {
			delivery = await this.deliveryRepository.save(
				this.deliveryRepository.create({
					event,
					refId,
					recipientId: recipient.memberId,
					templateKey: key,
					phoneMasked: maskPhone(member.memberPhone),
				}),
			);
		} catch (err) {
			// 23505 uq_message_delivery: this message was already handled
			if ((err as { code?: string })?.code === '23505') return;
			throw err;
		}

		if (!phone) {
			await this.finish(delivery, {
				ok: false,
				retryable: false,
				error: 'not a mobile number',
			});
			return;
		}

		const message: OutboundMessage = {
			to: phone,
			templateKey: key,
			...renderBookingMessage(key, data),
		};
		await this.attempt(delivery, message);
	}

	/** One try: 알림톡 if it is on, then SMS if 알림톡 is off or failed. */
	private async attempt(
		delivery: MessageDelivery,
		message: OutboundMessage,
	): Promise<void> {
		delivery.attempts += 1;

		if (this.alimtalk) {
			const result = await this.safeSend(this.alimtalk, message);
			if (result.ok) return this.finish(delivery, result, this.alimtalk);
			this.logger.warn(
				`알림톡 failed for ${delivery.phoneMasked}, falling back to SMS: ${result.error}`,
			);
		}

		const result = await this.safeSend(this.sms, message);
		await this.finish(delivery, result, this.sms);
	}

	private async safeSend(
		channel: MessageChannel,
		message: OutboundMessage,
	): Promise<SendResult> {
		try {
			return await channel.send(message);
		} catch (err) {
			return {
				ok: false,
				retryable: true,
				error: err instanceof Error ? err.message : String(err),
			};
		}
	}

	private async finish(
		delivery: MessageDelivery,
		result: SendResult,
		channel?: MessageChannel,
	): Promise<void> {
		delivery.channel = channel?.name ?? null;
		if (result.ok) {
			delivery.status = MessageDeliveryStatus.SENT;
			delivery.providerMessageId = result.providerMessageId ?? null;
			delivery.lastError = null;
			delivery.sentAt = new Date();
		} else {
			delivery.status = MessageDeliveryStatus.FAILED;
			delivery.retryable = !!result.retryable;
			delivery.lastError = (result.error ?? 'unknown error').slice(0, 500);
		}
		await this.deliveryRepository.save(delivery);
	}
}
