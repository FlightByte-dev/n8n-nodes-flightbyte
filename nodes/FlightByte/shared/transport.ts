import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

import { BASE_URL, CREDENTIAL, WATCH_PAGE_SIZE } from './constants';
import type { ApiResponse } from './errors';
import { describeError } from './errors';

export type ApiContext = IExecuteFunctions | ILoadOptionsFunctions;

export interface ApiRequest {
	method: IHttpRequestMethods;
	/** Path under /v1. Encode user values with {@link segment}. */
	path: string;
	qs?: IDataObject;
	body?: IDataObject;
	headers?: IDataObject;
}

export const segment = (value: string): string => encodeURIComponent(value);

/** Drops unset values, so an empty optional field is not sent at all. */
export const compact = (values: IDataObject): IDataObject =>
	Object.fromEntries(
		Object.entries(values).filter(
			([, value]) => value !== undefined && value !== null && value !== '',
		),
	);

/** Network codes such as ECONNREFUSED are safe to show; anything else is not repeated. */
function networkCode(error: unknown): string | undefined {
	const { code, cause } = (error ?? {}) as { code?: unknown; cause?: { code?: unknown } };
	return [code, cause?.code].find(
		(value): value is string => typeof value === 'string' && /^[A-Z][A-Z_]+$/.test(value),
	);
}

/**
 * Calls the API and returns the decoded body.
 *
 * Statuses are read from the response instead of being thrown by the HTTP
 * client, whose errors hold the request and with it the API key.
 */
export async function apiRequest(
	this: ApiContext,
	request: ApiRequest,
	itemIndex?: number,
): Promise<IDataObject> {
	let response: ApiResponse;
	try {
		response = (await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL, {
			method: request.method,
			url: `${BASE_URL}${request.path}`,
			...(request.qs ? { qs: request.qs } : {}),
			...(request.body ? { body: request.body } : {}),
			headers: { accept: 'application/json', ...request.headers },
			json: true,
			timeout: 30_000,
			disableFollowRedirect: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		})) as ApiResponse;
	} catch (error) {
		const code = networkCode(error);
		throw new NodeApiError(
			this.getNode(),
			{ message: 'FlightByte could not be reached' },
			{
				message: 'FlightByte could not be reached',
				description: `The request got no answer${code ? ` (${code})` : ''}. Check that n8n can reach https://api.flightbyte.dev, then try again.`,
				itemIndex,
			},
		);
	}

	if (response.statusCode < 200 || response.statusCode > 299) {
		const { message, description } = describeError(response);
		throw new NodeApiError(
			this.getNode(),
			{ message },
			{ message, description, httpCode: String(response.statusCode), itemIndex },
		);
	}
	return (response.body ?? {}) as IDataObject;
}

/** Watches matching `filters`, newest first: all of them, or the first `limit`. */
export async function listWatches(
	this: ApiContext,
	filters: IDataObject,
	limit = Number.POSITIVE_INFINITY,
	itemIndex?: number,
): Promise<IDataObject[]> {
	const watches: IDataObject[] = [];
	while (watches.length < limit) {
		const page = await apiRequest.call(
			this,
			{
				method: 'GET',
				path: '/subscriptions',
				qs: {
					...filters,
					limit: Math.min(WATCH_PAGE_SIZE, limit - watches.length),
					offset: watches.length,
				},
			},
			itemIndex,
		);
		const rows = (page.data ?? []) as IDataObject[];
		watches.push(...rows);
		if (rows.length === 0 || watches.length >= Number(page.total)) break;
	}
	return watches;
}
