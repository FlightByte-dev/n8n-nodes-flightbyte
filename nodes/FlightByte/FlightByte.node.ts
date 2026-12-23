import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { flightFields, flightOperations } from './descriptions/flight';
import { watchFields, watchOperations } from './descriptions/watch';
import { searchWatches } from './listSearch';
import * as flight from './operations/flight';
import * as watch from './operations/watch';

type Operation = (
	this: IExecuteFunctions,
	itemIndex: number,
) => Promise<IDataObject | IDataObject[]>;

const OPERATIONS: Record<string, Record<string, Operation>> = {
	flight: { get: flight.get, getTimeline: flight.getTimeline },
	watch: {
		create: watch.create,
		delete: watch.remove,
		get: watch.get,
		getAll: watch.getAll,
		getDeliveries: watch.getDeliveries,
		getEvents: watch.getEvents,
		pause: watch.pause,
		resume: watch.resume,
		sendTestEvent: watch.sendTestEvent,
		update: watch.update,
	},
};

// Programmatic rather than declarative: Create first looks for a watch that
// already covers the flight, and API answers are turned into messages that say
// what to do, such as which legs a flight number has that day.
export class FlightByte implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'FlightByte',
		name: 'flightByte',
		icon: {
			light: 'file:../../icons/flightbyte.svg',
			dark: 'file:../../icons/flightbyte.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
		description: 'Look up flights and watch them for gate, time and status changes',
		defaults: { name: 'FlightByte' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'flightByteApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Flight', value: 'flight', description: 'Live status of a flight' },
					{
						name: 'Watch',
						value: 'watch',
						description:
							'A flight that FlightByte follows for you, called a subscription in its docs',
					},
				],
				default: 'flight',
			},
			flightOperations,
			watchOperations,
			...flightFields,
			...watchFields,
		],
	};

	methods = { listSearch: { searchWatches } };

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const output: INodeExecutionData[] = [];

		// One at a time: two rows for the same flight must not race to create two watches.
		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				const resource = this.getNodeParameter('resource', itemIndex) as string;
				const operation = this.getNodeParameter('operation', itemIndex) as string;
				const run = OPERATIONS[resource]?.[operation];
				if (!run) {
					throw new NodeOperationError(
						this.getNode(),
						`The operation '${operation}' does not exist for '${resource}'`,
						{ itemIndex },
					);
				}
				const result = await run.call(this, itemIndex);
				for (const json of Array.isArray(result) ? result : [result]) {
					output.push({ json, pairedItem: { item: itemIndex } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					const { message, description } = error as NodeOperationError;
					output.push({
						json: { error: message, ...(description ? { description } : {}) },
						pairedItem: { item: itemIndex },
					});
					continue;
				}
				// Both constructors hand back an error of their own kind unchanged.
				if (error instanceof NodeApiError) {
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex });
			}
		}
		return [output];
	}
}
