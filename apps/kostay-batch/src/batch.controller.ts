import { Controller, Get, Logger } from '@nestjs/common';
import { BatchService } from './batch.service';
import { Cron, Timeout } from '@nestjs/schedule';
import {
	BATCH_COMPLETE_BOOKINGS,
	BATCH_RETRY_MESSAGES,
	BATCH_ROLLBACK,
	BATCH_TOP_HOSTS,
	BATCH_TOP_PROPERTIES,
} from './libs/config';

@Controller()
export class BatchController {
	private logger: Logger = new Logger('BatchController');

	constructor(private readonly batchService: BatchService) {}

	@Timeout(1000)
	handleTimeout() {
		this.logger.debug('BATCH SERVER IS READY');
	}

	@Cron('00 00 01 * * *', { name: BATCH_ROLLBACK })
	public async batchRollback() {
		try {
			this.logger['context'] = BATCH_ROLLBACK;
			this.logger.debug('EXECUTED!');
			await this.batchService.batchRollback();
		} catch (err) {
			this.logger.error(err);
		}
	}

	@Cron('20 00 01 * * *', { name: BATCH_TOP_PROPERTIES })
	public async batchTopProperties() {
		try {
			this.logger['context'] = BATCH_TOP_PROPERTIES;
			this.logger.debug('EXECUTED!');
			await this.batchService.batchTopProperties();
		} catch (err) {
			this.logger.error(err);
		}
	}

	@Cron('40 00 01 * * *', { name: BATCH_TOP_HOSTS })
	public async batchTopHosts() {
		try {
			this.logger['context'] = BATCH_TOP_HOSTS;
			this.logger.debug('EXECUTED!');
			await this.batchService.batchTopHosts();
		} catch (err) {
			this.logger.error(err);
		}
	}

	// Runs 5 minutes after the 11:00 checkout time.
	@Cron('00 05 11 * * *', { name: BATCH_COMPLETE_BOOKINGS })
	public async batchCompleteBookings() {
		try {
			this.logger['context'] = BATCH_COMPLETE_BOOKINGS;
			this.logger.debug('EXECUTED!');
			const completed = await this.batchService.batchCompleteBookings();
			this.logger.debug(`${completed} booking(s) completed`);
		} catch (err) {
			this.logger.error(err);
		}
	}

	// Every minute: text messages whose wait is over (1, 5, then 15 minutes) get another try.
	@Cron('00 * * * * *', { name: BATCH_RETRY_MESSAGES })
	public async batchRetryMessages() {
		try {
			this.logger['context'] = BATCH_RETRY_MESSAGES;
			const tried = await this.batchService.batchRetryMessages();
			// quiet when there is nothing to do: this runs 1,440 times a day
			if (tried) this.logger.debug(`${tried} message(s) tried again`);
		} catch (err) {
			this.logger.error(err);
		}
	}

	@Get()
	getHello(): string {
		return this.batchService.getHello();
	}
}
