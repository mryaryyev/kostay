import { createHmac } from 'crypto';
import { of, throwError } from 'rxjs';
import { MessageChannelName } from '../../../libs/enums/messaging.enum';
import { messagingConfig } from '../messaging.config';
import { maskPhone, normalizePhone } from '../phone';
import { AlimtalkChannel } from './alimtalk.channel';
import { SmsChannel } from './sms.channel';
import { SolapiClient } from './solapi.client';

const CONFIG = { apiKey: 'KEY', apiSecret: 'SECRET', sender: '01000000000' };
const MESSAGE = {
	to: '01012345678',
	text: '[Kostay] 예약이 확정되었습니다.',
	templateKey: 'BOOKING_CONFIRMED_GUEST',
	variables: { stay: 'Hanok stay', checkIn: '2027-01-10', checkOut: '2027-01-12' },
};

/** A stand-in for HttpService.post: answers with a status and body, like axios. */
const reply = (status: number, body: object) =>
	jest.fn(() =>
		status < 400
			? of({ status, data: body })
			: throwError(() =>
					Object.assign(new Error(`Request failed with status code ${status}`), {
						response: { status, data: body },
					}),
				),
	);
const http = (post: jest.Mock) => ({ post }) as never;

describe('phone numbers', () => {
	it.each([
		['010-1234-5678', '01012345678'],
		['+82 10 1234 5678', '01012345678'],
		['0111234567', '0111234567'],
		['02-123-4567', null],
		['', null],
	])('normalizes %s', (raw, expected) => {
		expect(normalizePhone(raw)).toBe(expected);
	});

	it('masks the middle digits', () => {
		expect(maskPhone('01012345678')).toBe('010-****-5678');
		expect(maskPhone('12')).toBe('***');
	});
});

describe('SolapiClient', () => {
	it('signs the request with HMAC-SHA256 of date + salt', () => {
		const client = new SolapiClient(CONFIG, http(jest.fn()));
		const header = client.authHeader('2027-01-01T00:00:00.000Z', 'abc');
		const expected = createHmac('sha256', 'SECRET')
			.update('2027-01-01T00:00:00.000Zabc')
			.digest('hex');
		expect(header).toBe(
			`HMAC-SHA256 apiKey=KEY, date=2027-01-01T00:00:00.000Z, salt=abc, signature=${expected}`,
		);
	});

	it('returns the provider message id on success', async () => {
		const client = new SolapiClient(CONFIG, http(reply(200, { messageId: 'M1' })));
		await expect(client.send({})).resolves.toEqual({ ok: true, providerMessageId: 'M1' });
	});

	it('marks 5xx and 429 as retryable, other 4xx as final', async () => {
		const server = new SolapiClient(CONFIG, http(reply(503, {})));
		const limited = new SolapiClient(CONFIG, http(reply(429, {})));
		const rejected = new SolapiClient(
			CONFIG,
			http(reply(400, { errorCode: 'ValidationError', errorMessage: 'bad number' })),
		);
		expect((await server.send({})).retryable).toBe(true);
		expect((await limited.send({})).retryable).toBe(true);
		expect(await rejected.send({})).toEqual({
			ok: false,
			retryable: false,
			error: '400 ValidationError bad number',
		});
	});

	it('marks a network error as retryable', async () => {
		const post = jest.fn(() => throwError(() => new Error('timeout of 5000ms exceeded')));
		const client = new SolapiClient(CONFIG, http(post));
		await expect(client.send({})).resolves.toMatchObject({ ok: false, retryable: true });
	});
});

describe('channels', () => {
	// the { message } body handed to HttpService.post
	const bodyOf = (post: jest.Mock): Record<string, unknown> =>
		(post.mock.calls[0] as [string, { message: Record<string, unknown> }])[1].message;

	it('SMS sends the text from the registered sender', async () => {
		const post = reply(200, { messageId: 'M1' });
		const channel = new SmsChannel(new SolapiClient(CONFIG, http(post)));
		await channel.send(MESSAGE);
		expect(channel.name).toBe(MessageChannelName.SMS);
		expect(bodyOf(post)).toEqual({
			to: '01012345678',
			from: '01000000000',
			text: MESSAGE.text,
		});
	});

	it('알림톡 sends the template with #{} variables and Solapi fallback off', async () => {
		const post = reply(200, { messageId: 'M2' });
		const channel = new AlimtalkChannel(new SolapiClient(CONFIG, http(post)), {
			pfId: 'PF1',
			templates: { BOOKING_CONFIRMED_GUEST: 'TPL1' },
		});
		await channel.send(MESSAGE);
		expect(bodyOf(post).kakaoOptions).toEqual({
			pfId: 'PF1',
			templateId: 'TPL1',
			variables: {
				'#{stay}': 'Hanok stay',
				'#{checkIn}': '2027-01-10',
				'#{checkOut}': '2027-01-12',
			},
			disableSms: true,
		});
	});

	it('알림톡 without an approved template fails without calling the provider', async () => {
		const post = reply(200, {});
		const channel = new AlimtalkChannel(new SolapiClient(CONFIG, http(post)), {
			pfId: 'PF1',
			templates: {},
		});
		await expect(channel.send(MESSAGE)).resolves.toMatchObject({
			ok: false,
			retryable: false,
		});
		expect(post).not.toHaveBeenCalled();
	});
});

describe('messagingConfig', () => {
	// what ConfigService.get would return for these variables
	const env = (vars: Record<string, string>) => (key: string) => vars[key];

	it('defaults to the fake provider with 알림톡 off', () => {
		expect(messagingConfig(env({}))).toEqual({
			solapi: null,
			alimtalk: null,
			webhookSecret: null,
		});
	});

	it('refuses solapi without its keys', () => {
		expect(() => messagingConfig(env({ MESSAGING_PROVIDER: 'solapi' }))).toThrow(
			'SOLAPI_API_KEY, SOLAPI_API_SECRET, SMS_SENDER',
		);
	});

	it('reads the 알림톡 templates when it is switched on', () => {
		const config = messagingConfig(
			env({
				ALIMTALK_ENABLED: 'true',
				KAKAO_PF_ID: 'PF1',
				ALIMTALK_TEMPLATE_BOOKING_CONFIRMED_GUEST: 'TPL1',
			}),
		);
		expect(config.alimtalk).toEqual({
			pfId: 'PF1',
			templates: { BOOKING_CONFIRMED_GUEST: 'TPL1' },
		});
	});
});
