/** Korean mobile numbers: 010, 011, 016, 017, 018, 019 followed by 7 or 8 digits. */
const MOBILE = /^01[016789]\d{7,8}$/;

/** "010-1234-5678", "+82 10 1234 5678" -> "01012345678"; null when it is not a mobile number. */
export function normalizePhone(raw: string | null | undefined): string | null {
	if (!raw) return null;
	let digits = raw.replace(/\D/g, '');
	if (digits.startsWith('82')) digits = `0${digits.slice(2)}`;
	return MOBILE.test(digits) ? digits : null;
}

/** For logs and the delivery table: "01012345678" -> "010-****-5678". */
export function maskPhone(phone: string | null | undefined): string {
	const digits = (phone ?? '').replace(/\D/g, '');
	if (digits.length < 7) return '***';
	return `${digits.slice(0, 3)}-****-${digits.slice(-4)}`;
}
