import { randomBytes } from 'crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	INode,
	INodeExecutionData,
	NodeApiError,
} from 'n8n-workflow';

import { FlightByte } from '../../nodes/FlightByte/FlightByte.node';

// Made up at random for each run: nothing here is, or looks like, a real secret.
export const API_KEY = `fb_test_${randomBytes(12).toString('hex')}`;
export const SECRET = `whsec_${randomBytes(24).toString('hex')}`;
export const OLD_SECRET = `whsec_${randomBytes(24).toString('hex')}`;

export interface SentRequest {
	method: string;
	url: string;
	qs?: IDataObject;
	body?: IDataObject;
	headers: IDataObject;
}

export type Reply = { status: number; body?: unknown; headers?: IDataObject } | Error;

/** Answers for a request, in place of the FlightByte API. */
export type Api = (request: SentRequest, index: number) => Reply;

export const node = (type: string): INode => ({
	id: 'n1',
	name: 'FlightByte',
	type,
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
});

/** Runs the action node on `items`, each given as its parameters. */
export async function run(
	items: IDataObject[],
	api: Api,
	options: { credentials?: IDataObject; continueOnFail?: boolean } = {},
): Promise<{ output: INodeExecutionData[]; sent: SentRequest[] }> {
	const sent: SentRequest[] = [];
	const credentials = options.credentials ?? { apiKey: API_KEY, webhookSecret: SECRET };
	const context = {
		getInputData: () => items.map(() => ({ json: {} })),
		getNode: () => node('flightByte'),
		continueOnFail: () => options.continueOnFail ?? false,
		getCredentials: async () => credentials,
		getNodeParameter: (name: string, index: number, fallback?: unknown) => {
			const value = items[index][name] ?? fallback;
			if (value === undefined) throw new Error(`Could not get parameter "${name}"`);
			return value;
		},
		helpers: {
			async httpRequestWithAuthentication(credential: string, request: SentRequest) {
				if (credential !== 'flightByteApi') throw new Error(`Unexpected credential ${credential}`);
				const reply = api(request, sent.push(request) - 1);
				if (reply instanceof Error) throw reply;
				return { statusCode: reply.status, headers: reply.headers ?? {}, body: reply.body ?? '' };
			},
		},
	} as unknown as IExecuteFunctions;
	const [output] = await new FlightByte().execute.call(context);
	return { output, sent };
}

/** The error a single item fails with. */
export async function failure(
	item: IDataObject,
	api: Api = () => {
		throw new Error('No request expected');
	},
	credentials?: IDataObject,
): Promise<{ message: string; description: string; httpCode?: string; everything: string }> {
	try {
		await run([item], api, { credentials });
	} catch (error) {
		const { message, description, httpCode, stack, context, cause, messages } =
			error as NodeApiError;
		return {
			message,
			description: description ?? '',
			httpCode: httpCode ?? undefined,
			// What n8n may store or show of the error, to look for secrets in.
			everything: JSON.stringify({ message, description, stack, context, cause, messages }),
		};
	}
	throw new Error('The node was expected to fail');
}
