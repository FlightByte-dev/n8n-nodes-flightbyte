import type { IDataObject } from 'n8n-workflow';

export interface ApiResponse {
	statusCode: number;
	headers: IDataObject;
	body: unknown;
}

export interface ErrorText {
	message: string;
	description: string;
}

const isObject = (value: unknown): value is IDataObject =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
	typeof value === 'string' && value !== '' ? value : undefined;

const count = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** "TK1 operates 2 legs…" comes with the legs; list them so one can be picked. */
function legLines(body: IDataObject): string {
	if (!Array.isArray(body.legs)) return '';
	const legs = (body.legs as unknown[]).filter(isObject).map((leg) => {
		const details = [
			leg.scheduledDepartureLocal ? `departs ${String(leg.scheduledDepartureLocal)}` : '',
			leg.flightId ? `flight ID ${String(leg.flightId)}` : '',
		].filter(Boolean);
		const route = `${String(leg.origin)} to ${String(leg.destination)}`;
		return details.length > 0 ? `${route} (${details.join(', ')})` : route;
	});
	return legs.length > 0 ? ` Legs that day: ${legs.join('; ')}.` : '';
}

function quotaDescription(body: IDataObject, apiMessage: string): string {
	const limit = count(body.limit);
	const used = count(body.used);
	const resetsAt = text(body.resetsAt);
	const usage = limit !== undefined && used !== undefined ? ` Used ${used} of ${limit}.` : '';
	const reset = resetsAt ? ` The count starts over on ${resetsAt.slice(0, 10)}.` : '';
	const next =
		body.code === 'overage_cap_reached'
			? ' Raise or remove the cap at https://app.flightbyte.dev/plan to watch more.'
			: ' Change the plan or buy credits at https://app.flightbyte.dev/plan to watch more.';
	return `${apiMessage}${usage}${reset}${next} Nothing was created or billed, and existing watches keep running.`.trim();
}

/**
 * Turns an API answer into the text a user sees. It reads the status, headers
 * and body only: the request, which carries the API key and the signing
 * secret, never reaches it.
 */
export function describeError({ statusCode, headers, body: rawBody }: ApiResponse): ErrorText {
	const body = isObject(rawBody) ? rawBody : {};
	const apiMessage = Array.isArray(body.message)
		? body.message.map(String).join('. ')
		: (text(body.message) ?? '');
	const requestId = text(body.requestId) ?? text(headers['x-request-id']);

	const [message, description] = ((): [string, string] => {
		switch (statusCode) {
			case 400:
				return Array.isArray(body.legs)
					? [
							'This flight number has more than one leg that day',
							`Set 'Origin' to the departure airport to choose one.${legLines(body)}`,
						]
					: [
							'FlightByte did not accept the request',
							apiMessage || 'Check the values and try again.',
						];
			case 401:
				return [
					'FlightByte did not accept the API key',
					"Check 'API Key' in the FlightByte credential. The key may be mistyped, revoked or expired. Keys are at https://app.flightbyte.dev/keys.",
				];
			case 402:
				return ['No watched flights are left', quotaDescription(body, apiMessage)];
			case 403:
				return [
					body.code === 'account_suspended'
						? 'This FlightByte account is suspended'
						: 'This API key is not allowed to do that',
					apiMessage || 'Write to support@flightbyte.dev if this looks wrong.',
				];
			case 404:
				return [
					'FlightByte could not find that',
					apiMessage ||
						'Check the flight or the watch ID. A watch is visible only to the API key that created it.',
				];
			case 429: {
				const wait =
					count(body.retryAfterSeconds) ?? Number.parseInt(String(headers['retry-after']), 10);
				const window = text(body.window);
				return [
					window
						? `The FlightByte request quota for this ${window} is used up`
						: 'The FlightByte request quota is used up',
					`${Number.isFinite(wait) ? `Try again in ${wait} seconds. ` : ''}Requests are limited per minute, day and month by your plan. For the minute limit, turn on 'Retry On Fail' in the node settings or process fewer items at a time.`,
				];
			}
		}
		if (statusCode >= 500) {
			return [
				'FlightByte is temporarily unavailable',
				`${apiMessage ? `${apiMessage} ` : ''}Try again in a few seconds, or turn on 'Retry On Fail' in the node settings.`,
			];
		}
		return [`FlightByte answered with status ${statusCode}`, apiMessage];
	})();

	return {
		message,
		description: requestId ? `${description} Request ID: ${requestId}`.trim() : description,
	};
}
