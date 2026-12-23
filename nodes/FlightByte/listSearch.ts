import type { ILoadOptionsFunctions, INodeListSearchResult } from 'n8n-workflow';

import { apiRequest } from './shared/transport';

const PAGE_SIZE = 50;

/** Fills the Watch picker, newest first. Typing a flight such as TK1848 searches the API. */
export async function searchWatches(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	const query = (filter ?? '').replace(/\s+/g, '').toUpperCase();
	const flight = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(query);
	const offset = Number(paginationToken ?? 0);
	const page = await apiRequest.call(this, {
		method: 'GET',
		path: '/subscriptions',
		qs: {
			...(flight ? { carrier: flight[1], flightNumber: flight[2] } : {}),
			limit: PAGE_SIZE,
			offset,
		},
	});
	const watches = (page.data ?? []) as Array<{ id: string; flightKey: string; status: string }>;
	const next = offset + watches.length;
	return {
		results: watches
			// The API searches by flight only; other text filters the page that was read.
			.filter(({ id, flightKey }) => flight ?? `${id} ${flightKey}`.toUpperCase().includes(query))
			.map(({ id, flightKey, status }) => {
				const [number, rest = ''] = flightKey.split(':');
				return { name: `${number} ${rest.replace('@', ' ')} (${status})`, value: id };
			}),
		paginationToken: watches.length > 0 && next < Number(page.total) ? String(next) : undefined,
	};
}
