import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { InjectRepository } from '@nestjs/typeorm';
import { Model, Types } from 'mongoose';
import { Brackets, FindOptionsWhere, Repository } from 'typeorm';
import { MessageDelivery } from '../../database/postgres/entities/message-delivery.entity';
import { shapeIntoMongoObjectId } from '../../libs/config';
import { Member } from '../../libs/dto/member/member';
import {
	MessageDeliveriesDto,
	MessageDeliveryStatusCount,
} from '../../libs/dto/messaging/message-delivery';
import { MessageDeliveriesInquiry } from '../../libs/dto/messaging/message-delivery.input';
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
import { DeliveryReport } from './channels/solapi-webhook';
import { maskPhone, normalizePhone } from './phone';

export interface BookingRef {
	id: string;
	checkIn: string;
	checkOut: string;
}

/**
 * Waits before each retry: a short glitch is covered after 1 minute, a longer outage by the later
 * tries (about 21 minutes in all). The first send plus one retry per entry: 4 attempts at most.
 */
export const RETRY_DELAYS_MS = [1, 5, 15].map((minutes) => minutes * 60 * 1000);
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
// a row still PENDING this long after its last update was left by a process that stopped mid-send
const STUCK_AFTER_MS = 10 * 60 * 1000;
const RETRY_BATCH = 50;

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
		const member = await this.findRecipient(recipient.memberId);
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
					variables: { ...data },
					// this first try counts; retries add one each
					attempts: 1,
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

	/**
	 * Called by the batch server every minute: tries again the messages that failed for a reason
	 * that can pass (provider down, timeout) once their wait is over, and the ones left PENDING by
	 * a stopped process.
	 * Returns how many it tried. Rows are handled one by one to keep the provider's rate low.
	 */
	public async retryFailed(now = new Date()): Promise<number> {
		const since = new Date(now.getTime() - RETRY_WINDOW_MS);
		const stuckBefore = new Date(now.getTime() - STUCK_AFTER_MS);

		// stuck on its last try: give up instead of leaving it PENDING forever
		await this.deliveryRepository
			.createQueryBuilder()
			.update(MessageDelivery)
			.set({
				status: MessageDeliveryStatus.FAILED,
				retryable: false,
				lastError: 'no result after the last attempt',
			})
			.where('status = :pending', { pending: MessageDeliveryStatus.PENDING })
			.andWhere('attempts >= :max', { max: MAX_ATTEMPTS })
			.andWhere('updated_at < :stuckBefore', { stuckBefore })
			.execute();

		const rows = await this.deliveryRepository
			.createQueryBuilder('d')
			.where('d.created_at >= :since', { since })
			.andWhere('d.attempts < :max', { max: MAX_ATTEMPTS })
			.andWhere(
				new Brackets((qb) =>
					qb
						.where(
							'd.status = :failed AND d.retryable = true AND d.next_attempt_at <= :now',
							{ failed: MessageDeliveryStatus.FAILED, now },
						)
						.orWhere('d.status = :pending AND d.updated_at < :stuckBefore', {
							pending: MessageDeliveryStatus.PENDING,
							stuckBefore,
						}),
				),
			)
			.orderBy('d.created_at', 'ASC')
			.take(RETRY_BATCH)
			.getMany();

		let tried = 0;
		for (const row of rows) {
			try {
				if (await this.retry(row)) tried += 1;
			} catch (err) {
				this.logger.warn(
					`retry ${row.id} failed: ${err instanceof Error ? err.message : err}`,
				);
			}
		}
		return tried;
	}

	/**
	 * Delivery reports from the provider: SENT becomes DELIVERED, or FAILED when the carrier could
	 * not deliver (not retried: the same number would fail again). Only SENT rows change, so a
	 * report that comes twice or late never overwrites a final state. Returns rows changed.
	 */
	public async applyDeliveryReports(reports: DeliveryReport[]): Promise<number> {
		let changed = 0;
		for (const report of reports) {
			const result = await this.deliveryRepository.update(
				{
					providerMessageId: report.providerMessageId,
					status: MessageDeliveryStatus.SENT,
				},
				report.delivered
					? {
							status: MessageDeliveryStatus.DELIVERED,
							deliveredAt: report.at ?? new Date(),
						}
					: {
							status: MessageDeliveryStatus.FAILED,
							retryable: false,
							lastError: (report.error ?? 'not delivered').slice(0, 500),
						},
			);
			changed += result.affected ?? 0;
		}
		return changed;
	}

	/** Admin history, newest first, with the recipient's nick from MongoDB. */
	public async getDeliveriesByAdmin(
		input: MessageDeliveriesInquiry,
	): Promise<MessageDeliveriesDto> {
		const where: FindOptionsWhere<MessageDelivery> = {};
		if (input.event) where.event = input.event;

		const [[rows, total], statusCounter] = await Promise.all([
			this.deliveryRepository.findAndCount({
				where: { ...where, ...(input.status ? { status: input.status } : {}) },
				order: { createdAt: 'DESC' },
				skip: (input.page - 1) * input.limit,
				take: input.limit,
			}),
			this.deliveryRepository
				.createQueryBuilder('d')
				.select('d.status', 'status')
				.addSelect('COUNT(*)::int', 'count')
				.where(input.event ? 'd.event = :event' : '1=1', { event: input.event })
				.groupBy('d.status')
				.getRawMany<MessageDeliveryStatusCount>(),
		]);

		const ids = [...new Set(rows.map((row) => row.recipientId))];
		const members = ids.length
			? await this.memberModel
					.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } })
					.select('memberNick')
					.lean()
					.exec()
			: [];
		const nickOf = new Map(
			members.map((m) => [
				(m._id as unknown as Types.ObjectId).toHexString(),
				m.memberNick,
			]),
		);

		return {
			list: rows.map((row) => ({
				...row,
				recipientNick: nickOf.get(row.recipientId) ?? null,
			})),
			total,
			statusCounter,
		};
	}

	private async retry(delivery: MessageDelivery): Promise<boolean> {
		// claim the row: only one runner can move attempts from n to n + 1
		const claimed = await this.deliveryRepository.update(
			{ id: delivery.id, status: delivery.status, attempts: delivery.attempts },
			{ status: MessageDeliveryStatus.PENDING, attempts: delivery.attempts + 1 },
		);
		if (!claimed.affected) return false;
		delivery.status = MessageDeliveryStatus.PENDING;
		delivery.attempts += 1;

		// read again: the member may have turned consent off or changed the number since
		const member = await this.findRecipient(delivery.recipientId);
		if (!member?.memberSmsConsent) {
			await this.finish(delivery, { ok: false, retryable: false, error: 'no consent' });
			return true;
		}
		const phone = normalizePhone(member.memberPhone);
		if (!phone || !delivery.variables) {
			await this.finish(delivery, {
				ok: false,
				retryable: false,
				error: phone ? 'nothing to resend' : 'not a mobile number',
			});
			return true;
		}
		delivery.phoneMasked = maskPhone(member.memberPhone);

		await this.attempt(delivery, {
			to: phone,
			templateKey: delivery.templateKey,
			...renderBookingMessage(
				delivery.templateKey,
				delivery.variables as unknown as BookingMessageData,
			),
		});
		return true;
	}

	private findRecipient(memberId: string) {
		return this.memberModel
			.findOne({
				_id: shapeIntoMongoObjectId(memberId),
				memberStatus: MemberStatus.ACTIVE,
			})
			.select('memberPhone memberSmsConsent')
			.lean()
			.exec();
	}

	/** One try: 알림톡 if it is on, then SMS if 알림톡 is off or failed. */
	private async attempt(
		delivery: MessageDelivery,
		message: OutboundMessage,
	): Promise<void> {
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
			delivery.nextAttemptAt = null;
		} else {
			delivery.status = MessageDeliveryStatus.FAILED;
			delivery.retryable = !!result.retryable;
			delivery.lastError = (result.error ?? 'unknown error').slice(0, 500);
			// after attempt n the wait is RETRY_DELAYS_MS[n - 1]; none after the last one
			const wait = RETRY_DELAYS_MS[delivery.attempts - 1];
			delivery.nextAttemptAt =
				delivery.retryable && wait !== undefined ? new Date(Date.now() + wait) : null;
		}
		await this.deliveryRepository.save(delivery);
	}
}
