import type { INodeProperties } from 'n8n-workflow';

import { CHANGE_TYPES, LOG_LIMIT } from '../shared/constants';
import { watchedFlightFields } from './flight';

export const watchOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	displayOptions: { show: { resource: ['watch'] } },
	options: [
		{
			name: 'Create',
			value: 'create',
			action: 'Create a watch',
			description:
				'Watch a flight and send every change to a webhook. Each new watch uses one watched flight or credit.',
		},
		{
			name: 'Delete',
			value: 'delete',
			action: 'Delete a watch',
			description:
				'Stop watching a flight. The watched flight or credit it used is not given back.',
		},
		{
			name: 'Get',
			value: 'get',
			action: 'Get a watch',
			description: 'Read the status, settings and delivery counts of a watch',
		},
		{
			name: 'Get Many',
			value: 'getAll',
			action: 'Get many watches',
			description: 'List the watches this API key created, newest first',
		},
		{
			name: 'Get Many Deliveries',
			value: 'getDeliveries',
			action: 'Get many deliveries of a watch',
			description:
				'List recent webhook attempts with their HTTP status, to see why some did not arrive',
		},
		{
			name: 'Get Many Events',
			value: 'getEvents',
			action: 'Get many events of a watch',
			description: 'List recent events as they were sent, to catch up on any your workflow missed',
		},
		{
			name: 'Pause',
			value: 'pause',
			action: 'Pause a watch',
			description: 'Stop checking the flight and sending webhooks until the watch is resumed',
		},
		{
			name: 'Resume',
			value: 'resume',
			action: 'Resume a watch',
			description:
				'Continue a watch that was paused, or suspended after 20 deliveries in a row did not arrive',
		},
		{
			name: 'Send Test Event',
			value: 'sendTestEvent',
			action: 'Send a test event to a watch',
			description:
				"Send a signed test event to the watch's webhook URL. A paused watch does not deliver it.",
		},
		{
			name: 'Update',
			value: 'update',
			action: 'Update a watch',
			description:
				'Change the webhook URL, change types, delay threshold or metadata. The flight cannot change.',
		},
	],
	default: 'create',
};

const changeTypes: INodeProperties = {
	displayName: 'Change Types',
	name: 'changeTypes',
	type: 'multiOptions',
	options: CHANGE_TYPES,
	default: [],
	description: 'The changes to send. Leave this out to receive all of them.',
};

const delayThreshold: INodeProperties = {
	displayName: 'Delay Threshold (Minutes)',
	name: 'delayThresholdMinutes',
	type: 'number',
	typeOptions: { minValue: 1, maxValue: 240, numberPrecision: 0 },
	default: 1,
	description: 'The smallest change in delay worth a webhook. Smaller ones are not sent.',
};

const metadata = (description: string): INodeProperties => ({
	displayName: 'Metadata',
	name: 'metadata',
	type: 'fixedCollection',
	typeOptions: { multipleValues: true },
	placeholder: 'Add Entry',
	default: {},
	description,
	options: [
		{
			displayName: 'Entry',
			name: 'entries',
			values: [
				{
					displayName: 'Key',
					name: 'key',
					type: 'string',
					default: '',
					placeholder: 'e.g. bookingRef',
				},
				{
					displayName: 'Value',
					name: 'value',
					type: 'string',
					default: '',
					placeholder: 'e.g. BK-1042',
				},
			],
		},
	],
});

const createFields: INodeProperties[] = [
	{
		displayName:
			'A new watch uses one watched flight of your FlightByte plan, or one prepaid credit, when it is created. Deleting it does not give it back.',
		name: 'billingNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { resource: ['watch'], operation: ['create'] } },
	},
	...watchedFlightFields,
	{
		displayName: 'Webhook URL',
		name: 'webhookUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://n8n.example.com/webhook/4f0c.../webhook',
		description:
			'Where changes are sent. Open FlightByte Trigger and copy the Production URL under Webhook URLs. Any number of watches can share one trigger.',
		displayOptions: { show: { resource: ['watch'], operation: ['create'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['watch'], operation: ['create'] } },
		options: [
			{
				displayName: 'Allow Test URL',
				name: 'allowTestUrl',
				type: 'boolean',
				default: false,
				description:
					'Whether to accept the Test URL of a trigger. It answers only while the editor is listening, so changes are lost at other times.',
			},
			changeTypes,
			delayThreshold,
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
					"The exact leg: a 'providerFlightId' from the 'alternates' of a flight lookup with Simplify off",
			},
			{
				displayName: 'If Already Watched',
				name: 'ifWatched',
				type: 'options',
				default: 'reuse',
				description:
					'What to do when this API key already has a watch for the same flight, webhook URL and metadata',
				options: [
					{
						name: 'Return Existing Watch',
						value: 'reuse',
						description: 'Nothing is created or billed, so the workflow can safely run again',
					},
					{
						name: 'Create Another Watch',
						value: 'create',
						description: 'Every run creates a new watch and uses another watched flight',
					},
				],
			},
			metadata(
				'Text that comes back in every webhook of this watch, for example a booking reference. Do not put secrets here.',
			),
			{
				displayName: 'Origin',
				name: 'origin',
				type: 'string',
				default: '',
				placeholder: 'e.g. IST',
				description:
					'The departure airport. Required when the flight number has several legs that day: FlightByte does not guess, and lists the legs instead.',
			},
		],
	},
];

const watchPicker: INodeProperties = {
	displayName: 'Watch',
	name: 'watchId',
	type: 'resourceLocator',
	required: true,
	default: { mode: 'list', value: '' },
	description: 'The watch to use',
	displayOptions: {
		show: {
			resource: ['watch'],
			operation: [
				'delete',
				'get',
				'getDeliveries',
				'getEvents',
				'pause',
				'resume',
				'sendTestEvent',
				'update',
			],
		},
	},
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a watch...',
			typeOptions: { searchListMethod: 'searchWatches', searchable: true },
		},
		{
			displayName: 'By ID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. sub_7fd9fa92faf3475db99b',
			validation: [
				{
					type: 'regex',
					properties: {
						regex: '^\\s*sub_[A-Za-z0-9]+\\s*$',
						errorMessage: 'A watch ID starts with sub_',
					},
				},
			],
		},
	],
};

const listFields: INodeProperties[] = [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: { show: { resource: ['watch'], operation: ['getAll'] } },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: ['watch'], operation: ['getAll'], returnAll: [false] } },
	},
	{
		displayName: 'Limit',
		name: 'logLimit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: LOG_LIMIT },
		default: 50,
		description:
			'Max number of results to return. FlightByte gives the latest 100 at most; older ones cannot be read.',
		displayOptions: { show: { resource: ['watch'], operation: ['getDeliveries', 'getEvents'] } },
	},
	{
		displayName: 'Simplify',
		name: 'simplify',
		type: 'boolean',
		default: true,
		description: 'Whether to return a simplified version of the response instead of the raw data',
		displayOptions: { show: { resource: ['watch'], operation: ['get', 'getAll'] } },
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['watch'], operation: ['getAll'] } },
		options: [
			{
				displayName: 'Carrier',
				name: 'carrier',
				type: 'string',
				default: '',
				placeholder: 'e.g. TK',
				description: 'The airline code',
			},
			{
				displayName: 'Departure Date',
				name: 'date',
				type: 'string',
				default: '',
				placeholder: 'e.g. 2027-03-14',
				description: 'The local date at the departure airport, as YYYY-MM-DD',
			},
			{
				displayName: 'Flight Number',
				name: 'flightNumber',
				type: 'string',
				default: '',
				placeholder: 'e.g. 1848',
				description: 'The digits after the airline code',
			},
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				default: 'active',
				options: [
					{
						name: 'Active',
						value: 'active',
						description: 'The flight was found and is being watched',
					},
					{ name: 'Completed', value: 'completed', description: 'The flight is over' },
					{ name: 'Paused', value: 'paused', description: 'Stopped until it is resumed' },
					{
						name: 'Pending',
						value: 'pending',
						description: 'The airline has not published the flight yet',
					},
					{
						name: 'Suspended',
						value: 'suspended',
						description: 'Stopped because webhooks did not arrive or the leg was not clear',
					},
				],
			},
		],
	},
];

const updateFields: INodeProperties = {
	displayName: 'Update Fields',
	name: 'updateFields',
	type: 'collection',
	placeholder: 'Add Field',
	default: {},
	displayOptions: { show: { resource: ['watch'], operation: ['update'] } },
	options: [
		{ ...changeTypes, description: 'The changes to send. This replaces the current choice.' },
		delayThreshold,
		metadata(
			'Text that comes back in every webhook of this watch. This replaces all current entries.',
		),
		{
			displayName: 'Webhook URL',
			name: 'webhookUrl',
			type: 'string',
			default: '',
			placeholder: 'e.g. https://n8n.example.com/webhook/4f0c.../webhook',
			description: 'Where changes are sent from now on, for example after a trigger got a new URL',
		},
	],
};

export const watchFields: INodeProperties[] = [
	...createFields,
	watchPicker,
	...listFields,
	updateFields,
];
