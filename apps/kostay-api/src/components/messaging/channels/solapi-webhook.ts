import { createHash, createHmac, timingSafeEqual } from 'crypto';

/** What the messaging service needs from any provider's delivery report. */
export interface DeliveryReport {
	providerMessageId: string;
	delivered: boolean;
	at: Date | null;
	error: string | null;
}

// reports older or newer than this are refused: a captured request cannot be replayed later
const MAX_SKEW_SECONDS = 300;
// 2000 accepted, 3000 sending: not final yet. 4000 received. Every other code is a failure.
const IN_PROGRESS = new Set(['2000', '3000']);
const RECEIVED = '4000';

/**
 * X-Solapi-Signature: "t=<unix seconds>,v1=<hex>", where
 * v1 = HMAC-SHA256(key = sha1(secret) as hex, "<t>.<raw body>"). The raw body is used, not the
 * parsed JSON, because re-serialising may change spacing and break the signature.
 * Returns why the request is refused, or null when it is valid. The reason never contains a value.
 */
export function solapiSignatureError(
	rawBody: Buffer | undefined,
	header: string | undefined,
	secret: string,
	nowSeconds = Math.floor(Date.now() / 1000),
): string | null {
	if (!secret) return 'no webhook secret configured';
	if (!rawBody) return 'no raw body';
	if (!header) return 'no signature header';
	const parts = Object.fromEntries(
		header.split(',').map((part) => part.trim().split('=', 2) as [string, string]),
	);
	const timestamp = Number(parts.t);
	if (!Number.isInteger(timestamp) || !parts.v1) return 'malformed signature header';
	if (Math.abs(nowSeconds - timestamp) > MAX_SKEW_SECONDS)
		return 'signature too old or too new';

	const key = createHash('sha1').update(secret).digest('hex');
	const expected = createHmac('sha256', key)
		.update(`${timestamp}.`)
		.update(rawBody)
		.digest();
	const given = Buffer.from(parts.v1, 'hex');
	// constant-time compare, so the signature cannot be guessed byte by byte
	const valid = given.length === expected.length && timingSafeEqual(given, expected);
	return valid ? null : 'signature does not match';
}

interface SolapiReport {
	messageId?: unknown;
	statusCode?: unknown;
	statusMessage?: unknown;
	dateReceived?: unknown;
}

/**
 * Solapi sends the reports as { data: [...] }; a bare array is accepted too.
 * Anything not final or not understood is skipped.
 */
export function parseSolapiReports(body: unknown): DeliveryReport[] {
	const items = Array.isArray(body) ? body : (body as { data?: unknown } | null)?.data;
	if (!Array.isArray(items)) return [];
	const reports: DeliveryReport[] = [];
	for (const item of items as SolapiReport[]) {
		if (typeof item?.messageId !== 'string' || typeof item.statusCode !== 'string')
			continue;
		if (IN_PROGRESS.has(item.statusCode)) continue;

		const delivered = item.statusCode === RECEIVED;
		const at = typeof item.dateReceived === 'string' ? new Date(item.dateReceived) : null;
		const message = typeof item.statusMessage === 'string' ? item.statusMessage : '';
		reports.push({
			providerMessageId: item.messageId,
			delivered,
			at: at && !isNaN(at.getTime()) ? at : null,
			error: delivered ? null : `${item.statusCode} ${message}`.trim(),
		});
	}
	return reports;
}
