import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class FlightByteApi implements ICredentialType {
	name = 'flightByteApi';

	displayName = 'FlightByte API';

	icon: Icon = { light: 'file:../icons/flightbyte.svg', dark: 'file:../icons/flightbyte.dark.svg' };

	documentationUrl = 'https://flightbyte.dev/docs/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Your FlightByte API key. Get a free one at <a href="https://app.flightbyte.dev/signup" target="_blank">app.flightbyte.dev</a>.',
		},
		{
			displayName: 'Webhook Signing Secret',
			name: 'webhookSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'A long random text you make up, for example "whsec_" followed by 48 random letters and digits. FlightByte signs every webhook with it and FlightByte Trigger checks it. Needed to create watches and to use the trigger, not for flight lookups.',
		},
		{
			displayName: 'Previous Signing Secret',
			name: 'previousWebhookSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Only when you change the signing secret: put the old one here. A watch keeps the secret it was created with, so FlightByte Trigger goes on accepting the old one until those flights are over.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'x-api-key': '={{$credentials.apiKey}}',
			},
		},
	};

	// Reads one row of the key's own watches: needs a valid key, creates nothing
	// and uses no watched flight. It counts as one request against the quota.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.flightbyte.dev/v1',
			url: '/subscriptions',
			method: 'GET',
			qs: { limit: 1 },
		},
	};
}
