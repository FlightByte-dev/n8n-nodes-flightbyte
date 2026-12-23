import { createHash } from 'crypto';
import type { IDataObject } from 'n8n-workflow';

import type { Flight, Leg } from './inputs';

export interface WatchRequest {
	flight: Flight;
	leg: Leg;
	webhookUrl: string;
	metadata: Record<string, string>;
}

const sortedEntries = (value: unknown): string =>
	JSON.stringify(
		Object.entries((value ?? {}) as Record<string, unknown>)
			.map(([key, entry]) => [key, String(entry)])
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
	);

/** `TK1:2026-09-12@IST-JFK` → IST and JFK. A watch still waiting for its flight may have neither. */
function legOf(flightKey: unknown): Leg {
	const [, route = ''] = String(flightKey ?? '').split('@');
	const [origin, destination] = route.split('-');
	return { origin: origin || undefined, destination: destination || undefined };
}

/** Live watches first: a finished one is only worth returning when nothing else matches. */
const STATUS_ORDER = ['active', 'pending', 'paused', 'suspended', 'completed'];

/**
 * Finds a watch that already does what `request` asks for: same leg, same
 * webhook URL and same metadata. The flight itself is filtered by the API.
 *
 * Metadata counts because it is how a workflow tells bookings apart: a watch
 * for another booking on the same flight is not a duplicate.
 */
export function findSameWatch(
	watches: IDataObject[],
	request: WatchRequest,
): IDataObject | undefined {
	const metadata = sortedEntries(request.metadata);
	return watches
		.filter((watch) => {
			if (watch.webhookUrl !== request.webhookUrl) return false;
			if (sortedEntries(watch.metadata) !== metadata) return false;
			const leg = legOf(watch.flightKey);
			return (
				(!request.leg.origin || request.leg.origin === leg.origin) &&
				(!request.leg.destination || request.leg.destination === leg.destination)
			);
		})
		.sort(
			(a, b) => STATUS_ORDER.indexOf(String(a.status)) - STATUS_ORDER.indexOf(String(b.status)),
		)[0];
}

/**
 * The same request always gives the same key, so a retry or a parallel run
 * within 24 hours gets the first watch back instead of a second, billed one.
 */
export function idempotencyKey({ flight, leg, webhookUrl, metadata }: WatchRequest): string {
	const parts = [
		flight.carrier,
		flight.flightNumber,
		flight.date,
		leg.origin ?? '',
		leg.destination ?? '',
		leg.flightId ?? '',
		webhookUrl,
		sortedEntries(metadata),
	];
	return `n8n-${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;
}

/**
 * Whether a watch was created with one of `secrets`. A listed watch shows only
 * the ends of its secret (`whsec_Y0Cp2...MA0u`); a replayed one shows it all.
 */
export function signedWithOneOf(watch: IDataObject, secrets: string[]): boolean {
	if (typeof watch.secret === 'string') return secrets.includes(watch.secret);
	const [start, end] = String(watch.secretHint ?? '').split('...');
	if (!start || !end) return true;
	return secrets.some((secret) => secret.startsWith(start) && secret.endsWith(end));
}

/**
 * A watch as it may appear in workflow data. The signing secret goes, and so
 * does its hint, which spells out up to 15 characters of it. Custom delivery
 * headers go too: people keep tokens in them.
 */
export function withoutSecrets(watch: IDataObject): IDataObject {
	const safe = { ...watch };
	delete safe.secret;
	delete safe.secretHint;
	delete safe.headers;
	return safe;
}
