import { createHmac } from 'crypto';
import type { IDataObject, IHookFunctions, IWebhookFunctions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { FlightByteTrigger } from '../../nodes/FlightByteTrigger/FlightByteTrigger.node';
import snapshot from '../fixtures/tk1-snapshot.json';
import { node, OLD_SECRET, SECRET } from './context';

const NOW = () => Math.floor(Date.now() / 1000);

const sign = (body: string | Buffer, { secret = SECRET, at = NOW() } = {}) =>
	`t=${at},v1=${createHmac('sha256', secret).update(`${at}.`).update(body).digest('hex')}`;

const event = (over: IDataObject = {}): IDataObject => ({
	id: 'evt_2f0c8a4e',
	type: 'flight.updated',
	createdAt: '2027-03-14T09:26:11.000Z',
	subscriptionId: 'sub_1',
	flightKey: 'TK1:2027-03-14@IST-JFK',
	flight: snapshot as unknown as IDataObject,
	changes: [
		{
			type: 'departure.gate.changed',
			path: 'departure.gate',
			from: 'A11',
			to: 'A22',
			message: 'Gate',
		},
	],
	previousFetchedAt: '2027-03-14T09:16:04.000Z',
	metadata: { bookingRef: 'BK-1042' },
	...over,
});

interface Delivery {
	body?: string | Buffer;
	rawBody?: unknown;
	signature?: string | null;
	credentials?: IDataObject | Error;
	events?: string[];
}

const ALL = new FlightByteTrigger().description.properties.find(({ name }) => name === 'events')
	?.default as string[];

async function deliver(delivery: Delivery = {}) {
	const body = delivery.body ?? JSON.stringify(event());
	const signature = delivery.signature === undefined ? sign(body) : delivery.signature;
	const answer: { status?: number; body?: IDataObject } = {};
	const logged: string[] = [];
	const response = {
		status(code: number) {
			answer.status = code;
			return response;
		},
		json(value: IDataObject) {
			answer.body = value;
		},
		end() {},
	};
	const credentials = delivery.credentials ?? { apiKey: 'k', webhookSecret: SECRET };
	const result = await new FlightByteTrigger().webhook.call({
		getRequestObject: () => ({
			rawBody: 'rawBody' in delivery ? delivery.rawBody : Buffer.from(body),
			headers: signature === null ? {} : { 'x-flightbyte-signature': signature },
			// What n8n parsed. The node must not trust it over the signed bytes.
			body: { id: 'evt_parsed', type: 'flight.updated', subscriptionId: 'not the signed one' },
		}),
		getResponseObject: () => response,
		getCredentials: async () => {
			if (credentials instanceof Error) throw credentials;
			return credentials;
		},
		getNodeParameter: () => delivery.events ?? ALL,
		logger: { error: (message: string) => logged.push(message) },
		helpers: { returnJsonArray: (json: IDataObject) => [{ json }] },
	} as unknown as IWebhookFunctions);
	return { answer, logged, started: result.workflowData?.[0].map(({ json }) => json), result };
}

describe('a signed delivery', () => {
	it('starts the workflow with the whole event, unchanged', async () => {
		const { started, answer } = await deliver();
		expect(started).toEqual([event()]);
		expect(answer.status).toBeUndefined(); // n8n answers 200 itself
	});

	it('is checked on the bytes received, not on parsed or re-written JSON', async () => {
		const body =
			'{ "id":"evt_1",\n "type":"flight.updated", "subscriptionId":"sub_1", "flight":{"city":"İstanbul \\u00fc ✈"}, "n":1.0 }';
		const { started } = await deliver({ body });
		expect(started).toEqual([JSON.parse(body)]);
		const rewritten = JSON.stringify(JSON.parse(body));
		expect((await deliver({ body: rewritten, signature: sign(body) })).answer.status).toBe(401);
	});

	it.each([
		['subscription.test'],
		['subscription.suspended'],
		['subscription.completed'],
		['subscription.created'],
		['subscription.activated'],
	])('passes on %s, with or without a flight', async (type) => {
		const body = JSON.stringify(event({ type, changes: [], flight: undefined }));
		expect((await deliver({ body })).started?.[0]).toMatchObject({ type, changes: [] });
	});

	it('is acknowledged without starting anything when its type is not selected', async () => {
		const { answer, started, result } = await deliver({ events: ['subscription.test'] });
		expect(answer.status).toBe(204);
		expect(started).toBeUndefined();
		expect(result.noWebhookResponse).toBe(true);
	});

	it('may carry several signatures, in any order and case', async () => {
		const body = JSON.stringify(event());
		const [t, v1] = sign(body).split(',');
		const signature = `v1=${'0'.repeat(64)}, ${v1.replace(/[a-f]/g, (c) => c.toUpperCase())} ,${t}`;
		expect((await deliver({ body, signature })).started).toHaveLength(1);
	});

	it('may be signed with the previous secret while the secret is being changed', async () => {
		const body = JSON.stringify(event());
		const signature = sign(body, { secret: OLD_SECRET });
		const credentials = { webhookSecret: SECRET, previousWebhookSecret: OLD_SECRET };
		expect((await deliver({ body, signature, credentials })).started).toHaveLength(1);
		expect((await deliver({ body, signature })).answer.status).toBe(401);
	});
});

describe('many watches, one webhook', () => {
	it('starts once per delivery and keeps each watch apart', async () => {
		const seen: unknown[] = [];
		for (const [subscriptionId, bookingRef] of [
			['sub_a', '1'],
			['sub_b', '2'],
			['sub_c', '3'],
		]) {
			const { started } = await deliver({
				body: JSON.stringify(event({ subscriptionId, metadata: { bookingRef } })),
			});
			seen.push([started?.[0].subscriptionId, (started?.[0].metadata as IDataObject).bookingRef]);
		}
		expect(seen).toEqual([
			['sub_a', '1'],
			['sub_b', '2'],
			['sub_c', '3'],
		]);
	});

	it('does not claim to remove duplicates or to sort: the ID and the times are there to do it', async () => {
		const older = event({ createdAt: '2027-03-14T08:00:00.000Z', id: 'evt_older' });
		const ids: unknown[] = [];
		for (const body of [event(), event(), older].map((value) => JSON.stringify(value))) {
			ids.push((await deliver({ body })).started?.[0].id);
		}
		expect(ids).toEqual(['evt_2f0c8a4e', 'evt_2f0c8a4e', 'evt_older']);
	});
});

describe('a delivery that cannot be trusted', () => {
	const body = JSON.stringify(event());
	const v1 = sign(body).split('v1=')[1];

	it.each<[string, Delivery, string]>([
		['no signature', { signature: null }, 'Missing signature'],
		['an empty signature', { signature: ' ' }, 'Missing signature'],
		['no timestamp', { signature: `v1=${v1}` }, 'Malformed signature'],
		['a timestamp that is not a number', { signature: `t=NaN,v1=${v1}` }, 'Malformed signature'],
		[
			'a signature that is not hex',
			{ signature: `t=${NOW()},v1=${'z'.repeat(64)}` },
			'Malformed signature',
		],
		['a short signature', { signature: `t=${NOW()},v1=${v1.slice(0, 32)}` }, 'Malformed signature'],
		['nonsense', { signature: 'hello' }, 'Malformed signature'],
		['another secret', { signature: sign(body, { secret: OLD_SECRET }) }, 'Invalid signature'],
		[
			'another body',
			{ body: body.replace('A22', 'A23'), signature: sign(body) },
			'Invalid signature',
		],
		['a moved timestamp', { signature: `t=${NOW() - 60},v1=${v1}` }, 'Invalid signature'],
		[
			'an old timestamp',
			{ body, signature: sign(body, { at: NOW() - 310 }) },
			'Signature timestamp is more than five minutes off',
		],
		[
			'a future timestamp',
			{ body, signature: sign(body, { at: NOW() + 310 }) },
			'Signature timestamp is more than five minutes off',
		],
	])('with %s is refused', async (_name, delivery, message) => {
		const { answer, started } = await deliver({ body, ...delivery });
		expect(answer).toEqual({ status: 401, body: { message } });
		expect(started).toBeUndefined();
	});

	it('within the five minutes is accepted', async () => {
		expect(
			(await deliver({ body, signature: sign(body, { at: NOW() - 290 }) })).started,
		).toHaveLength(1);
	});

	it.each([['not json'], ['null'], ['[]'], ['{"id":"evt_1"}']])(
		'signed but not an event (%s) is a 400',
		async (text) => {
			expect((await deliver({ body: text })).answer.status).toBe(400);
		},
	);

	it.each<[string, Delivery]>([
		['the secret is missing', { credentials: { webhookSecret: '' } }],
		['only the previous secret is set', { credentials: { previousWebhookSecret: SECRET } }],
		['the credential is gone', { credentials: new Error('Credential not found') }],
		['the raw body is missing', { rawBody: undefined }],
		['the raw body is not bytes', { rawBody: event() }],
	])('is never let through because %s; FlightByte may retry', async (_name, delivery) => {
		const { answer, started } = await deliver(delivery);
		expect(answer.status).toBe(500);
		expect(started).toBeUndefined();
	});

	it('never puts the secret in an answer or the log', async () => {
		for (const delivery of [
			{ signature: null },
			{ signature: 'hello' },
			{ credentials: new Error('gone') },
		]) {
			const { answer, logged } = await deliver(delivery);
			expect(JSON.stringify([answer, logged])).not.toContain(SECRET);
		}
	});
});

describe('the workflow lifecycle', () => {
	const hook = (credentials: IDataObject) =>
		({
			getCredentials: async () => credentials,
			getNode: () => node('flightByteTrigger'),
			// Any request here could create, pause or delete a billed watch.
			helpers: new Proxy(
				{},
				{ get: () => expect.unreachable('The lifecycle must not call the API') },
			),
		}) as unknown as IHookFunctions;
	const { default: methods } = new FlightByteTrigger().webhookMethods;

	it('activates and deactivates without touching any watch', async () => {
		const context = hook({ webhookSecret: SECRET });
		expect(await methods.checkExists.call(context)).toBe(true);
		expect(await methods.create.call(context)).toBe(true);
		expect(await methods.delete.call(context)).toBe(true);
	});

	it('does not activate without a signing secret', async () => {
		await expect(methods.checkExists.call(hook({ webhookSecret: ' ' }))).rejects.toThrow(
			/Signing Secret/,
		);
	});
});
