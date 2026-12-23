import type { IDataObject } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { FlightByte } from '../../nodes/FlightByte/FlightByte.node';
import { CHANGE_TYPES } from '../../nodes/FlightByte/shared/constants';
import snapshot from '../fixtures/tk1-snapshot.json';
import { API_KEY, failure, OLD_SECRET, run, SECRET, type Api } from './context';

const BASE = 'https://api.flightbyte.dev/v1';
const HOOK = 'https://n8n.example.com/webhook/abc/webhook';
const flight = { carrier: 'TK', flightNumber: '1848', date: '2027-03-14' };
const create = { resource: 'watch', operation: 'create', ...flight, webhookUrl: HOOK };
const watchId = 'sub_7fd9fa92faf3475db99b';

const hint = (secret: string) => `${secret.slice(0, 11)}...${secret.slice(-4)}`;

const listed = (over: IDataObject = {}): IDataObject => ({
	id: watchId,
	status: 'active',
	flightKey: 'TK1848:2027-03-14@ATH-IST',
	...flight,
	webhookUrl: HOOK,
	events: ['status.changed'],
	headers: { authorization: 'Bearer customer-token' },
	secretHint: hint(SECRET),
	deliveredCount: 3,
	...over,
});

/** An API holding `watches`: lists them page by page and creates new ones. */
const apiWith =
	(watches: IDataObject[]): Api =>
	({ method, qs, body }) => {
		if (method === 'GET') {
			const { offset, limit } = qs as { offset: number; limit: number };
			return {
				status: 200,
				body: { total: watches.length, limit, offset, data: watches.slice(offset, offset + limit) },
			};
		}
		return {
			status: 201,
			body: { ...body, id: 'sub_new', status: 'active', reused: false, flight: snapshot },
		};
	};

const expectNoSecrets = (value: unknown) => {
	const text = JSON.stringify(value);
	for (const secret of [API_KEY, SECRET, OLD_SECRET, hint(SECRET), 'customer-token']) {
		expect(text).not.toContain(secret);
	}
};

describe('flight lookups', () => {
	const get = { resource: 'flight', operation: 'get', ...flight };

	it('asks for the flight by its natural key, with the leg and refresh as query', async () => {
		const { sent } = await run(
			[
				{
					...get,
					carrier: ' tk ',
					flightNumber: 'TK01848',
					additionalFields: {
						origin: 'ath',
						destination: 'ist',
						flightId: '1407266450',
						refresh: true,
					},
				},
			],
			() => ({ status: 200, body: snapshot }),
		);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			method: 'GET',
			url: `${BASE}/flights/TK/1848/2027-03-14`,
			qs: { origin: 'ATH', destination: 'IST', flightId: '1407266450', refresh: true },
		});
	});

	it('returns the raw snapshot, or ten flat fields that still show every leg', async () => {
		const api: Api = () => ({ status: 200, body: snapshot });
		const { output } = await run([{ ...get, simplify: false }, get], api);
		expect(output[0].json).toEqual(snapshot);
		expect(Object.keys(output[1].json)).toHaveLength(10);
		expect(output[1].json).toMatchObject({
			flightKey: snapshot.flightKey,
			phase: snapshot.status.phase,
			origin: snapshot.departure.airport.iata,
			destination: snapshot.arrival.airport.iata,
		});
		expect(output[1].json.legs).toHaveLength(snapshot.alternates.length);
		expect(output.map(({ pairedItem }) => pairedItem)).toEqual([{ item: 0 }, { item: 1 }]);
	});

	it('returns one item per timeline entry', async () => {
		const { output, sent } = await run([{ ...get, operation: 'getTimeline' }], () => ({
			status: 200,
			body: {
				flightKey: 'TK1848:2027-03-14@ATH-IST',
				count: 2,
				data: [
					{ occurredAt: '2027-03-14T10:00:00Z', title: 'Gate', events: ['A1'] },
					{ occurredAt: '2027-03-14T09:00:00Z', title: 'Time', events: [] },
				],
			},
		}));
		expect(sent[0].url).toBe(`${BASE}/flights/TK/1848/2027-03-14/timeline`);
		expect(output.map(({ json }) => json.title)).toEqual(['Gate', 'Time']);
		expect(output[1].json.flightKey).toBe('TK1848:2027-03-14@ATH-IST');
	});

	it.each([
		[{ date: '2027-03-14T21:00:00.000Z' }, /Departure Date/],
		[{ date: '14.03.2027' }, /Departure Date/],
		[{ date: '2027-02-30' }, /Departure Date/],
		[{ carrier: 'Turkish' }, /Carrier/],
		[{ flightNumber: '../../v1' }, /Flight Number/],
		[{ flightNumber: '12345' }, /Flight Number/],
	])('refuses %j before sending anything', async (over, message) => {
		expect((await failure({ ...get, ...over })).message).toMatch(message);
	});
});

describe('creating a watch', () => {
	it('sends the flight, the shared secret and the filters, and hides the secret', async () => {
		const { sent, output } = await run(
			[
				{
					...create,
					additionalFields: {
						origin: 'ATH',
						changeTypes: ['flight.cancelled'],
						delayThresholdMinutes: 15,
						metadata: {
							entries: [
								{ key: 'bookingRef', value: 'BK-1042' },
								{ key: '', value: 'x' },
							],
						},
					},
				},
			],
			apiWith([]),
		);
		expect(sent.map(({ method }) => method)).toEqual(['GET', 'POST']);
		expect(sent[0].qs).toEqual({ ...flight, limit: 200, offset: 0 });
		expect(sent[1].url).toBe(`${BASE}/subscriptions`);
		expect(sent[1].body).toEqual({
			...flight,
			origin: 'ATH',
			webhookUrl: HOOK,
			secret: SECRET,
			events: ['flight.cancelled'],
			delayThresholdMinutes: 15,
			metadata: { bookingRef: 'BK-1042' },
		});
		expect(sent[1].headers['Idempotency-Key']).toMatch(/^n8n-[0-9a-f]{64}$/);
		expect(output[0].json).toMatchObject({ id: 'sub_new', reused: false });
		expectNoSecrets(output);
	});

	it('returns the watch that already exists instead of paying for a second one', async () => {
		const { sent, output } = await run([create], apiWith([listed()]));
		expect(sent).toHaveLength(1);
		expect(output[0].json).toMatchObject({ id: watchId, reused: true });
		expectNoSecrets(output);
	});

	it('finds it on a later page', async () => {
		const others = Array.from({ length: 250 }, (_, i) =>
			listed({ id: `sub_${i}`, webhookUrl: `${HOOK}/${i}` }),
		);
		const { sent, output } = await run([create], apiWith([...others, listed()]));
		expect(sent.map(({ qs }) => qs?.offset)).toEqual([0, 200]);
		expect(output[0].json.id).toBe(watchId);
	});

	it.each<[string, IDataObject, IDataObject]>([
		['another booking', { metadata: { bookingRef: 'other' } }, {}],
		['another webhook URL', { webhookUrl: 'https://elsewhere.example.com/hook' }, {}],
		['another leg', {}, { origin: 'IST' }],
		['another destination', {}, { origin: 'ATH', destination: 'SAW' }],
		['a flight ID, which a listed watch does not show', {}, { flightId: '1407266450' }],
	])('creates a watch for %s', async (_name, existing, additionalFields) => {
		const { sent } = await run([{ ...create, additionalFields }], apiWith([listed(existing)]));
		expect(sent.at(-1)?.method).toBe('POST');
	});

	describe('when a watch exists under other airport codes', () => {
		const watched = apiWith([listed()]);
		const lookup =
			(reply: ReturnType<Api>): Api =>
			(request, index) =>
				request.url.includes('/flights/') ? reply : watched(request, index);
		const leg = (origin: string, destination: string) => ({
			status: 200,
			body: {
				...snapshot,
				departure: { ...snapshot.departure, airport: { iata: origin } },
				arrival: { ...snapshot.arrival, airport: { iata: destination } },
			},
		});
		const asIsl = { ...create, additionalFields: { origin: 'ATH', destination: 'ISL' } };

		it('recognises the second code of an airport and bills nothing', async () => {
			const { sent, output } = await run([asIsl], lookup(leg('ATH', 'IST')));
			expect(sent.map(({ method }) => method)).toEqual(['GET', 'GET']);
			expect(sent[1].qs).toEqual({ origin: 'ATH', destination: 'ISL' });
			expect(output[0].json).toMatchObject({ id: watchId, reused: true });
		});

		it('creates a watch when it really is another leg, or the flight is not published', async () => {
			for (const reply of [leg('ATH', 'SAW'), { status: 404 }]) {
				expect((await run([asIsl], lookup(reply))).sent.at(-1)?.method).toBe('POST');
			}
		});

		it('stops rather than risk a second bill when it cannot tell', async () => {
			const sent: string[] = [];
			const error = await failure(asIsl, (request, index) => {
				sent.push(request.method);
				return lookup({ status: 502 })(request, index);
			});
			expect(error.message).toContain('temporarily unavailable');
			expect(sent).toEqual(['GET', 'GET']);
		});
	});

	it('prefers a live watch, but does not pay again for a finished flight', async () => {
		const done = listed({ id: 'sub_done', status: 'completed' });
		const both = await run([create], apiWith([done, listed()]));
		expect(both.output[0].json.id).toBe(watchId);
		const finished = await run([create], apiWith([done]));
		expect(finished.output[0].json).toMatchObject({ id: 'sub_done', reused: true });
	});

	it('creates another one when asked to, without an idempotency key', async () => {
		const { sent } = await run(
			[{ ...create, additionalFields: { ifWatched: 'create' } }],
			apiWith([listed()]),
		);
		expect(sent).toHaveLength(1);
		expect(sent[0].method).toBe('POST');
		expect(sent[0].headers).not.toHaveProperty('Idempotency-Key');
	});

	it('gives equal requests equal idempotency keys, and different ones different keys', async () => {
		const meta = (...keys: string[]) => ({
			metadata: { entries: keys.map((key) => ({ key, value: key })) },
		});
		const { sent } = await run(
			[
				{ ...create, additionalFields: meta('a', 'b') },
				{ ...create, flightNumber: '01848', additionalFields: meta('b', 'a') },
				{ ...create, additionalFields: meta('a') },
				{ ...create, additionalFields: { ...meta('a', 'b'), origin: 'ATH' } },
			],
			apiWith([]),
		);
		const keys = sent
			.filter(({ method }) => method === 'POST')
			.map(({ headers }) => headers['Idempotency-Key']);
		expect(keys[0]).toBe(keys[1]);
		expect(new Set(keys).size).toBe(3);
	});

	it('hides the secret of a replayed watch too', async () => {
		const { output } = await run([create], ({ method }) =>
			method === 'GET'
				? { status: 200, body: { total: 0, data: [] } }
				: { status: 201, body: { ...listed(), secret: SECRET, reused: true } },
		);
		expect(output[0].json.reused).toBe(true);
		expectNoSecrets(output);
	});

	it('refuses an existing watch whose webhooks the trigger would turn away', async () => {
		const watch = listed({ secretHint: hint('whsec_someone_elses_secret_0000') });
		const { message, description } = await failure(create, apiWith([watch]));
		expect(message).toContain('different signing secret');
		expect(description).toContain(watchId);
	});

	it('accepts an existing watch signed with the previous secret', async () => {
		const { output } = await run([create], apiWith([listed({ secretHint: hint(OLD_SECRET) })]), {
			credentials: { apiKey: API_KEY, webhookSecret: SECRET, previousWebhookSecret: OLD_SECRET },
		});
		expect(output[0].json.reused).toBe(true);
	});

	it.each<[string, IDataObject, IDataObject | undefined, RegExp]>([
		['no signing secret', {}, { apiKey: API_KEY }, /Signing Secret.*empty/],
		[
			'a short signing secret',
			{},
			{ apiKey: API_KEY, webhookSecret: 'whsec_short' },
			/shorter than/,
		],
		['http', { webhookUrl: 'http://n8n.example.com/webhook/a' }, undefined, /https/],
		[
			'the test URL',
			{ webhookUrl: 'https://n8n.example.com/webhook-test/a/webhook' },
			undefined,
			/test URL/,
		],
	])('stops at %s before anything is billed', async (_name, over, credentials, message) => {
		expect((await failure({ ...create, ...over }, undefined, credentials)).message).toMatch(
			message,
		);
	});

	it('takes the test URL when that is allowed', async () => {
		const webhookUrl = 'https://n8n.example.com/webhook-test/a/webhook';
		const { sent } = await run(
			[{ ...create, webhookUrl, additionalFields: { allowTestUrl: true } }],
			apiWith([]),
		);
		expect(sent[1].body?.webhookUrl).toBe(webhookUrl);
	});
});

describe('managing watches', () => {
	const on = (operation: string, more: IDataObject = {}) => ({
		resource: 'watch',
		operation,
		watchId,
		...more,
	});

	it.each<[string, string, string]>([
		['pause', 'POST', '/pause'],
		['resume', 'POST', '/resume'],
	])('%s', async (operation, method, suffix) => {
		const { sent, output } = await run([on(operation)], () => ({ status: 201, body: listed() }));
		expect(sent[0]).toMatchObject({ method, url: `${BASE}/subscriptions/${watchId}${suffix}` });
		expectNoSecrets(output);
	});

	it('sends a test event', async () => {
		const { sent, output } = await run([on('sendTestEvent')], () => ({
			status: 200,
			body: { eventId: 'evt_1' },
		}));
		expect(sent[0]).toMatchObject({ method: 'POST', url: `${BASE}/subscriptions/${watchId}/test` });
		expect(output[0].json).toEqual({ eventId: 'evt_1' });
	});

	it('deletes', async () => {
		const { sent, output } = await run([on('delete')], () => ({ status: 204 }));
		expect(sent[0]).toMatchObject({ method: 'DELETE', url: `${BASE}/subscriptions/${watchId}` });
		expect(output).toEqual([{ json: { deleted: true }, pairedItem: { item: 0 } }]);
	});

	it('gets one, simplified or raw', async () => {
		const { output } = await run([on('get'), on('get', { simplify: false })], () => ({
			status: 200,
			body: listed(),
		}));
		expect(Object.keys(output[0].json)).toHaveLength(10);
		expect(output[1].json).toMatchObject({ events: ['status.changed'], deliveredCount: 3 });
		expectNoSecrets(output);
	});

	it('gets all of them across pages, or exactly the limit', async () => {
		const many = Array.from({ length: 450 }, (_, i) => listed({ id: `sub_${i}` }));
		const all = await run(
			[
				{
					resource: 'watch',
					operation: 'getAll',
					returnAll: true,
					filters: { status: 'active', carrier: '' },
				},
			],
			apiWith(many),
		);
		expect(all.output).toHaveLength(450);
		expect(new Set(all.output.map(({ json }) => json.id)).size).toBe(450);
		expect(all.sent.map(({ qs }) => qs)).toEqual([
			{ status: 'active', limit: 200, offset: 0 },
			{ status: 'active', limit: 200, offset: 200 },
			{ status: 'active', limit: 200, offset: 400 },
		]);

		const some = await run([{ resource: 'watch', operation: 'getAll', limit: 250 }], apiWith(many));
		expect(some.output).toHaveLength(250);
		expect(some.sent.map(({ qs }) => qs?.limit)).toEqual([200, 50]);
	});

	it('updates only what was given', async () => {
		const { sent } = await run(
			[
				on('update', {
					updateFields: { webhookUrl: HOOK, delayThresholdMinutes: 20, metadata: {} },
				}),
			],
			() => ({ status: 200, body: listed() }),
		);
		expect(sent[0]).toMatchObject({
			method: 'PATCH',
			body: { webhookUrl: HOOK, delayThresholdMinutes: 20, metadata: {} },
		});
		expect(sent[0].body).not.toHaveProperty('events');
	});

	it('does not silence a watch by accident', async () => {
		expect((await failure(on('update', { updateFields: { changeTypes: [] } }))).message).toMatch(
			/Change Types/,
		);
		expect((await failure(on('update', { updateFields: {} }))).message).toMatch(
			/nothing to update/,
		);
	});

	it.each(['Events', 'Deliveries'])('lists %s, one item each', async (log) => {
		const { sent, output } = await run([on(`get${log}`, { logLimit: 100 })], () => ({
			status: 200,
			body: { count: 2, data: [{ id: 'evt_2' }, { id: 'evt_1' }] },
		}));
		expect(sent[0]).toMatchObject({
			url: `${BASE}/subscriptions/${watchId}/${log.toLowerCase()}`,
			qs: { limit: 100 },
		});
		expect(output.map(({ json }) => json.id)).toEqual(['evt_2', 'evt_1']);
	});

	it('keeps a watch ID inside its path segment', async () => {
		const { sent } = await run([on('get', { watchId: '../flights?x=1' })], () => ({
			status: 200,
			body: {},
		}));
		expect(sent[0].url).toBe(`${BASE}/subscriptions/..%2Fflights%3Fx%3D1`);
	});
});

describe('API answers that are not a success', () => {
	const get = { resource: 'flight', operation: 'get', ...flight };
	const requestId = '5129839a-26c5-49d2-bf4c-eb4f47d10a03';

	it.each<[string, number, IDataObject, RegExp, RegExp]>([
		['key', 401, { message: 'Invalid, revoked or expired API key.' }, /API key/, /credential/],
		[
			'plan limit',
			402,
			{
				code: 'watched_flight_limit',
				message: 'All 3 are used.',
				limit: 3,
				used: 3,
				resetsAt: '2027-04-01T00:00:00.000Z',
			},
			/No watched flights are left/,
			/Used 3 of 3\..*2027-04-01.*Nothing was created or billed/,
		],
		[
			'overage cap',
			402,
			{ code: 'overage_cap_reached', message: 'Capped.' },
			/No watched/,
			/Raise or remove the cap/,
		],
		[
			'credits',
			402,
			{ code: 'credits_exhausted', message: 'Used.', balance: 0 },
			/No watched/,
			/buy credits/,
		],
		[
			'suspended',
			403,
			{ code: 'account_suspended', message: 'Suspended.' },
			/account is suspended/,
			/Suspended/,
		],
		[
			'not found',
			404,
			{ message: 'TK1848 did not operate.' },
			/could not find/,
			/TK1848 did not operate/,
		],
		[
			'quota',
			429,
			{ window: 'minute', retryAfterSeconds: 23 },
			/for this minute/,
			/Try again in 23 seconds/,
		],
		[
			'validation',
			400,
			{ message: ['date must be formatted', 'carrier must be'] },
			/did not accept/,
			/date must be formatted\. carrier must be/,
		],
		['upstream', 502, { message: 'Upstream failed.' }, /temporarily unavailable/, /Retry On Fail/],
	])('explains %s', async (_name, status, body, message, description) => {
		const error = await failure(get, () => ({
			status,
			body: { statusCode: status, requestId, ...body },
		}));
		expect(error.message).toMatch(message);
		expect(error.description).toMatch(description);
		expect(error.description).toContain(requestId);
		expect(error.httpCode).toBe(String(status));
		expectNoSecrets(error.everything);
	});

	it('reads the wait from Retry-After, and survives a body that is not JSON', async () => {
		const limited = await failure(get, () => ({ status: 429, headers: { 'retry-after': '7' } }));
		expect(limited.description).toContain('7 seconds');
		const proxy = await failure(get, () => ({ status: 503, body: '<html>Bad gateway</html>' }));
		expect(proxy.message).toContain('temporarily unavailable');
		expect(proxy.description).not.toContain('<html>');
	});

	it('lists the legs of an ambiguous flight number', async () => {
		const legs = [
			{
				origin: 'SAW',
				destination: 'AMS',
				scheduledDepartureLocal: '08:45',
				flightId: '1407278900',
			},
			{
				origin: 'ISL',
				destination: 'JFK',
				scheduledDepartureLocal: '14:10',
				flightId: '1407266450',
			},
		];
		const { description } = await failure(create, ({ method }) =>
			method === 'GET'
				? { status: 200, body: { total: 0, data: [] } }
				: { status: 400, body: { message: 'TK1 operates 2 legs', legs } },
		);
		expect(description).toContain("Set 'Origin'");
		expect(description).toContain('SAW to AMS (departs 08:45, flight ID 1407278900)');
	});

	it('does not repeat a network error, which holds the request and the key', async () => {
		const network = Object.assign(new Error(`connect ECONNREFUSED ${API_KEY}`), {
			code: 'ECONNREFUSED',
			config: { headers: { 'x-api-key': API_KEY }, data: SECRET },
		});
		const error = await failure(get, () => network);
		expect(error.message).toMatch(/could not be reached|refused/i);
		expect(error.description).toContain('ECONNREFUSED');
		expectNoSecrets(error.everything);
	});

	it('goes on with the next item when the node is told to', async () => {
		const { output } = await run(
			[get, { ...get, carrier: 'bad carrier' }, get],
			(_request, index) =>
				index === 0 ? { status: 404, body: { message: 'No.' } } : { status: 200, body: snapshot },
			{ continueOnFail: true },
		);
		expect(output).toHaveLength(3);
		expect(output[0]).toMatchObject({
			json: { error: expect.stringContaining('could not find') },
			pairedItem: { item: 0 },
		});
		expect(output[1].json.error).toContain('Carrier');
		expect(output[2].json.flightKey).toBe(snapshot.flightKey);
	});
});

describe('the Watch picker', () => {
	const search = async (filter?: string, token?: string) => {
		const sent: IDataObject[] = [];
		const result = await new FlightByte().methods.listSearch.searchWatches.call(
			{
				getNode: () => ({}),
				helpers: {
					httpRequestWithAuthentication: async (_name: string, { qs }: { qs: IDataObject }) => {
						sent.push(qs);
						return {
							statusCode: 200,
							headers: {},
							body: { total: 60, data: Array.from({ length: 50 }, () => listed()) },
						};
					},
				},
			} as never,
			filter,
			token,
		);
		return { result, sent };
	};

	it('names watches by flight and pages on', async () => {
		const { result, sent } = await search();
		expect(result.results[0]).toEqual({
			name: 'TK1848 2027-03-14 ATH-IST (active)',
			value: watchId,
		});
		expect(result.paginationToken).toBe('50');
		expect(sent[0]).toEqual({ limit: 50, offset: 0 });
	});

	it('searches the API for a flight, and the page for anything else', async () => {
		expect((await search('tk 1848')).sent[0]).toMatchObject({
			carrier: 'TK',
			flightNumber: '1848',
		});
		expect((await search('JFK')).result.results).toHaveLength(0);
		expect((await search('ist')).result.results).toHaveLength(50);
	});
});

describe('the node description', () => {
	const { properties } = new FlightByte().description;

	it('implements every operation it offers', async () => {
		for (const { displayOptions, options } of properties.filter(
			({ name }) => name === 'operation',
		)) {
			for (const option of options as Array<{ value: string }>) {
				const resource = displayOptions?.show?.resource?.[0] as string;
				const { output } = await run(
					[{ resource, operation: option.value }],
					() => new Error('stop'),
					{
						continueOnFail: true,
					},
				);
				expect(output[0].json.error).not.toContain('does not exist');
			}
		}
	});

	it('offers the change types the API has', () => {
		expect(CHANGE_TYPES).toHaveLength(23);
	});
});
