import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { createHmac, randomBytes } from 'crypto';
import { firstValueFrom } from 'rxjs';
import { SendResult } from './message-channel';

const API_URL = 'https://api.solapi.com/messages/v4/send';
const TIMEOUT_MS = 5000;

export interface SolapiConfig {
	apiKey: string;
	apiSecret: string;
	/** The sender number registered with Solapi. */
	sender: string;
}

interface SolapiResponse {
	messageId?: string;
	errorCode?: string;
	errorMessage?: string;
}

/**
 * Minimal Solapi client (no SDK): one HTTPS call through HttpService, HMAC-SHA256 signed.
 * The key and secret come from the environment and are never logged.
 */
export class SolapiClient {
	constructor(
		private readonly config: SolapiConfig,
		private readonly http: HttpService,
	) {}

	public get sender(): string {
		return this.config.sender;
	}

	/** Authorization header: signature = HMAC-SHA256(secret, date + salt). */
	public authHeader(
		date = new Date().toISOString(),
		salt = randomBytes(16).toString('hex'),
	) {
		const signature = createHmac('sha256', this.config.apiSecret)
			.update(date + salt)
			.digest('hex');
		return `HMAC-SHA256 apiKey=${this.config.apiKey}, date=${date}, salt=${salt}, signature=${signature}`;
	}

	public async send(message: Record<string, unknown>): Promise<SendResult> {
		try {
			const { data } = await firstValueFrom(
				this.http.post<SolapiResponse>(
					API_URL,
					{ message },
					{ headers: { Authorization: this.authHeader() }, timeout: TIMEOUT_MS },
				),
			);
			return { ok: true, providerMessageId: data.messageId };
		} catch (err) {
			const response = (err as AxiosError<SolapiResponse>).response;
			// no response: timeout or network error, the request may never have arrived
			if (!response) return { ok: false, retryable: true, error: (err as Error).message };

			const { status, data } = response;
			return {
				ok: false,
				// 5xx and 429 are worth another try; other 4xx (bad number, no balance, bad template) are not
				retryable: status >= 500 || status === 429,
				error: `${status} ${data?.errorCode ?? ''} ${data?.errorMessage ?? ''}`.trim(),
			};
		}
	}
}
