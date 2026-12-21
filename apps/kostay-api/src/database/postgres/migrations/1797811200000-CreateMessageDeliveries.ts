import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateMessageDeliveries1797811200000 implements MigrationInterface {
	name = 'CreateMessageDeliveries1797811200000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`CREATE TYPE "public"."message_deliveries_event_enum" AS ENUM('BOOKING_CONFIRMED', 'BOOKING_CANCELLED')`,
		);
		await queryRunner.query(
			`CREATE TYPE "public"."message_deliveries_channel_enum" AS ENUM('ALIMTALK', 'SMS')`,
		);
		await queryRunner.query(
			`CREATE TYPE "public"."message_deliveries_status_enum" AS ENUM('PENDING', 'SENT', 'FAILED')`,
		);
		await queryRunner.query(`CREATE TABLE "message_deliveries" (
			"id" uuid NOT NULL DEFAULT uuid_generate_v4(),
			"event" "public"."message_deliveries_event_enum" NOT NULL,
			"ref_id" character varying(36) NOT NULL,
			"recipient_id" character varying(24) NOT NULL,
			"template_key" character varying(64) NOT NULL,
			"phone_masked" character varying(20) NOT NULL,
			"channel" "public"."message_deliveries_channel_enum",
			"status" "public"."message_deliveries_status_enum" NOT NULL DEFAULT 'PENDING',
			"attempts" integer NOT NULL DEFAULT 0,
			"retryable" boolean NOT NULL DEFAULT true,
			"provider_message_id" character varying(64),
			"last_error" character varying(500),
			"sent_at" TIMESTAMP WITH TIME ZONE,
			"created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			"updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
			CONSTRAINT "PK_message_deliveries_id" PRIMARY KEY ("id")
		)`);
		await queryRunner.query(
			`CREATE UNIQUE INDEX "uq_message_delivery" ON "message_deliveries" ("event", "ref_id", "recipient_id")`,
		);
		await queryRunner.query(
			`CREATE INDEX "idx_message_delivery_status" ON "message_deliveries" ("status", "created_at")`,
		);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`DROP INDEX "public"."idx_message_delivery_status"`);
		await queryRunner.query(`DROP INDEX "public"."uq_message_delivery"`);
		await queryRunner.query(`DROP TABLE "message_deliveries"`);
		await queryRunner.query(`DROP TYPE "public"."message_deliveries_status_enum"`);
		await queryRunner.query(`DROP TYPE "public"."message_deliveries_channel_enum"`);
		await queryRunner.query(`DROP TYPE "public"."message_deliveries_event_enum"`);
	}
}
