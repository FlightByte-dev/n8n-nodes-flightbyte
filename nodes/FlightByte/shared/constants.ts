import type { INodePropertyOptions } from 'n8n-workflow';

export const CREDENTIAL = 'flightByteApi';
export const BASE_URL = 'https://api.flightbyte.dev/v1';

/** The most watches the API returns in one page. */
export const WATCH_PAGE_SIZE = 200;
/** The most events or deliveries the API returns. There are no further pages. */
export const LOG_LIMIT = 100;

/** Values of a watch's `events` filter and of `changes[].type` in a webhook. */
export const CHANGE_TYPES: INodePropertyOptions[] = [
	{ name: 'Aircraft Changed', value: 'aircraft.changed' },
	{ name: 'Aircraft Tail Number Changed', value: 'aircraft.tail.changed' },
	{ name: 'Arrival Baggage Belt Changed', value: 'arrival.baggage.changed' },
	{ name: 'Arrival Gate Changed', value: 'arrival.gate.changed' },
	{ name: 'Arrival Terminal Changed', value: 'arrival.terminal.changed' },
	{ name: 'Arrival Time Changed (Actual)', value: 'arrival.actual.changed' },
	{ name: 'Arrival Time Changed (Estimated)', value: 'arrival.estimated.changed' },
	{ name: 'Arrival Time Changed (Scheduled)', value: 'arrival.scheduled.changed' },
	{ name: 'Codeshares Changed', value: 'codeshares.changed' },
	{ name: 'Delay Decreased', value: 'delay.decreased' },
	{ name: 'Delay Increased', value: 'delay.increased' },
	{ name: 'Departure Gate Changed', value: 'departure.gate.changed' },
	{ name: 'Departure Terminal Changed', value: 'departure.terminal.changed' },
	{ name: 'Departure Time Changed (Actual)', value: 'departure.actual.changed' },
	{ name: 'Departure Time Changed (Estimated)', value: 'departure.estimated.changed' },
	{ name: 'Departure Time Changed (Scheduled)', value: 'departure.scheduled.changed' },
	{ name: 'Flight Arrived', value: 'flight.arrived' },
	{ name: 'Flight Cancelled', value: 'flight.cancelled' },
	{ name: 'Flight Departed', value: 'flight.departed' },
	{ name: 'Flight Diverted', value: 'flight.diverted' },
	{ name: 'Flight Reinstated', value: 'flight.reinstated' },
	{ name: 'Route Changed', value: 'route.changed' },
	{ name: 'Status Changed', value: 'status.changed' },
];
