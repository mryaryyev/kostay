import { createHash, createHmac } from 'crypto';
import { parseSolapiReports, verifySolapiSignature } from './solapi-webhook';

const SECRET = 'test-secret';
const NOW = 1_800_000_000;
const body = Buffer.from('[{"messageId":"M1","statusCode":"4000"}]');

// the signature as Solapi documents it, built independently of the code under test
const sign = (raw: Buffer, t = NOW, secret = SECRET) => {
	const key = createHash('sha1').update(secret).digest('hex');
	const v1 = createHmac('sha256', key).update(`${t}.${raw.toString()}`).digest('hex');
	return `t=${t},v1=${v1}`;
};

describe('verifySolapiSignature', () => {
	it('accepts a correctly signed body', () => {
		expect(verifySolapiSignature(body, sign(body), SECRET, NOW)).toBe(true);
	});

	it('refuses a changed body, a wrong secret or a missing header', () => {
		const changed = Buffer.from('[{"messageId":"M2","statusCode":"4000"}]');
		expect(verifySolapiSignature(changed, sign(body), SECRET, NOW)).toBe(false);
		expect(verifySolapiSignature(body, sign(body, NOW, 'other'), SECRET, NOW)).toBe(
			false,
		);
		expect(verifySolapiSignature(body, undefined, SECRET, NOW)).toBe(false);
		expect(verifySolapiSignature(body, 'garbage', SECRET, NOW)).toBe(false);
	});

	it('refuses a request signed more than 5 minutes ago (replay)', () => {
		expect(verifySolapiSignature(body, sign(body, NOW - 301), SECRET, NOW)).toBe(false);
		expect(verifySolapiSignature(body, sign(body, NOW - 299), SECRET, NOW)).toBe(true);
	});

	it('refuses everything when no secret is configured', () => {
		expect(verifySolapiSignature(body, sign(body, NOW, ''), '', NOW)).toBe(false);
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
	});
});
