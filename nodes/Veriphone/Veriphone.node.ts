import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	API_BASE,
	API_PAGE_URL,
	USER_AGENT,
	bodyOf,
	forgetRefusal,
	outOfCredits,
	rememberRefusal,
	simplifyCredits,
	simplifyLookup,
	standingRefusal,
	statusOf,
} from './veriphone.api';
import type { Lookup, Refusal } from './veriphone.api';

const CREDENTIAL = 'veriphoneApi';

/** Programmatic, not declarative: when the credits run out, the node has to stop sending the rest of the items. */
export class Veriphone implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Veriphone',
		name: 'veriphone',
		icon: { light: 'file:../../icons/veriphone.svg', dark: 'file:../../icons/veriphone.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle:
			'={{ { verify: "Verify phone number", getCurrentCarrier: "Get current carrier", getCredits: "Get credits left" }[$parameter["operation"]] }}',
		description: 'Check phone numbers: valid or not, line type, country, carrier and current carrier',
		defaults: {
			name: 'Veriphone',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: CREDENTIAL,
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Account',
						value: 'account',
					},
					{
						name: 'Phone Number',
						value: 'phoneNumber',
					},
				],
				default: 'phoneNumber',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['phoneNumber'],
					},
				},
				options: [
					{
						name: 'Get Current Carrier',
						value: 'getCurrentCarrier',
						action: 'Get the current carrier of a phone number',
						description:
							'Everything Verify returns, plus the carrier serving the number today and whether it was ported. 10 credits, or 1 when the current carrier cannot be found.',
					},
					{
						name: 'Verify',
						value: 'verify',
						action: 'Verify a phone number',
						description:
							'Whether the number is valid, its line type, country and original carrier. 1 credit.',
					},
				],
				default: 'verify',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['account'],
					},
				},
				options: [
					{
						name: 'Get Credits Left',
						value: 'getCredits',
						action: 'Get the credits left on an account',
						description: 'How many credits the account has left. Free.',
					},
				],
				default: 'getCredits',
			},
			{
				displayName: 'Phone Number',
				name: 'phone',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. +14169670000',
				description:
					'The number to check, best with its country code. For a number without one, set the default country below.',
				displayOptions: {
					show: {
						resource: ['phoneNumber'],
					},
				},
			},
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: true,
				description: 'Whether to return a simplified version of the response instead of the raw data',
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: {
						resource: ['phoneNumber'],
					},
				},
				options: [
					{
						displayName: 'Default Country',
						name: 'defaultCountry',
						type: 'string',
						default: '',
						placeholder: 'e.g. US',
						description: 'Two-letter code of the country of numbers written without a country code',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		const request = async (url: string, qs: IDataObject = {}): Promise<IDataObject> => {
			const options: IHttpRequestOptions = {
				method: 'GET',
				baseURL: API_BASE,
				url,
				qs,
				headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
				json: true,
				timeout: 30_000,
			};
			return (await this.helpers.httpRequestWithAuthentication.call(
				this,
				CREDENTIAL,
				options,
			)) as IDataObject;
		};

		const readLookup = (i: number) => {
			const phone = String(this.getNodeParameter('phone', i, '') ?? '').trim();
			if (!phone) {
				throw new NodeOperationError(this.getNode(), `'Phone Number' is empty`, {
					itemIndex: i,
					description:
						'Nothing was sent for this item. Filter out items with no number, or set On Error to continue in the settings of this node.',
				});
			}
			const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
			const country = String(extra.defaultCountry ?? '').trim().toUpperCase();
			if (country && !/^[A-Z]{2}$/.test(country)) {
				throw new NodeOperationError(
					this.getNode(),
					`'Default Country' must be a two-letter country code`,
					{ itemIndex: i, description: `It is '${country}'. Write for example US, GB or FR.` },
				);
			}
			const lookup: Lookup =
				this.getNodeParameter('operation', i) === 'getCurrentCarrier' ? 'current' : 'static';
			return { phone, country, lookup };
		};

		/** The number of a failed item, so its row can be found again in the list. */
		const phoneOf = (i: number): IDataObject => {
			if (this.getNodeParameter('resource', i) !== 'phoneNumber') return {};
			try {
				return { phone: this.getNodeParameter('phone', i, '') as string };
			} catch {
				return {};
			}
		};

		// An item that cannot be sent stops the run before any credit is spent on the others
		if (!this.continueOnFail() && this.getNodeParameter('resource', 0) === 'phoneNumber') {
			for (let i = 0; i < items.length; i++) readLookup(i);
		}

		const credential = this.getNode().credentials?.[CREDENTIAL];
		const account = credential?.id ?? credential?.name ?? '';
		const executionId = this.getExecutionId();
		const manual = this.getMode() === 'manual';
		const turn = `${this.getNode().name}#${this.getWorkflowDataProxy(0).$runIndex}`;
		let checked = 0;
		let refusedNow = false;
		let keyRefused: NodeApiError | undefined;

		for (let i = 0; i < items.length; i++) {
			try {
				if (keyRefused) throw keyRefused;

				if (this.getNodeParameter('resource', i) === 'account') {
					const balance = await request('/v3/credits');
					const simplify = this.getNodeParameter('simplify', i, true) as boolean;
					returnData.push({
						json: simplify ? simplifyCredits(balance) : balance,
						pairedItem: { item: i },
					});
					continue;
				}

				const { phone, country, lookup } = readLookup(i);
				const refusalKey = `${account}:${lookup}`;

				// The credits are used: every other call would be refused too, so none is sent
				const standing = standingRefusal(refusalKey, executionId, manual, Date.now());
				if (standing) {
					// Retry On Fail runs the same list again from its first item: what the first try paid for still counts
					const { run, refusal } = standing;
					const sameList =
						run.executionId === executionId && run.turn === turn && run.total === items.length;
					const said = outOfCredits(refusal, lookup, {
						checked: sameList ? Math.max(checked, run.checked) : checked,
						total: items.length,
						asked: refusedNow,
					});
					throw new NodeOperationError(this.getNode(), said.message, {
						itemIndex: i,
						description: said.description,
					});
				}

				let result: IDataObject;
				try {
					result = await request('/v3/verify', {
						phone,
						...(country && { default_country: country }),
						...(lookup === 'current' && { mode: 'current' }),
					});
				} catch (error) {
					if (statusOf(error) !== 402) throw new NodeApiError(this.getNode(), error as JsonObject);
					const refusal = bodyOf(error) as Refusal;
					const run = { executionId, turn, checked, total: items.length };
					rememberRefusal(refusalKey, refusal, run, Date.now());
					refusedNow = true;
					const said = outOfCredits(refusal, lookup, { checked, total: items.length, asked: true });
					// the API's answer, not the caught error: n8n hands back an error it already wrapped, without these words
					throw new NodeApiError(this.getNode(), bodyOf(error), {
						message: said.message,
						description: said.description,
						httpCode: '402',
						itemIndex: i,
					});
				}
				forgetRefusal(refusalKey);
				checked++;

				const simplify = this.getNodeParameter('simplify', i, true) as boolean;
				returnData.push({
					json: simplify ? simplifyLookup(result, lookup) : result,
					pairedItem: { item: i },
				});
			} catch (error) {
				let shown = error as NodeApiError | NodeOperationError;
				if (statusOf(error) === 401 && !keyRefused) {
					// a wrong key is wrong for every item
					keyRefused = new NodeApiError(this.getNode(), bodyOf(error), {
						message: 'Veriphone does not accept this API key',
						description: `Copy the key again from ${API_PAGE_URL} into the Veriphone credential of this node.`,
						httpCode: '401',
						itemIndex: i,
					});
					shown = keyRefused;
				}
				if (this.continueOnFail()) {
					const text = [shown.message, shown.description].filter(Boolean).join('. ');
					returnData.push({ json: { ...phoneOf(i), error: text }, pairedItem: { item: i } });
					continue;
				}
				if (shown instanceof NodeOperationError) throw shown;
				const failed = new NodeApiError(this.getNode(), shown as unknown as JsonObject, { itemIndex: i });
				failed.context.itemIndex = i;
				throw failed;
			}
		}

		return [returnData];
	}
}
