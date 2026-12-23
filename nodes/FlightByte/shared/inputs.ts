import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

export interface Flight {
	carrier: string;
	flightNumber: string;
	date: string;
}

export interface Leg {
	origin?: string;
	destination?: string;
	flightId?: string;
}

const upper = (value: unknown): string =>
	String(value ?? '')
		.replace(/\s+/g, '')
		.toUpperCase();

function isCalendarDate(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Reads the three flight fields the way the API normalises them, so equal flights compare equal. */
export function readFlight(this: IExecuteFunctions, itemIndex: number): Flight {
	const refuse = (message: string, description: string) =>
		new NodeOperationError(this.getNode(), message, { description, itemIndex });

	const carrier = upper(this.getNodeParameter('carrier', itemIndex));
	if (!/^[A-Z0-9]{2,3}$/.test(carrier)) {
		throw refuse(
			`'Carrier' is not an airline code [Item ${itemIndex}]`,
			'Use the two or three character code, for example TK for Turkish Airlines.',
		);
	}

	let flightNumber = upper(this.getNodeParameter('flightNumber', itemIndex));
	// "TK1848" with carrier TK is a common way to fill this in.
	if (!/^\d{1,4}[A-Z]?$/.test(flightNumber) && flightNumber.startsWith(carrier)) {
		flightNumber = flightNumber.slice(carrier.length);
	}
	if (
		!/^\d+[A-Z]?$/.test(flightNumber) ||
		!/^\d{1,4}[A-Z]?$/.test(flightNumber.replace(/^0+(?=\d)/, ''))
	) {
		throw refuse(
			`'Flight Number' is not a flight number [Item ${itemIndex}]`,
			'Use one to four digits without the airline code, for example 1848.',
		);
	}
	flightNumber = flightNumber.replace(/^0+(?=\d)/, '');

	const date = String(this.getNodeParameter('date', itemIndex) ?? '').trim();
	if (!isCalendarDate(date)) {
		throw refuse(
			`'Departure Date' is not a date like 2027-03-14 [Item ${itemIndex}]`,
			"Use YYYY-MM-DD, the local date at the departure airport. A date with a time is refused because a time zone can move it to another day. In an expression, end with .toFormat('yyyy-MM-dd').",
		);
	}
	return { carrier, flightNumber, date };
}

export function readLeg(fields: IDataObject): Leg {
	const leg: Leg = {};
	const origin = upper(fields.origin);
	const destination = upper(fields.destination);
	const flightId = String(fields.flightId ?? '').trim();
	if (origin) leg.origin = origin;
	if (destination) leg.destination = destination;
	if (flightId) leg.flightId = flightId;
	return leg;
}

/** The Metadata rows as the string map the API stores. */
export function readMetadata(value: unknown): Record<string, string> {
	const rows = ((value as IDataObject | undefined)?.entries ?? []) as Array<{
		key?: unknown;
		value?: unknown;
	}>;
	return Object.fromEntries(
		rows
			.filter((row) => String(row.key ?? '').trim() !== '')
			.map((row) => [String(row.key).trim(), String(row.value ?? '')]),
	);
}

export function readWebhookUrl(
	this: IExecuteFunctions,
	value: unknown,
	allowTestUrl: boolean,
	itemIndex: number,
): string {
	const url = String(value ?? '').trim();
	if (!/^https:\/\/[^\s/]+/i.test(url)) {
		throw new NodeOperationError(
			this.getNode(),
			`'Webhook URL' is not a public https address [Item ${itemIndex}]`,
			{
				description:
					'Open FlightByte Trigger, copy its Production URL and paste it here. FlightByte cannot reach http, localhost or private addresses.',
				itemIndex,
			},
		);
	}
	if (!allowTestUrl && /\/webhook-test\//.test(url)) {
		throw new NodeOperationError(
			this.getNode(),
			`'Webhook URL' is the test URL of a trigger [Item ${itemIndex}]`,
			{
				description:
					"A test URL answers for a short time and one event only, so the watch would lose its changes. Use the Production URL of FlightByte Trigger, or turn on 'Allow Test URL' if this is on purpose.",
				itemIndex,
			},
		);
	}
	return url;
}
