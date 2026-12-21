jest.mock('uuid', () => ({ v4: () => 'id' })); // jest cannot load the ESM build

import moment from 'moment';
import { Types } from 'mongoose';
import { DataSource } from 'typeorm';
import { BookingService } from '../src/components/booking/booking.service';
import { Booking } from '../src/database/postgres/entities/booking.entity';
import { Payment } from '../src/database/postgres/entities/payment.entity';

/**
 * Runs against a real PostgreSQL (TEST_POSTGRES_URL) with the real migrations, so the
 * excl_booking_overlap constraint is the one production uses. MongoDB is replaced by a stub.
 * The schema is dropped first: never point this at a database with data you want to keep.
 */
const url = process.env.TEST_POSTGRES_URL;
// fail instead of skipping, so a missing setting never shows up as a green run
if (!url)
	throw new Error(
		'TEST_POSTGRES_URL is not set (npm run test:db needs a throwaway PostgreSQL)',
	);

const HOST = new Types.ObjectId().toString();
const PROPERTY = new Types.ObjectId().toString();
const day = (offset: number) => moment().add(offset, 'days').format('YYYY-MM-DD');

describe('bookAndPay against PostgreSQL', () => {
	let dataSource: DataSource;
	let service: BookingService;

	beforeAll(async () => {
		dataSource = new DataSource({
			type: 'postgres',
			url,
			entities: [Booking, Payment],
			migrations: [__dirname + '/../src/database/postgres/migrations/*.ts'],
			dropSchema: true,
			migrationsRun: true,
			synchronize: false,
		});
		await dataSource.initialize();

		const property = {
			_id: new Types.ObjectId(PROPERTY),
			memberId: new Types.ObjectId(HOST),
			propertyTitle: 'Hanok stay',
			pricePerNight: 100000,
			maxGuests: 4,
		};
		const propertyModel = {
			findOne: () => ({ lean: () => ({ exec: () => Promise.resolve(property) }) }),
		};
		service = new BookingService(
			dataSource.getRepository(Booking),
			propertyModel as never,
			{} as never,
			dataSource,
			{ createNotification: () => Promise.resolve() } as never,
			{ sendBookingMessages: () => Promise.resolve() } as never,
		);
	});

	afterAll(async () => {
		await dataSource?.destroy();
	});

	beforeEach(async () => {
		await dataSource.query('TRUNCATE payments, bookings');
	});

	const book = (
		checkIn: string,
		checkOut: string,
		opts: { member?: string; idempotencyKey?: string } = {},
	) =>
		service.bookAndPay(new Types.ObjectId(opts.member) as never, {
			propertyId: PROPERTY,
			checkIn,
			checkOut,
			guestsCount: 2,
			paymentMethod: 'CARD',
			idempotencyKey: opts.idempotencyKey,
		});

	const count = async (table: 'bookings' | 'payments'): Promise<number> => {
		const rows: { count: number }[] = await dataSource.query(
			`SELECT count(*)::int AS count FROM ${table}`,
		);
		return rows[0].count;
	};

	it('keeps exactly one of 20 simultaneous bookings for the same dates', async () => {
		const results = await Promise.allSettled(
			Array.from({ length: 20 }, () => book(day(30), day(32))),
		);

		const ok = results.filter((r) => r.status === 'fulfilled');
		const failed = results.filter(
			(r): r is PromiseRejectedResult => r.status === 'rejected',
		);
		expect(ok).toHaveLength(1);
		expect(failed).toHaveLength(19);
		for (const f of failed) expect(f.reason.message).toBe('Dates are not available');

		expect(await count('bookings')).toBe(1);
		expect(await count('payments')).toBe(1); // the losers' payments were rolled back with their bookings
	});

	it('turns 5 simultaneous requests with one idempotency key into one booking', async () => {
		const member = new Types.ObjectId().toString();
		const idempotencyKey = '6f1c2b0e-4d5a-4c3b-9a8e-1f2d3c4b5a69';

		const results = await Promise.all(
			Array.from({ length: 5 }, () => book(day(50), day(52), { member, idempotencyKey })),
		);

		expect(new Set(results.map((r) => r.id)).size).toBe(1);
		expect(await count('bookings')).toBe(1);
		expect(await count('payments')).toBe(1);
	});

	it('returns the first booking when the same request comes again later', async () => {
		const member = new Types.ObjectId().toString();
		const idempotencyKey = '0b7e9c4a-2f13-4e8d-b6a5-7c9d8e1f2a30';

		const first = await book(day(60), day(61), { member, idempotencyKey });
		const again = await book(day(60), day(61), { member, idempotencyKey });

		expect(again.id).toBe(first.id);
		expect(again.paymentStatus).toBe('SUCCEEDED');
		expect(await count('bookings')).toBe(1);
	});

	it('allows back-to-back stays: check-out day is the next check-in day', async () => {
		const results = await Promise.allSettled([
			book(day(40), day(42)),
			book(day(42), day(44)),
		]);
		expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
	});
});
