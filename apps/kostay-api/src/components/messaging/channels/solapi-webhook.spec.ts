import { createHash, createHmac } from 'crypto';
import { parseSolapiReports, solapiSignatureError } from './solapi-webhook';

const SECRET = 'test-secret';
const NOW = 1_800_000_000;
const body = Buffer.from('[{"messageId":"M1","statusCode":"4000"}]');

// the signature as Solapi documents it, built independently of the code under test
const sign = (raw: Buffer, t = NOW, secret = SECRET) => {
	const key = createHash('sha1').update(secret).digest('hex');
	const v1 = createHmac('sha256', key).update(`${t}.${raw.toString()}`).digest('hex');
	return `t=${t},v1=${v1}`;
};

describe('solapiSignatureError', () => {
	it('accepts a correctly signed body', () => {
		expect(solapiSignatureError(body, sign(body), SECRET, NOW)).toBeNull();
	});

	it('refuses a changed body, a wrong secret or a missing header, and says which', () => {
		const changed = Buffer.from('[{"messageId":"M2","statusCode":"4000"}]');
		expect(solapiSignatureError(changed, sign(body), SECRET, NOW)).toBe(
			'signature does not match',
		);
		expect(solapiSignatureError(body, sign(body, NOW, 'other'), SECRET, NOW)).toBe(
			'signature does not match',
		);
		expect(solapiSignatureError(body, undefined, SECRET, NOW)).toBe(
			'no signature header',
		);
		expect(solapiSignatureError(body, 'garbage', SECRET, NOW)).toBe(
			'malformed signature header',
		);
	});

	it('refuses a request signed more than 5 minutes ago (replay)', () => {
		expect(solapiSignatureError(body, sign(body, NOW - 301), SECRET, NOW)).toBe(
			'signature too old or too new',
		);
		expect(solapiSignatureError(body, sign(body, NOW - 299), SECRET, NOW)).toBeNull();
	});

	it('refuses everything when no secret is configured', () => {
		expect(solapiSignatureError(body, sign(body, NOW, ''), '', NOW)).toBe(
			'no webhook secret configured',
		);
	});

	it('never puts a header or secret value in the reason', () => {
		const header = sign(body, NOW, 'other');
		const reason = solapiSignatureError(body, header, SECRET, NOW) ?? '';
		expect(reason).not.toContain(SECRET);
		expect(reason).not.toContain(header.split('v1=')[1]);
	});
});

describe('parseSolapiReports', () => {
	it('turns 4000 into delivered and other final codes into failures', () => {
		expect(
			parseSolapiReports([
				{ messageId: 'M1', statusCode: '4000', dateReceived: '2027-01-10T02:18:44.000Z' },
				{ messageId: 'M2', statusCode: '3059', statusMessage: '변작된 발신번호' },
			]),
		).toEqual([
			{
				providerMessageId: 'M1',
				delivered: true,
				at: new Date('2027-01-10T02:18:44.000Z'),
				error: null,
			},
			{
				providerMessageId: 'M2',
				delivered: false,
				at: null,
				error: '3059 변작된 발신번호',
			},
		]);
	});

	it('skips reports that are not final yet and anything it does not understand', () => {
		expect(
			parseSolapiReports([
				{ messageId: 'M1', statusCode: '2000' },
				{ messageId: 'M2', statusCode: '3000' },
				{ statusCode: '4000' },
				null,
			]),
		).toEqual([]);
		expect(parseSolapiReports({ messageId: 'M1' })).toEqual([]);
		expect(parseSolapiReports({ data: 'x' })).toEqual([]);
		expect(parseSolapiReports(null)).toEqual([]);
	});

	// the shape Solapi really sends (fields trimmed): the reports are wrapped in "data"
	it('reads reports wrapped in { data: [...] }', () => {
		expect(
			parseSolapiReports({
				data: [
					{
						messageId: 'M4V2026',
						type: 'SMS',
						statusCode: '4000',
						statusMessage: '수신 완료',
						dateReceived: '2026-12-21T14:42:29.000Z',
						customFields: {},
					},
				],
			}),
		).toEqual([
			{
				providerMessageId: 'M4V2026',
				delivered: true,
				at: new Date('2026-12-21T14:42:29.000Z'),
				error: null,
			},
		]);
	});
});
