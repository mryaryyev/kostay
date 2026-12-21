jest.mock('uuid', () => ({ v4: () => 'id' })); // jest cannot load the ESM build

import { BadRequestException } from '@nestjs/common';
import moment from 'moment';
import { Types } from 'mongoose';
import { BookingStatus } from '../../libs/enums/booking.enum';
import { PaymentStatus } from '../../libs/enums/payment.enum';
import { MessageEvent, MessageRecipientRole } from '../../libs/enums/messaging.enum';
import { BookingService } from './booking.service';

const GUEST = new Types.ObjectId().toString();
const HOST = new Types.ObjectId().toString();
const PROPERTY = new Types.ObjectId().toString();

const day = (offset: number) => moment().add(offset, 'days').format('YYYY-MM-DD');

const input = (over: object = {}) => ({
	propertyId: PROPERTY,
	checkIn: day(10),
	checkOut: day(13),
	guestsCount: 2,
	paymentMethod: 'CARD',
	...over,
});

function setup(
	opts: { conflict?: boolean; saveError?: Error; property?: object | null } = {},
) {
	const property =
		opts.property === undefined
			? {
					_id: new Types.ObjectId(PROPERTY),
					memberId: new Types.ObjectId(HOST),
					propertyTitle: 'Hanok stay',
					pricePerNight: 100000,
					maxGuests: 4,
				}
			: opts.property;
	const propertyModel = {
		findOne: jest.fn(() => ({ lean: () => ({ exec: () => Promise.resolve(property) }) })),
	};

	const qb = {
		where: jest.fn().mockReturnThis(),
		andWhere: jest.fn().mockReturnThis(),
		getExists: jest.fn(() => Promise.resolve(!!opts.conflict)),
	};
	const bookingRepository = { createQueryBuilder: jest.fn(() => qb) };

	const saved: object[] = [];
	const manager = {
		create: jest.fn((_entity: unknown, data: object) => ({ ...data })),
		save: jest.fn((row: object) => {
			if (opts.saveError) return Promise.reject(opts.saveError);
			const withId = { id: `row-${saved.length + 1}`, ...row };
			saved.push(withId);
			return Promise.resolve(withId);
		}),
	};
	const dataSource = {
		transaction: jest.fn((work: (m: typeof manager) => unknown) => work(manager)),
	};
	const notificationService = { createNotification: jest.fn(() => Promise.resolve()) };
	const messagingService = { sendBookingMessages: jest.fn(() => Promise.resolve()) };

	const service = new BookingService(
		bookingRepository as never,
		propertyModel as never,
		{} as never,
		dataSource as never,
		notificationService as never,
		messagingService as never,
	);
	return { service, saved, dataSource, notificationService, messagingService };
}

const book = (service: BookingService, data: object, member = GUEST) =>
	service.bookAndPay(new Types.ObjectId(member) as never, data as never);

describe('BookingService.bookAndPay', () => {
	it('saves a confirmed booking and a succeeded payment priced on the server', async () => {
		const { service, saved, notificationService } = setup();

		const result = await book(service, input());

		expect(result.status).toBe(BookingStatus.CONFIRMED);
		expect(result.paymentStatus).toBe(PaymentStatus.SUCCEEDED);
		expect(result.totalPrice).toBe(300000); // 3 nights x 100,000
		expect(saved).toHaveLength(2);
		expect(saved[1]).toMatchObject({ bookingId: 'row-1', amount: 300000 });
		expect(notificationService.createNotification).toHaveBeenCalledTimes(1);
	});

	it('tries once more when PostgreSQL stops the insert as a deadlock', async () => {
		const { service, dataSource } = setup();
		const run = dataSource.transaction.getMockImplementation()!;
		dataSource.transaction.mockImplementationOnce(() =>
			Promise.reject(Object.assign(new Error('deadlock detected'), { code: '40P01' })),
		);
		dataSource.transaction.mockImplementationOnce(run);

		const result = await book(service, input());

		expect(dataSource.transaction).toHaveBeenCalledTimes(2);
		expect(result.status).toBe(BookingStatus.CONFIRMED);
	});

	it('texts guest and host after the booking is saved', async () => {
		const { service, messagingService } = setup();

		await book(service, input());

		expect(messagingService.sendBookingMessages).toHaveBeenCalledWith(
			MessageEvent.BOOKING_CONFIRMED,
			expect.objectContaining({ id: 'row-1' }),
			'Hanok stay',
			[
				{ memberId: GUEST, role: MessageRecipientRole.GUEST },
				{ memberId: HOST, role: MessageRecipientRole.HOST },
			],
		);
	});

	it('still returns the booking when sending the text fails', async () => {
		const { service, messagingService } = setup();
		messagingService.sendBookingMessages.mockImplementation(() =>
			Promise.reject(new Error('provider down')),
		);

		const result = await book(service, input());

		expect(result.status).toBe(BookingStatus.CONFIRMED);
	});

	it('rejects a check-in in the past', async () => {
		const { service, dataSource } = setup();
		await expect(book(service, input({ checkIn: day(-1) }))).rejects.toThrow(
			'Check-in cannot be in the past',
		);
		expect(dataSource.transaction).not.toHaveBeenCalled();
	});

	it('rejects a check-out that is not after check-in', async () => {
		const { service } = setup();
		await expect(book(service, input({ checkOut: day(10) }))).rejects.toThrow(
			'Check-out must be after check-in',
		);
	});

	it('rejects dates that are not YYYY-MM-DD', async () => {
		const { service } = setup();
		await expect(book(service, input({ checkIn: '2026/12/10' }))).rejects.toThrow(
			'Invalid date',
		);
	});

	it('rejects a stay that is missing or not active', async () => {
		const { service } = setup({ property: null });
		await expect(book(service, input())).rejects.toBeInstanceOf(BadRequestException);
	});

	it('does not let a host book their own stay', async () => {
		const { service, dataSource } = setup();
		await expect(book(service, input(), HOST)).rejects.toBeInstanceOf(
			BadRequestException,
		);
		expect(dataSource.transaction).not.toHaveBeenCalled();
	});

	it('rejects more guests than the stay allows', async () => {
		const { service } = setup();
		await expect(book(service, input({ guestsCount: 5 }))).rejects.toThrow(
			'Too many guests',
		);
	});

	it('rejects dates that overlap an active booking before writing anything', async () => {
		const { service, dataSource } = setup({ conflict: true });
		await expect(book(service, input())).rejects.toThrow('Dates are not available');
		expect(dataSource.transaction).not.toHaveBeenCalled();
	});

	it('turns the overlap constraint error (23P01) into "Dates are not available"', async () => {
		const overlap = Object.assign(new Error('conflicting key value'), { code: '23P01' });
		const { service, notificationService, messagingService } = setup({
			saveError: overlap,
		});
		await expect(book(service, input())).rejects.toThrow('Dates are not available');
		expect(notificationService.createNotification).not.toHaveBeenCalled();
		expect(messagingService.sendBookingMessages).not.toHaveBeenCalled();
	});

	it('passes other database errors through unchanged', async () => {
		const failure = new Error('connection lost');
		const { service } = setup({ saveError: failure });
		await expect(book(service, input())).rejects.toBe(failure);
	});
});
