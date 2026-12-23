import { createHmac, timingSafeEqual } from 'crypto';

export const SIGNATURE_HEADER = 'x-flightbyte-signature';

/** How far the signing time may be from now, as on the FlightByte API: five minutes. */
export const TOLERANCE_SECONDS = 300;

export type SignatureCheck = { valid: true } | { valid: false; reason: string };

const refused = (reason: string): SignatureCheck => ({ valid: false, reason });

/** Splits `t=<unix seconds>,v1=<hex>`. Several `v1` values are allowed. */
function parseHeader(header: string): { timestamp?: string; signatures: string[] } {
	let timestamp: string | undefined;
	const signatures: string[] = [];
	for (const part of header.split(',')) {
		const separator = part.indexOf('=');
		if (separator < 1) continue;
		const key = part.slice(0, separator).trim();
		const value = part.slice(separator + 1).trim();
		if (key === 't') timestamp = value;
		else if (key === 'v1') signatures.push(value.toLowerCase());
	}
	return { timestamp, signatures };
}

/**
 * Checks a delivery the way https://flightbyte.dev/docs/webhooks describes:
 * `v1` is HMAC-SHA256 of `<t>.<raw body>`, keyed with the signing secret.
 *
 * `rawBody` must be the bytes as received. JSON that was parsed and written
 * out again is not what FlightByte signed.
 */
export function checkSignature(
	rawBody: Buffer,
	header: unknown,
	secrets: string[],
	nowMs = Date.now(),
): SignatureCheck {
	if (typeof header !== 'string' || header.trim() === '') return refused('Missing signature');

	const { timestamp, signatures } = parseHeader(header);
	const candidates = signatures.filter((signature) => /^[0-9a-f]{64}$/.test(signature));
	if (!timestamp || !/^\d{1,15}$/.test(timestamp) || candidates.length === 0) {
		return refused('Malformed signature');
	}
	if (Math.abs(Math.floor(nowMs / 1000) - Number(timestamp)) > TOLERANCE_SECONDS) {
		return refused('Signature timestamp is more than five minutes off');
	}

	for (const secret of secrets) {
		const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
		if (candidates.some((candidate) => timingSafeEqual(Buffer.from(candidate, 'hex'), expected))) {
			return { valid: true };
		}
	}
	return refused('Invalid signature');
}
