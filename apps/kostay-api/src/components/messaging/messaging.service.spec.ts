jest.mock('uuid', () => ({ v4: () => 'id' })); // jest cannot load the ESM build

import { Types } from 'mongoose';
import {
	MessageChannelName,
	MessageDeliveryStatus,
	MessageEvent,
	MessageRecipientRole,
} from '../../libs/enums/messaging.enum';
import { FakeChannel } from './channels/fake.channel';
import { MessageChannel, OutboundMessage, SendResult } from './channels/message-channel';
import { MessagingService } from './messaging.service';

const GUEST = new Types.ObjectId().toString();
const HOST = new Types.ObjectId().toString();
const BOOKING = { id: 'booking-1', checkIn: '2027-01-10', checkOut: '2027-01-12' };
const both = [
	{ memberId: GUEST, role: MessageRecipientRole.GUEST },
	{ memberId: HOST, role: MessageRecipientRole.HOST },
];

type MemberRow = { memberPhone: string; memberSmsConsent?: boolean } | null;

/** A channel whose answer the test decides. */
class ScriptedChannel implements MessageChannel {
	public readonly sent: OutboundMessage[] = [];
	constructor(
		public readonly name: MessageChannelName,
		private readonly answer: () => Promise<SendResult>,
	) {}
	send(message: OutboundMessage) {
		this.sent.push(message);
		return this.answer();
	}
}

function setup(opts: {
	members?: Record<string, MemberRow>;
	sms?: MessageChannel;
	alimtalk?: MessageChannel | null;
	duplicate?: boolean;
}) {
	const members = opts.members ?? {
		[GUEST]: { memberPhone: '010-1234-5678', memberSmsConsent: true },
		[HOST]: { memberPhone: '01098765432', memberSmsConsent: true },
	};
	const memberModel = {
		findOne: jest.fn((filter: { _id: Types.ObjectId }) => ({
			select: () => ({
				lean: () => ({
					exec: () => Promise.resolve(members[filter._id.toString()] ?? null),
				}),
			}),
		})),
	};

	// rows as they were saved, last state wins
	const rows = new Map<string, Record<string, unknown>>();
	let next = 0;
	const deliveryRepository = {
		create: jest.fn((data: object) => ({ attempts: 0, retryable: true, ...data })),
		save: jest.fn((row: Record<string, unknown>) => {
			if (!row.id) {
				if (opts.duplicate)
					return Promise.reject(
						Object.assign(new Error('duplicate key'), { code: '23505' }),
					);
				row.id = `delivery-${++next}`;
			}
			rows.set(row.id as string, { ...row });
			return Promise.resolve(row);
		}),
	};

	const sms = opts.sms ?? new FakeChannel(MessageChannelName.SMS);
	const service = new MessagingService(
		deliveryRepository as never,
		memberModel as never,
		sms,
		opts.alimtalk ?? null,
	);
	const send = (recipients = both) =>
		service.sendBookingMessages(
			MessageEvent.BOOKING_CONFIRMED,
			BOOKING,
			'Hanok stay',
			recipients,
		);
	return { service, send, sms, rows: () => [...rows.values()], deliveryRepository };
}

describe('MessagingService', () => {
	it('sends an SMS to guest and host and logs each one as SENT', async () => {
		const sms = new FakeChannel(MessageChannelName.SMS);
		const { send, rows } = setup({ sms });

		await send();

		expect(sms.sent.map((m) => m.to)).toEqual(['01012345678', '01098765432']);
		expect(sms.sent[0].text).toContain('예약이 확정되었습니다');
		expect(sms.sent[1].text).toContain('새 예약이 들어왔습니다');
		expect(rows()).toHaveLength(2);
		for (const row of rows())
			expect(row).toMatchObject({
				status: MessageDeliveryStatus.SENT,
				channel: MessageChannelName.SMS,
				attempts: 1,
			});
	});

	it('stores only a masked phone number', async () => {
		const { send, rows } = setup({});
		await send();
		expect(rows()[0].phoneMasked).toBe('010-****-5678');
		expect(JSON.stringify(rows())).not.toContain('12345678');
	});

	it('sends nothing to a member without SMS consent', async () => {
		const sms = new FakeChannel(MessageChannelName.SMS);
		const { send, rows } = setup({
			sms,
			members: {
				[GUEST]: { memberPhone: '01012345678', memberSmsConsent: false },
				[HOST]: { memberPhone: '01098765432' }, // created before the consent field
			},
		});

		await send();

		expect(sms.sent).toHaveLength(0);
		expect(rows()).toHaveLength(0);
	});

	it('uses 알림톡 first when it is switched on', async () => {
		const alimtalk = new FakeChannel(MessageChannelName.ALIMTALK);
		const sms = new FakeChannel(MessageChannelName.SMS);
		const { send, rows } = setup({ alimtalk, sms });

		await send();

		expect(alimtalk.sent).toHaveLength(2);
		expect(alimtalk.sent[0].templateKey).toBe('BOOKING_CONFIRMED_GUEST');
		expect(alimtalk.sent[0].variables).toEqual({
			stay: 'Hanok stay',
			checkIn: '2027-01-10',
			checkOut: '2027-01-12',
		});
		expect(sms.sent).toHaveLength(0);
		expect(rows()[0].channel).toBe(MessageChannelName.ALIMTALK);
	});

	it('falls back to SMS when 알림톡 fails (대체발송)', async () => {
		const alimtalk = new ScriptedChannel(MessageChannelName.ALIMTALK, () =>
			Promise.resolve({ ok: false, retryable: false, error: 'not a KakaoTalk user' }),
		);
		const sms = new FakeChannel(MessageChannelName.SMS);
		const { send, rows } = setup({ alimtalk, sms });

		await send();

		expect(alimtalk.sent).toHaveLength(2);
		expect(sms.sent).toHaveLength(2);
		expect(rows()[0]).toMatchObject({
			status: MessageDeliveryStatus.SENT,
			channel: MessageChannelName.SMS,
		});
	});

	it('logs a failed send as FAILED and retryable, without throwing', async () => {
		const sms = new ScriptedChannel(MessageChannelName.SMS, () =>
			Promise.resolve({ ok: false, retryable: true, error: '503 Service Unavailable' }),
		);
		const { send, rows } = setup({ sms });

		await expect(send()).resolves.toBeUndefined();

		expect(rows()[0]).toMatchObject({
			status: MessageDeliveryStatus.FAILED,
			retryable: true,
			lastError: '503 Service Unavailable',
		});
	});

	it('treats a channel that throws like a failed send', async () => {
		const sms = new ScriptedChannel(MessageChannelName.SMS, () =>
			Promise.reject(new Error('socket hang up')),
		);
		const { send, rows } = setup({ sms });

		await expect(send()).resolves.toBeUndefined();

		expect(rows()[0]).toMatchObject({
			status: MessageDeliveryStatus.FAILED,
			retryable: true,
		});
	});

	it('marks a number that is not a mobile number as FAILED, not retryable', async () => {
		const sms = new FakeChannel(MessageChannelName.SMS);
		const { send, rows } = setup({
			sms,
			members: { [GUEST]: { memberPhone: '02-123-4567', memberSmsConsent: true } },
		});

		await send([both[0]]);

		expect(sms.sent).toHaveLength(0);
		expect(rows()[0]).toMatchObject({
			status: MessageDeliveryStatus.FAILED,
			retryable: false,
			lastError: 'not a mobile number',
		});
	});

	it('does not send again when the message is already logged (23505)', async () => {
		const sms = new FakeChannel(MessageChannelName.SMS);
		const { send } = setup({ sms, duplicate: true });

		await expect(send()).resolves.toBeUndefined();

		expect(sms.sent).toHaveLength(0);
	});

	it('keeps sending to the host when the guest lookup fails', async () => {
		const sms = new FakeChannel(MessageChannelName.SMS);
		const { service } = setup({ sms });
		const findOne = (service as unknown as { memberModel: { findOne: jest.Mock } })
			.memberModel.findOne;
		findOne.mockImplementationOnce(() => {
			throw new Error('MongoDB timeout');
		});

		await service.sendBookingMessages(
			MessageEvent.BOOKING_CONFIRMED,
			BOOKING,
			'Hanok stay',
			both,
		);

		expect(sms.sent.map((m) => m.to)).toEqual(['01098765432']);
	});
});
