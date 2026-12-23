import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError, UserError } from 'n8n-workflow';

import { checkSignature, SIGNATURE_HEADER } from './signature';

const EVENT_TYPES = [
	{
		name: 'Flight Updated',
		value: 'flight.updated',
		description: 'A gate, time, delay, status, aircraft or route changed',
	},
	{
		name: 'Test Event',
		value: 'subscription.test',
		description: 'Send Test Event was used on a watch',
	},
	{
		name: 'Watch Activated',
		value: 'subscription.activated',
		description: 'A flight that was not published yet has appeared',
	},
	{
		name: 'Watch Completed',
		value: 'subscription.completed',
		description: 'The flight arrived, or its date passed without it',
	},
	{
		name: 'Watch Created',
		value: 'subscription.created',
		description: 'A new watch started. Sent right after it is created.',
	},
	{
		name: 'Watch Suspended',
		value: 'subscription.suspended',
		description: 'FlightByte stopped the watch: webhooks did not arrive, or the leg was not clear',
	},
];

/** The current signing secret and, during a change of secret, the one before it. */
async function acceptedSecrets(this: IHookFunctions | IWebhookFunctions): Promise<string[]> {
	const credentials = await this.getCredentials('flightByteApi');
	const [current, previous] = [credentials.webhookSecret, credentials.previousWebhookSecret].map(
		(secret) => String(secret ?? '').trim(),
	);
	return current ? [current, previous].filter(Boolean) : [];
}

function parseEvent(rawBody: Buffer): IDataObject | undefined {
	let event: unknown;
	try {
		event = JSON.parse(rawBody.toString('utf8'));
	} catch {
		return undefined;
	}
	const { id, type, subscriptionId } = (event ?? {}) as IDataObject;
	return [id, type, subscriptionId].every((value) => typeof value === 'string')
		? (event as IDataObject)
		: undefined;
}

export class FlightByteTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'FlightByte Trigger',
		name: 'flightByteTrigger',
		icon: {
			light: 'file:../../icons/flightbyte.svg',
			dark: 'file:../../icons/flightbyte.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle:
			'={{ $parameter["events"].length === 6 ? "all events" : $parameter["events"].join(", ") }}',
		description: 'Starts the workflow when a watched flight changes',
		eventTriggerDescription: 'Waiting for a FlightByte webhook on the Test URL',
		activationMessage:
			'FlightByte can now reach this workflow. Copy the Production URL into the Webhook URL of Watch > Create.',
		defaults: { name: 'FlightByte Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'flightByteApi', required: true }],
		webhooks: [
			{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
		],
		properties: [
			{
				displayName:
					'This trigger does not watch flights by itself. Publish (activate) the workflow, copy the Production URL from Webhook URLs above, and use it as the Webhook URL in the FlightByte node (Watch > Create). Every watch can use the same URL. Use the same credential in both nodes.',
				name: 'setupNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: EVENT_TYPES,
				default: [
					'flight.updated',
					'subscription.activated',
					'subscription.completed',
					'subscription.created',
					'subscription.suspended',
					'subscription.test',
				],
				description:
					'The events that start the workflow. Others are acknowledged and ignored. To choose which flight changes are sent at all, set Change Types on the watch.',
			},
		],
	};

	// Watches are created by the FlightByte node, never here: n8n calls `create`
	// on every activation and every test run, and each watch is billed. Nothing is
	// paused or deleted on deactivation either, since saving an active workflow
	// also deactivates it for a moment.
	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				if ((await acceptedSecrets.call(this)).length === 0) {
					// n8n goes on retrying an activation unless the cause is a UserError.
					throw new NodeOperationError(
						this.getNode(),
						new UserError("'Webhook Signing Secret' in the FlightByte credential is empty"),
						{
							description:
								'The trigger checks every webhook against this secret and accepts none without it. Make up a long random text, save it in the credential, and use the same credential where you create watches.',
						},
					);
				}
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const answer = (status: number, message?: string): IWebhookResponseData => {
			const response = this.getResponseObject();
			if (message) response.status(status).json({ message });
			else response.status(status).end();
			return { noWebhookResponse: true };
		};

		// 5xx where this side is at fault: FlightByte retries those for about eight
		// minutes, which leaves time to repair the setup. It never retries a 401.
		let secrets: string[];
		try {
			secrets = await acceptedSecrets.call(this);
		} catch (error) {
			this.logger.error(
				`FlightByte Trigger could not read its credential: ${(error as Error).message}`,
			);
			return answer(500, 'The credential of this trigger could not be read');
		}
		if (secrets.length === 0) return answer(500, 'This trigger has no signing secret');
		const rawBody: unknown = request.rawBody;
		if (!Buffer.isBuffer(rawBody)) return answer(500, 'The raw request body is not available');

		const check = checkSignature(rawBody, request.headers[SIGNATURE_HEADER], secrets);
		if (!check.valid) return answer(401, check.reason);

		// Read from the bytes that were verified, not from the body n8n parsed.
		const event = parseEvent(rawBody);
		if (!event) return answer(400, 'The body is not a FlightByte event');

		const wanted = this.getNodeParameter('events', []) as string[];
		if (!wanted.includes(event.type as string)) return answer(204);

		return { workflowData: [this.helpers.returnJsonArray(event)] };
	}
}
