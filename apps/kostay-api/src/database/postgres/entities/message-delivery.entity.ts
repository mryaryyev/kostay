import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
} from 'typeorm';
import {
	MessageChannelName,
	MessageDeliveryStatus,
	MessageEvent,
} from '../../../libs/enums/messaging.enum';

/**
 * One row per text message: who, which event, which channel, and how it ended.
 * The phone number itself is not stored (only a masked copy); it is read from the member when sending.
 */
@Entity('message_deliveries')
// one message per event, booking and recipient: a repeated call never sends twice
@Index('uq_message_delivery', ['event', 'refId', 'recipientId'], { unique: true })
@Index('idx_message_delivery_status', ['status', 'createdAt'])
// delivery reports find their row by the provider's message id
@Index('idx_message_delivery_provider_id', ['providerMessageId'])
export class MessageDelivery {
	@PrimaryGeneratedColumn('uuid')
	id: string;

	@Column({ type: 'enum', enum: MessageEvent })
	event: MessageEvent;

	// the booking id the message is about
	@Column({ name: 'ref_id', type: 'varchar', length: 36 })
	refId: string;

	// MongoDB members._id (not a real foreign key)
	@Column({ name: 'recipient_id', type: 'varchar', length: 24 })
	recipientId: string;

	// which text was sent, e.g. BOOKING_CONFIRMED_GUEST; also the 알림톡 template key
	@Column({ name: 'template_key', type: 'varchar', length: 64 })
	templateKey: string;

	@Column({ name: 'phone_masked', type: 'varchar', length: 20 })
	phoneMasked: string;

	// the values filled into the text (stay name, dates), so a retry can render it again; no phone here
	@Column({ type: 'jsonb', nullable: true })
	variables: Record<string, string> | null;

	// the channel that delivered it (or was tried last)
	@Column({ type: 'enum', enum: MessageChannelName, nullable: true })
	channel: MessageChannelName | null;

	@Column({
		type: 'enum',
		enum: MessageDeliveryStatus,
		default: MessageDeliveryStatus.PENDING,
	})
	status: MessageDeliveryStatus;

	@Column({ type: 'int', default: 0 })
	attempts: number;

	// false when trying again cannot help (bad number, no consent, rejected by the provider)
	@Column({ type: 'boolean', default: true })
	retryable: boolean;

	// when the batch server may try again; null when it will not
	@Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
	nextAttemptAt: Date | null;

	@Column({ name: 'provider_message_id', type: 'varchar', length: 64, nullable: true })
	providerMessageId: string | null;

	@Column({ name: 'last_error', type: 'varchar', length: 500, nullable: true })
	lastError: string | null;

	@Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
	sentAt: Date | null;

	// when the phone received it, from the provider's delivery report
	@Column({ name: 'delivered_at', type: 'timestamptz', nullable: true })
	deliveredAt: Date | null;

	@CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
	createdAt: Date;

	@UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
	updatedAt: Date;
}
