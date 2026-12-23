import type { IDataObject } from 'n8n-workflow';

const at = (source: unknown, path: string): IDataObject[string] =>
	(path
		.split('.')
		.reduce<unknown>((value, key) => (value as IDataObject | null | undefined)?.[key], source) ??
		null) as IDataObject[string];

/** The ten fields most workflows need, flat. The full snapshot has about twenty, nested. */
export function simplifyFlight(flight: IDataObject): IDataObject {
	const legs = (flight.alternates ?? []) as IDataObject[];
	return {
		flightKey: at(flight, 'flightKey'),
		phase: at(flight, 'status.phase'),
		origin: at(flight, 'departure.airport.iata'),
		destination: at(flight, 'arrival.airport.iata'),
		departureTimeUtc: at(flight, 'departure.bestTimeUtc'),
		departureGate: at(flight, 'departure.gate'),
		arrivalTimeUtc: at(flight, 'arrival.bestTimeUtc'),
		arrivalGate: at(flight, 'arrival.gate'),
		arrivalDelayMinutes: at(flight, 'arrival.delayMinutes'),
		// Every leg of this number that day, so a wrong default leg is visible.
		legs: legs.map((leg) => `${String(leg.departureIata)}-${String(leg.arrivalIata)}`),
	};
}

export function simplifyWatch(watch: IDataObject): IDataObject {
	return {
		id: at(watch, 'id'),
		status: at(watch, 'status'),
		statusReason: at(watch, 'statusReason'),
		flightKey: at(watch, 'flightKey'),
		webhookUrl: at(watch, 'webhookUrl'),
		metadata: at(watch, 'metadata'),
		createdAt: at(watch, 'createdAt'),
		lastDeliveryAt: at(watch, 'lastDeliveryAt'),
		deliveredCount: at(watch, 'deliveredCount'),
		failedCount: at(watch, 'failedCount'),
	};
}
