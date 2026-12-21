import {
	Body,
	Controller,
	Headers,
	HttpCode,
	Inject,
	Logger,
	Post,
	Req,
	UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { parseSolapiReports, solapiSignatureError } from './channels/solapi-webhook';
import { MESSAGING_CONFIG, MessagingConfig } from './messaging.config';
import { MessagingService } from './messaging.service';

/**
 * REST, not GraphQL: Solapi posts plain JSON to a fixed URL. Open to the internet, so every
 * request must carry a valid signature. It answers fast (the provider waits at most 5 seconds
 * and retries on anything but 2xx).
 */
@Controller('messaging')
export class MessageDeliveryController {
	private readonly logger = new Logger(MessageDeliveryController.name);

	constructor(
		private readonly messagingService: MessagingService,
		@Inject(MESSAGING_CONFIG) private readonly config: MessagingConfig,
	) {}

	@Post('solapi/report')
	@HttpCode(200)
	public async solapiReport(
		@Req() req: RawBodyRequest<Request>,
		@Headers('x-solapi-signature') signature: string | undefined,
		@Body() body: unknown,
	): Promise<void> {
		const refused = solapiSignatureError(
			req.rawBody,
			signature,
			this.config.webhookSecret ?? '',
		);
		if (refused) {
			// the reason only, never a header or secret value
			this.logger.warn(`delivery report refused: ${refused}`);
			throw new UnauthorizedException();
		}

		const changed = await this.messagingService.applyDeliveryReports(
			parseSolapiReports(body),
		);
		this.logger.log(`delivery reports: ${changed} message(s) updated`);
	}
}
