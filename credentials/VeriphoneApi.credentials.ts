import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class VeriphoneApi implements ICredentialType {
	name = 'veriphoneApi';

	displayName = 'Veriphone API';

	icon: Icon = { light: 'file:../icons/veriphone.svg', dark: 'file:../icons/veriphone.dark.svg' };

	documentationUrl = 'https://github.com/epicgrove/n8n-nodes-veriphone?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Your key is on the <a href="https://app.veriphone.io/app/api">API page</a> of your Veriphone account',
		},
	];

	// The key goes in a header, never in the address, so it stays out of request logs
	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// Reading the balance costs nothing
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.veriphone.io',
			url: '/v3/credits',
		},
	};
}
