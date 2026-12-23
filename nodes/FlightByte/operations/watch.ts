import type { IDataObject, IExecuteFunctions, JsonObject } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

import { CREDENTIAL, LOG_LIMIT } from '../shared/constants';
import {
	readFlight,
	readLeg,
	readMetadata,
	readWebhookUrl,
	type Flight,
	type Leg,
} from '../shared/inputs';
import { simplifyFlight, simplifyWatch } from '../shared/simplify';
import { apiRequest, compact, listWatches, segment } from '../shared/transport';
import {
	findSameWatch,
	idempotencyKey,
	signedWithOneOf,
	withoutSecrets,
	type WatchRequest,
} from '../shared/watches';

/** Shorter secrets are easy to guess, and the API shows 15 characters of one as a hint. */
const MIN_SECRET_LENGTH = 24;

function watchPath(this: IExecuteFunctions, itemIndex: number, action = ''): string {
	const id = String(
		this.getNodeParameter('watchId', itemIndex, '', { extractValue: true }) ?? '',
	).trim();
	if (!id) {
		throw new NodeOperationError(this.getNode(), `'Watch' is empty [Item ${itemIndex}]`, {
			description: 'Choose a watch from the list, or give the ID that creating it returned.',
			itemIndex,
		});
	}
	return `/subscriptions/${segment(id)}${action}`;
}

/** The secret new watches are signed with, and every secret the trigger accepts. */
async function signingSecrets(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<{ current: string; accepted: string[] }> {
	const credentials = await this.getCredentials(CREDENTIAL, itemIndex);
	const current = String(credentials.webhookSecret ?? '').trim();
	const previous = String(credentials.previousWebhookSecret ?? '').trim();
	if (current.length < MIN_SECRET_LENGTH) {
		throw new NodeOperationError(
			this.getNode(),
			current
				? `'Webhook Signing Secret' in the FlightByte credential is shorter than ${MIN_SECRET_LENGTH} characters`
				: "'Webhook Signing Secret' in the FlightByte credential is empty",
			{
				description:
					'Make up a long random text and save it in the credential, then use the same credential in FlightByte Trigger. Nothing was created or billed.',
				itemIndex,
			},
		);
	}
	return { current, accepted: [current, previous].filter(Boolean) };
}

/**
 * Some airports have two codes: FlightByte accepts IST and ISL for Istanbul,
 * and names the leg of a watch by the first. Reads the leg's own codes, or
 * gives nothing back when the flight is not published yet.
 */
async function canonicalLeg(
	this: IExecuteFunctions,
	{ carrier, flightNumber, date }: Flight,
	leg: Leg,
	itemIndex: number,
): Promise<Leg | undefined> {
	try {
		const flight = await apiRequest.call(
			this,
			{
				method: 'GET',
				path: `/flights/${segment(carrier)}/${segment(flightNumber)}/${segment(date)}`,
				qs: { ...leg },
			},
			itemIndex,
		);
		const { origin, destination } = simplifyFlight(flight);
		return { origin: String(origin), destination: String(destination) };
	} catch (error) {
		if (error instanceof NodeApiError && error.httpCode === '404') return undefined;
		// Anything else stops here: going on could pay for a flight that is already watched.
		throw new NodeApiError(this.getNode(), error as JsonObject);
	}
}

export async function create(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	const fields = this.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
	const secrets = await signingSecrets.call(this, itemIndex);
	const request: WatchRequest = {
		flight: readFlight.call(this, itemIndex),
		leg: readLeg(fields),
		webhookUrl: readWebhookUrl.call(
			this,
			this.getNodeParameter('webhookUrl', itemIndex),
			fields.allowTestUrl === true,
			itemIndex,
		),
		metadata: readMetadata(fields.metadata),
	};
	const reuse = (fields.ifWatched ?? 'reuse') === 'reuse';

	/** Refuses a watch the trigger would turn away, rather than reporting it as fine. */
	const existing = (watch: IDataObject): IDataObject => {
		if (!signedWithOneOf(watch, secrets.accepted)) {
			throw new NodeOperationError(
				this.getNode(),
				`This flight is already watched with a different signing secret [Item ${itemIndex}]`,
				{
					description: `Watch ${String(watch.id)} was created with another secret, so FlightByte Trigger would refuse its webhooks. Put that secret in 'Previous Signing Secret' in the credential, or delete the watch and create it again, which uses another watched flight.`,
					itemIndex,
				},
			);
		}
		return withoutSecrets({ ...watch, reused: true });
	};

	// A flight ID cannot be compared with a listed watch, which shows airports only.
	if (reuse && !request.leg.flightId) {
		const watches = await listWatches.call(this, { ...request.flight }, undefined, itemIndex);
		let same = findSameWatch(watches, request);
		// The same booking has a watch under other airport codes: another leg, or another name for this one.
		if (!same && findSameWatch(watches, { ...request, leg: {} })) {
			const leg = await canonicalLeg.call(this, request.flight, request.leg, itemIndex);
			if (leg) same = findSameWatch(watches, { ...request, leg });
		}
		if (same) return existing(same);
	}

	const changeTypes = (fields.changeTypes ?? []) as string[];
	const watch = await apiRequest.call(
		this,
		{
			method: 'POST',
			path: '/subscriptions',
			headers: reuse ? { 'Idempotency-Key': idempotencyKey(request) } : {},
			body: compact({
				...request.flight,
				...request.leg,
				webhookUrl: request.webhookUrl,
				secret: secrets.current,
				events: changeTypes.length > 0 ? changeTypes : undefined,
				delayThresholdMinutes: fields.delayThresholdMinutes,
				metadata: Object.keys(request.metadata).length > 0 ? request.metadata : undefined,
			}),
		},
		itemIndex,
	);
	return watch.reused === true ? existing(watch) : withoutSecrets(watch);
}

export async function get(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	const watch = await apiRequest.call(
		this,
		{ method: 'GET', path: watchPath.call(this, itemIndex) },
		itemIndex,
	);
	return this.getNodeParameter('simplify', itemIndex, true)
		? simplifyWatch(watch)
		: withoutSecrets(watch);
}

export async function getAll(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject[]> {
	const filters = this.getNodeParameter('filters', itemIndex, {}) as IDataObject;
	const limit = this.getNodeParameter('returnAll', itemIndex, false)
		? undefined
		: (this.getNodeParameter('limit', itemIndex, 50) as number);
	const watches = await listWatches.call(this, compact(filters), limit, itemIndex);
	return watches.map(
		this.getNodeParameter('simplify', itemIndex, true) ? simplifyWatch : withoutSecrets,
	);
}

export async function update(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	const fields = this.getNodeParameter('updateFields', itemIndex, {}) as IDataObject;
	const refuse = (message: string, description: string) =>
		new NodeOperationError(this.getNode(), `${message} [Item ${itemIndex}]`, {
			description,
			itemIndex,
		});

	const body: IDataObject = {};
	if (fields.webhookUrl !== undefined) {
		// Moving a watch to a test URL for a while costs nothing, so it is allowed here.
		body.webhookUrl = readWebhookUrl.call(this, fields.webhookUrl, true, itemIndex);
	}
	if (fields.changeTypes !== undefined) {
		// The API takes an empty list literally: the watch would go silent.
		if ((fields.changeTypes as string[]).length === 0) {
			throw refuse(
				"'Change Types' is empty",
				'Choose at least one. To stop webhooks for a while, use the Pause operation.',
			);
		}
		body.events = fields.changeTypes;
	}
	if (fields.delayThresholdMinutes !== undefined) {
		body.delayThresholdMinutes = fields.delayThresholdMinutes;
	}
	if (fields.metadata !== undefined) body.metadata = readMetadata(fields.metadata);
	if (Object.keys(body).length === 0) {
		throw refuse('There is nothing to update', "Add at least one field under 'Update Fields'.");
	}

	return withoutSecrets(
		await apiRequest.call(
			this,
			{ method: 'PATCH', path: watchPath.call(this, itemIndex), body },
			itemIndex,
		),
	);
}

export async function remove(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	await apiRequest.call(
		this,
		{ method: 'DELETE', path: watchPath.call(this, itemIndex) },
		itemIndex,
	);
	return { deleted: true };
}

export async function pause(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	const path = watchPath.call(this, itemIndex, '/pause');
	return withoutSecrets(await apiRequest.call(this, { method: 'POST', path }, itemIndex));
}

export async function resume(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	const path = watchPath.call(this, itemIndex, '/resume');
	return withoutSecrets(await apiRequest.call(this, { method: 'POST', path }, itemIndex));
}

export async function sendTestEvent(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<IDataObject> {
	const path = watchPath.call(this, itemIndex, '/test');
	return await apiRequest.call(this, { method: 'POST', path }, itemIndex);
}

async function getLog(
	this: IExecuteFunctions,
	itemIndex: number,
	log: 'events' | 'deliveries',
): Promise<IDataObject[]> {
	const limit = this.getNodeParameter('logLimit', itemIndex, 50) as number;
	const { data } = await apiRequest.call(
		this,
		{
			method: 'GET',
			path: watchPath.call(this, itemIndex, `/${log}`),
			qs: { limit: Math.min(limit, LOG_LIMIT) },
		},
		itemIndex,
	);
	return (data ?? []) as IDataObject[];
}

export async function getEvents(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<IDataObject[]> {
	return await getLog.call(this, itemIndex, 'events');
}

export async function getDeliveries(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<IDataObject[]> {
	return await getLog.call(this, itemIndex, 'deliveries');
}
