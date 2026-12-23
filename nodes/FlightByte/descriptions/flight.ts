import type { IDisplayOptions, INodeProperties } from 'n8n-workflow';

export const flightOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['flight'] } },
	options: [
		{
			name: 'Get',
			value: 'get',
			action: 'Get a flight',
			description:
				'Look up the live status, times, gates and delay of a flight. Uses one request, never a watched flight.',
		},
		{
			name: 'Get Timeline',
			value: 'getTimeline',
			action: 'Get the timeline of a flight',
			description:
				"List the airline's own history of changes to a flight, newest first. Uses one request, never a watched flight.",
		},
	],
	default: 'get',
};

const forFlight = { show: { resource: ['flight'], operation: ['get', 'getTimeline'] } };
const forCreate = { show: { resource: ['watch'], operation: ['create'] } };

/** Carrier, number and date: needed by the lookups and by Watch > Create. */
const namedFlight = (displayOptions: IDisplayOptions): INodeProperties[] => [
	{
		displayName: 'Carrier',
		name: 'carrier',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. TK',
		description: 'The airline code, two or three characters',
		displayOptions,
	},
	{
		displayName: 'Flight Number',
		name: 'flightNumber',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 1848',
		description: 'The digits after the airline code',
		displayOptions,
	},
	{
		displayName: 'Departure Date',
		name: 'date',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 2027-03-14',
		description:
			'The local date at the departure airport, as YYYY-MM-DD. A flight that leaves at 23:50 and lands the next morning is on the day it left.',
		displayOptions,
	},
];

export const flightFields: INodeProperties[] = [
	...namedFlight(forFlight),
	{
		displayName: 'Simplify',
		name: 'simplify',
		type: 'boolean',
		default: true,
		description: 'Whether to return a simplified version of the response instead of the raw data',
		displayOptions: { show: { resource: ['flight'], operation: ['get'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['flight'], operation: ['get'] } },
		options: [
			{
				displayName: 'Destination',
				name: 'destination',
				type: 'string',
				default: '',
				placeholder: 'e.g. JFK',
				description: 'The arrival airport, when several legs leave from the same airport',
			},
			{
				displayName: 'Flight ID',
				name: 'flightId',
				type: 'string',
				default: '',
				placeholder: 'e.g. 1407266450',
				description:
					"The exact leg: a 'providerFlightId' from the 'alternates' of an earlier lookup with Simplify off",
			},
			{
				displayName: 'Origin',
				name: 'origin',
				type: 'string',
				default: '',
				placeholder: 'e.g. IST',
				description:
					'The departure airport. Set it when a flight number has several legs in a day. Without it you get a default leg, and the other legs are listed in the result.',
			},
			{
				displayName: 'Refresh',
				name: 'refresh',
				type: 'boolean',
				default: false,
				description:
					'Whether to skip the cache and read the flight again now. Cached answers are 1 to 30 minutes old before a flight lands.',
			},
		],
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['flight'], operation: ['getTimeline'] } },
		options: [
			{
				displayName: 'Destination',
				name: 'destination',
				type: 'string',
				default: '',
				placeholder: 'e.g. JFK',
				description: 'The arrival airport, when several legs leave from the same airport',
			},
			{
				displayName: 'Origin',
				name: 'origin',
				type: 'string',
				default: '',
				placeholder: 'e.g. IST',
				description:
					'The departure airport. Set it when a flight number has several legs in a day.',
			},
		],
	},
];

export const watchedFlightFields = namedFlight(forCreate);
