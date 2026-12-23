import { describe, expect, it } from 'vitest';

import { FlightByteApi } from '../../credentials/FlightByteApi.credentials';

describe('the credential', () => {
	const credential = new FlightByteApi();

	it('sends the key in x-api-key and never the signing secrets', () => {
		expect(credential.authenticate.properties).toEqual({
			headers: { 'x-api-key': '={{$credentials.apiKey}}' },
		});
	});

	it('is tested with a read that creates nothing', () => {
		expect(credential.test.request).toEqual({
			baseURL: 'https://api.flightbyte.dev/v1',
			url: '/subscriptions',
			method: 'GET',
			qs: { limit: 1 },
		});
	});

	it('hides every field', () => {
		for (const property of credential.properties) {
			expect(property.typeOptions?.password).toBe(true);
		}
	});
});
