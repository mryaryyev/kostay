jest.mock('uuid', () => ({ v4: () => 'id' })); // jest cannot load the ESM build

import { Types } from 'mongoose';
import { DataSource, Repository } from 'typeorm';
import {
	MAX_ATTEMPTS,
	MessagingService,
} from '../src/components/messaging/messaging.service';
import {
	MessageChannel,
	OutboundMessage,
	SendResult,
} from '../src/components/messaging/channels/message-channel';
import { MessageDelivery } from '../src/database/postgres/entities/message-delivery.entity';
import {
	MessageChannelName,
	MessageDeliveryStatus,
	MessageEvent,
	MessageRecipientRole,
} from '../src/libs/enums/messaging.enum';

/**
 * Retries and delivery reports against a real PostgreSQL (TEST_POSTGRES_URL): the row claim
 * that keeps two runners from sending the same message twice only means something with real
 * row locks, and the DELIVERED status comes from a migration.
 * The schema is dropped first: never point this at a database with data you want to keep.
 */
const url = process.env.TEST_POSTGRES_URL;
if (!url)
	throw new Error(
		'TEST_POSTGRES_URL is not set (npm run test:db needs a throwaway PostgreSQL)',
	);

const GUEST = new Types.ObjectId().toString();
const MINUTE = 60 * 1000;
const later = (ms: number) => new Date(Date.now() + ms);

/** An SMS channel that answers from a queue (then succeeds) and records what it sent. */
class ScriptedSms implements MessageChannel {
	readonly name = MessageChannelName.SMS;
	sent: OutboundMessage[] = [];
	answers: SendResult[] = [];
	send(message: OutboundMessage): Promise<SendResult> {
		this.sent.push(message);
		return Promise.resolve(
			this.answers.shift() ?? { ok: true, providerMessageId: `M${this.sent.length}` },
		);
	}
}

const DOWN: SendResult = { ok: false, retryable: true, error: '503 provider down' };

describe('message deliveries against PostgreSQL', () => {
	let dataSource: DataSource;
	let repository: Repository<MessageDelivery>;
	let sms: ScriptedSms;
	let member: { memberPhone: string; memberSmsConsent: boolean };
	let service: MessagingService;

	beforeAll(async () => {
		dataSource = new DataSource({
			type: 'postgres',
			url,
			entities: [MessageDelivery],
			migrations: [__dirname + '/../src/database/postgres/migrations/*.ts'],
			dropSchema: true,
			migrationsRun: true,
			synchronize: false,
		});
		await dataSource.initialize();
		repository = dataSource.getRepository(MessageDelivery);
	});

	afterAll(async () => {
		await dataSource?.destroy();
	});

	beforeEach(async () => {
		await dataSource.query('TRUNCATE message_deliveries');
		sms = new ScriptedSms();
		member = { memberPhone: '010-1234-5678', memberSmsConsent: true };
		const memberModel = {
			findOne: () => ({
				select: () => ({ lean: () => ({ exec: () => Promise.resolve(member) }) }),
			}),
			find: () => ({
				select: () => ({
					lean: () => ({
						exec: () =>
							Promise.resolve([{ _id: new Types.ObjectId(GUEST), memberNick: 'mina' }]),
					}),
				}),
			}),
		};
		service = new MessagingService(repository, memberModel as never, sms, null);
	});

	const sendToGuest = () =>
		service.sendBookingMessages(
			MessageEvent.BOOKING_CONFIRMED,
			{ id: 'booking-1', checkIn: '2027-01-10', checkOut: '2027-01-12' },
			'Hanok stay',
			[{ memberId: GUEST, role: MessageRecipientRole.GUEST }],
		);
	const row = () => repository.findOneByOrFail({ refId: 'booking-1' });

	it('sends a failed message again with the same text', async () => {
		sms.answers.push(DOWN);
		await sendToGuest();
		expect(await row()).toMatchObject({
			status: MessageDeliveryStatus.FAILED,
			attempts: 1,
		});

		// not before its one-minute wait is over
		expect(await service.retryFailed()).toBe(0);
		expect(await service.retryFailed(later(2 * MINUTE))).toBe(1);

		expect(sms.sent).toHaveLength(2);
		expect(sms.sent[1].text).toBe(sms.sent[0].text);
		expect(await row()).toMatchObject({
			status: MessageDeliveryStatus.SENT,
			attempts: 2,
			providerMessageId: 'M2',
			lastError: null,
			nextAttemptAt: null,
		});
	});

	it('waits 1, then 5, then 15 minutes between tries', async () => {
		sms.answers.push(DOWN, DOWN, DOWN);
		await sendToGuest();
		const waitInMinutes = async () => {
			const at = (await row()).nextAttemptAt as Date;
			return Math.round((at.getTime() - Date.now()) / MINUTE);
		};

		expect(await waitInMinutes()).toBe(1);
		await service.retryFailed(later(2 * MINUTE));
		expect(await waitInMinutes()).toBe(5);
		// two minutes is not enough any more
		expect(await service.retryFailed(later(2 * MINUTE))).toBe(0);
		await service.retryFailed(later(6 * MINUTE));
		expect(await waitInMinutes()).toBe(15);
	});

	it(`stops after ${MAX_ATTEMPTS} attempts`, async () => {
		sms.answers.push(DOWN, DOWN, DOWN, DOWN, DOWN);
		await sendToGuest();

		for (let run = 0; run <= MAX_ATTEMPTS; run++)
			await service.retryFailed(later(30 * MINUTE));

		expect(sms.sent).toHaveLength(MAX_ATTEMPTS);
		expect(await row()).toMatchObject({
			status: MessageDeliveryStatus.FAILED,
			attempts: MAX_ATTEMPTS,
			nextAttemptAt: null,
		});
	});

	it('does not try again when trying cannot help', async () => {
		sms.answers.push({ ok: false, retryable: false, error: '400 invalid number' });
		await sendToGuest();

		expect(await service.retryFailed(later(30 * MINUTE))).toBe(0);
		expect(sms.sent).toHaveLength(1);
	});

	it('leaves messages older than a day alone', async () => {
		sms.answers.push(DOWN);
		await sendToGuest();

		expect(await service.retryFailed(later(25 * 60 * MINUTE))).toBe(0);
		expect(sms.sent).toHaveLength(1);
	});

	it('sends once when two runners retry at the same time', async () => {
		sms.answers.push(DOWN);
		await sendToGuest();

		const tried = await Promise.all([
			service.retryFailed(later(2 * MINUTE)),
			service.retryFailed(later(2 * MINUTE)),
		]);

		expect(tried.sort()).toEqual([0, 1]);
		expect(sms.sent).toHaveLength(2);
		expect((await row()).attempts).toBe(2);
	});

	it('picks up a message left PENDING by a stopped process, but not a fresh one', async () => {
		await repository.save(
			repository.create({
				event: MessageEvent.BOOKING_CONFIRMED,
				refId: 'booking-1',
				recipientId: GUEST,
				templateKey: 'BOOKING_CONFIRMED_GUEST',
				phoneMasked: '010-****-5678',
				variables: { stay: 'Hanok stay', checkIn: '2027-01-10', checkOut: '2027-01-12' },
				attempts: 1,
			}),
		);

		expect(await service.retryFailed(later(MINUTE))).toBe(0);
		expect(await service.retryFailed(later(11 * MINUTE))).toBe(1);
		expect(await row()).toMatchObject({
			status: MessageDeliveryStatus.SENT,
			attempts: 2,
		});
	});

	it('gives up on a message stuck PENDING on its last attempt', async () => {
		await repository.save(
			repository.create({
				event: MessageEvent.BOOKING_CONFIRMED,
				refId: 'booking-1',
				recipientId: GUEST,
				templateKey: 'BOOKING_CONFIRMED_GUEST',
				phoneMasked: '010-****-5678',
				attempts: MAX_ATTEMPTS,
			}),
		);

		await service.retryFailed(later(11 * MINUTE));

		expect(sms.sent).toHaveLength(0);
		expect(await row()).toMatchObject({
			status: MessageDeliveryStatus.FAILED,
			retryable: false,
		});
	});

	it('does not resend after the member turns consent off', async () => {
		sms.answers.push(DOWN);
		await sendToGuest();
		member.memberSmsConsent = false;

		await service.retryFailed(later(2 * MINUTE));

		expect(sms.sent).toHaveLength(1);
		expect(await row()).toMatchObject({
			status: MessageDeliveryStatus.FAILED,
			retryable: false,
			lastError: 'no consent',
		});
	});

	describe('delivery reports', () => {
		const report = (delivered: boolean, providerMessageId = 'M1') => ({
			providerMessageId,
			delivered,
			at: delivered ? new Date('2027-01-10T02:18:44.000Z') : null,
			error: delivered ? null : '3059 변작된 발신번호',
		});

		it('marks a sent message DELIVERED with the time the phone received it', async () => {
			await sendToGuest();

			expect(await service.applyDeliveryReports([report(true)])).toBe(1);
			expect(await row()).toMatchObject({
				status: MessageDeliveryStatus.DELIVERED,
				deliveredAt: new Date('2027-01-10T02:18:44.000Z'),
			});
		});

		it('marks it FAILED, not retried, when the carrier could not deliver', async () => {
			await sendToGuest();

			await service.applyDeliveryReports([report(false)]);

			expect(await row()).toMatchObject({
				status: MessageDeliveryStatus.FAILED,
				retryable: false,
				lastError: '3059 변작된 발신번호',
			});
			expect(await service.retryFailed(later(30 * MINUTE))).toBe(0);
		});

		it('ignores a repeated or late report and unknown message ids', async () => {
			await sendToGuest();
			await service.applyDeliveryReports([report(true)]);

			expect(
				await service.applyDeliveryReports([report(false), report(true, 'unknown')]),
			).toBe(0);
			expect((await row()).status).toBe(MessageDeliveryStatus.DELIVERED);
		});
	});

	describe('admin history', () => {
		it('lists newest first with the nick, filters by status, counts every status', async () => {
			sms.answers.push(DOWN);
			await sendToGuest();
			await service.sendBookingMessages(
				MessageEvent.BOOKING_CANCELLED,
				{ id: 'booking-2', checkIn: '2027-02-01', checkOut: '2027-02-03' },
				'Hanok stay',
				[{ memberId: GUEST, role: MessageRecipientRole.GUEST }],
			);

			const all = await service.getDeliveriesByAdmin({ page: 1, limit: 10 });
			expect(all.total).toBe(2);
			expect(all.list.map((d) => d.refId)).toEqual(['booking-2', 'booking-1']);
			expect(all.list[0]).toMatchObject({
				recipientNick: 'mina',
				phoneMasked: '010-****-5678',
			});
			expect(all.statusCounter).toEqual(
				expect.arrayContaining([
					{ status: MessageDeliveryStatus.FAILED, count: 1 },
					{ status: MessageDeliveryStatus.SENT, count: 1 },
				]),
			);

			const failed = await service.getDeliveriesByAdmin({
				page: 1,
				limit: 10,
				status: MessageDeliveryStatus.FAILED,
			});
			expect(failed.list.map((d) => d.refId)).toEqual(['booking-1']);
			// tab counts stay the same whichever tab is open
			expect(failed.statusCounter).toHaveLength(2);
		});
	});
});
