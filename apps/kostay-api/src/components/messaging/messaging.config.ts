import { AlimtalkConfig } from './channels/alimtalk.channel';
import { SolapiConfig } from './channels/solapi.client';

export interface MessagingConfig {
	/** null: fake provider, nothing leaves the server. */
	solapi: SolapiConfig | null;
	/** null: 알림톡 is off and every message goes by SMS. */
	alimtalk: AlimtalkConfig | null;
	/** null: delivery reports are refused (they cannot be verified without it). */
	webhookSecret: string | null;
}

/** Injection token for the MessagingConfig built at startup. */
export const MESSAGING_CONFIG = Symbol('MESSAGING_CONFIG');

/** Template keys, as built by templateKey(); each has its own approved 알림톡 template id. */
export const ALIMTALK_TEMPLATE_KEYS = [
	'BOOKING_CONFIRMED_GUEST',
	'BOOKING_CONFIRMED_HOST',
	'BOOKING_CANCELLED_GUEST',
	'BOOKING_CANCELLED_HOST',
] as const;

type Get = (key: string) => string | undefined;

/**
 * Read through ConfigService (get). MESSAGING_PROVIDER=solapi with a missing key stops the app
 * at startup: a server that silently sends nothing would look healthy while no one gets a text.
 */
export function messagingConfig(get: Get): MessagingConfig {
	const provider = get('MESSAGING_PROVIDER') || 'fake';
	if (provider !== 'fake' && provider !== 'solapi')
		throw new Error(`MESSAGING_PROVIDER must be "fake" or "solapi", got "${provider}"`);

	let solapi: SolapiConfig | null = null;
	if (provider === 'solapi') {
		const missing = ['SOLAPI_API_KEY', 'SOLAPI_API_SECRET', 'SMS_SENDER'].filter(
			(key) => !get(key),
		);
		if (missing.length)
			throw new Error(`MESSAGING_PROVIDER=solapi needs ${missing.join(', ')}`);
		solapi = {
			apiKey: get('SOLAPI_API_KEY') as string,
			apiSecret: get('SOLAPI_API_SECRET') as string,
			sender: (get('SMS_SENDER') as string).replace(/\D/g, ''),
		};
	}

	let alimtalk: AlimtalkConfig | null = null;
	if (get('ALIMTALK_ENABLED') === 'true') {
		const pfId = get('KAKAO_PF_ID');
		if (!pfId) throw new Error('ALIMTALK_ENABLED=true needs KAKAO_PF_ID');
		const templates: Record<string, string> = {};
		for (const key of ALIMTALK_TEMPLATE_KEYS) {
			const id = get(`ALIMTALK_TEMPLATE_${key}`);
			if (id) templates[key] = id;
		}
		alimtalk = { pfId, templates };
	}

	return { solapi, alimtalk, webhookSecret: get('SOLAPI_WEBHOOK_SECRET') || null };
}
