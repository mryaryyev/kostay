import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBookingIdempotencyKey1796209935938 implements MigrationInterface {
	name = 'AddBookingIdempotencyKey1796209935938';

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`ALTER TABLE "bookings" ADD "idempotency_key" uuid`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "uq_booking_idempotency" ON "bookings" ("member_id", "idempotency_key") `,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP INDEX "public"."uq_booking_idempotency"`);
		await queryRunner.query(`ALTER TABLE "bookings" DROP COLUMN "idempotency_key"`);
	}
}
