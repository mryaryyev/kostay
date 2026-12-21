import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMessageDeliveryReports1797837628243 implements MigrationInterface {
	name = 'AddMessageDeliveryReports1797837628243';

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TYPE "public"."message_deliveries_status_enum" ADD VALUE IF NOT EXISTS 'DELIVERED' AFTER 'SENT'`,
		);
		await queryRunner.query(`ALTER TABLE "message_deliveries" ADD "variables" jsonb`);
		await queryRunner.query(
			`ALTER TABLE "message_deliveries" ADD "next_attempt_at" TIMESTAMP WITH TIME ZONE`,
		);
		await queryRunner.query(
			`ALTER TABLE "message_deliveries" ADD "delivered_at" TIMESTAMP WITH TIME ZONE`,
		);
		await queryRunner.query(
			`CREATE INDEX "idx_message_delivery_provider_id" ON "message_deliveries" ("provider_message_id")`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP INDEX "public"."idx_message_delivery_provider_id"`);
		await queryRunner.query(
			`ALTER TABLE "message_deliveries" DROP COLUMN "delivered_at"`,
		);
		await queryRunner.query(
			`ALTER TABLE "message_deliveries" DROP COLUMN "next_attempt_at"`,
		);
		await queryRunner.query(`ALTER TABLE "message_deliveries" DROP COLUMN "variables"`);
		// Postgres cannot drop one enum value: rebuild the type without DELIVERED
		await queryRunner.query(
			`UPDATE "message_deliveries" SET "status" = 'SENT' WHERE "status" = 'DELIVERED'`,
		);
		await queryRunner.query(
			`ALTER TYPE "public"."message_deliveries_status_enum" RENAME TO "message_deliveries_status_enum_old"`,
		);
		await queryRunner.query(
			`CREATE TYPE "public"."message_deliveries_status_enum" AS ENUM('PENDING', 'SENT', 'FAILED')`,
		);
		await queryRunner.query(
			`ALTER TABLE "message_deliveries" ALTER COLUMN "status" DROP DEFAULT`,
		);
		await queryRunner.query(
			`ALTER TABLE "message_deliveries" ALTER COLUMN "status" TYPE "public"."message_deliveries_status_enum" USING "status"::text::"public"."message_deliveries_status_enum"`,
		);
		await queryRunner.query(
			`ALTER TABLE "message_deliveries" ALTER COLUMN "status" SET DEFAULT 'PENDING'`,
		);
		await queryRunner.query(`DROP TYPE "public"."message_deliveries_status_enum_old"`);
	}
}
