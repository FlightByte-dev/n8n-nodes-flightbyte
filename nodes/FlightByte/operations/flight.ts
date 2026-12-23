import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';

import { readFlight, readLeg } from '../shared/inputs';
import { simplifyFlight } from '../shared/simplify';
import { apiRequest, compact, segment } from '../shared/transport';

export async function get(this: IExecuteFunctions, itemIndex: number): Promise<IDataObject> {
	const { carrier, flightNumber, date } = readFlight.call(this, itemIndex);
	const fields = this.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
	const flight = await apiRequest.call(
		this,
		{
			method: 'GET',
			path: `/flights/${segment(carrier)}/${segment(flightNumber)}/${segment(date)}`,
			qs: { ...readLeg(fields), ...(fields.refresh === true ? { refresh: true } : {}) },
		},
		itemIndex,
	);
	return this.getNodeParameter('simplify', itemIndex, true) ? simplifyFlight(flight) : flight;
}

export async function getTimeline(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<IDataObject[]> {
	const { carrier, flightNumber, date } = readFlight.call(this, itemIndex);
	const { origin, destination } = readLeg(
		this.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject,
	);
	const timeline = await apiRequest.call(
		this,
		{
			method: 'GET',
			path: `/flights/${segment(carrier)}/${segment(flightNumber)}/${segment(date)}/timeline`,
			qs: compact({ origin, destination }),
		},
		itemIndex,
	);
	// One item per entry; the key says which leg they belong to.
	return ((timeline.data ?? []) as IDataObject[]).map((entry) => ({
		flightKey: timeline.flightKey,
		...entry,
	}));
}
