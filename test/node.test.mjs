// Runs the built node (dist/) against a stand-in for n8n and for the API. The API's answers are its real ones,
// read on 2026-12-24.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { Veriphone } = require('../dist/nodes/Veriphone/Veriphone.node.js');
const { VeriphoneApi } = require('../dist/credentials/VeriphoneApi.credentials.js');
const { NodeApiError, NodeOperationError } = require('n8n-workflow');

const STANDARD = {
	status: 'success', phone: '+14169670000', phone_valid: true, phone_type: 'fixed_line', phone_region: 'Toronto, ON',
	country: 'Canada', country_code: 'CA', country_prefix: '1', international_number: '+1 416-967-0000',
	local_number: '(416) 967-0000', e164: '+14169670000', carrier: 'Bell', mode: 'static', timezone: ['America/Toronto'],
	geographical: true,
};
const CURRENT = {
	...STANDARD, mode: 'current', original_carrier: 'Bell', original_line_type: 'fixed_line',
	current_carrier: 'Comwave Networks', current_mccmnc: null, current_line_type: 'fixed_line', ported: true,
	carrier_data_source: 'registry',
};
const NOT_A_NUMBER = { status: 'error', phone: 'hello', phone_valid: false, phone_type: '', country_code: '', e164: '', carrier: '', mode: 'static', reason: 'not_a_number' };
const CREDITS = { email: 'someone@example.com', counter: 400, active: true, payg: 3457, limit: 1000, plan: 'FREE', renew: 6 };
const NO_CREDITS = {
	status: 'error', code: 402, type: 'Payment Required', message: 'Insufficient credits',
	upgrade_url: 'https://app.veriphone.io/app/credits', docs_url: 'https://veriphone.io/docs/v3', credits_required: 1,
	credits_available: 0, credits_reset_on: '2027-01-06',
	detail: "This account's free credits are used. They come back on 6 January 2027.",
	plans_url: 'https://app.veriphone.io/app/plans',
};
const NO_PAID_CREDITS = {
	status: 'error', code: 402, type: 'Payment Required',
	message: "Insufficient purchased credits: the trial lookups in mode 'current' on this account are used.",
	upgrade_url: 'https://app.veriphone.io/app/credits', credits_required: 10, credits_available: 9, trial_credits: 100, trial_used: 100,
};
const BAD_KEY = { status: 'error', code: 401, type: 'Unauthorized', message: 'Invalid API key' };

let accounts = 0;
/** n8n's side of one execution. `answer(call, n)` returns a body, or [status, body] for a refusal. */
function run(params, answer, { items = [{}], continueOnFail = false, mode = 'trigger', account, executionId, runIndex = 0 } = {}) {
	const calls = [];
	const node = { name: 'Veriphone', type: 'n8n-nodes-veriphone.veriphone', typeVersion: 1, parameters: {}, credentials: { veriphoneApi: { id: account ?? `account-${++accounts}`, name: 'Veriphone' } } };
	const all = { resource: 'phoneNumber', operation: 'verify', phone: '+14169670000', simplify: true, additionalFields: {}, ...params };
	const context = {
		getInputData: () => items.map((json) => ({ json })),
		getNode: () => node,
		getMode: () => mode,
		getExecutionId: () => executionId ?? `execution-${accounts}-${Math.random()}`,
		continueOnFail: () => continueOnFail,
		getWorkflowDataProxy: () => ({ $runIndex: runIndex }),
		getNodeParameter: (name, i, fallback) => { const v = all[name]; return typeof v === 'function' ? v(items[i], i) : (v ?? fallback); },
		helpers: {
			httpRequestWithAuthentication: async function (credential, options) {
				assert.equal(this, context, 'the helper needs the node as this');
				assert.equal(credential, 'veriphoneApi');
				calls.push(options);
				const said = answer(options, calls.length);
				if (!Array.isArray(said)) return said;
				// what n8n throws: its own error, with the API's answer inside
				const [status, body] = said;
				const axios = Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data: body } });
				throw new NodeApiError(node, axios, { httpCode: String(status) });
			},
		},
	};
	const id = context.getExecutionId();
	context.getExecutionId = () => id;
	return { calls, done: new Veriphone().execute.call(context).then(([out]) => out) };
}
const phones = (...list) => ({ items: list.map((phone) => ({ phone })) });
const fromItem = { phone: (item) => item.phone };

test('verify: one call, the number in the query, the main fields back', async () => {
	const { calls, done } = run({}, () => STANDARD);
	assert.deepEqual(await done, [{
		json: { phone: '+14169670000', phone_valid: true, e164: '+14169670000', phone_type: 'fixed_line', carrier: 'Bell', country_code: 'CA' },
		pairedItem: { item: 0 },
	}]);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].baseURL + calls[0].url, 'https://api.veriphone.io/v3/verify');
	assert.deepEqual(calls[0].qs, { phone: '+14169670000' });
	assert.match(calls[0].headers['User-Agent'], /^n8n-nodes-veriphone\//);
});

test('the version the API sees is the version of the package', async () => {
	const { calls, done } = run({}, () => STANDARD);
	await done;
	assert.equal(calls[0].headers['User-Agent'], `n8n-nodes-veriphone/${require('../package.json').version}`);
});

test('the key travels in a header, never in the address', () => {
	const { authenticate, test: check, properties } = new VeriphoneApi();
	assert.deepEqual(authenticate.properties, { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } });
	assert.equal(properties[0].typeOptions.password, true);
	assert.equal(check.request.baseURL + check.request.url, 'https://api.veriphone.io/v3/credits');
});

test('Simplify off returns the whole answer', async () => {
	assert.deepEqual((await run({ simplify: false }, () => STANDARD).done)[0].json, STANDARD);
});

test('current carrier: asks for it, and says who serves the number today', async () => {
	const { calls, done } = run({ operation: 'getCurrentCarrier' }, () => CURRENT);
	const [{ json }] = await done;
	assert.equal(calls[0].qs.mode, 'current');
	assert.equal(json.carrier, 'Bell');
	assert.equal(json.current_carrier, 'Comwave Networks');
	assert.equal(json.ported, true);
	assert.ok(Object.keys(json).length <= 10);
});

test('default country goes along, in capitals; a wrong one is stopped before any call', async () => {
	const good = run({ additionalFields: { defaultCountry: 'ma' }, phone: 612345678 }, () => STANDARD);
	await good.done;
	assert.deepEqual(good.calls[0].qs, { phone: '612345678', default_country: 'MA' });
	const bad = run({ additionalFields: { defaultCountry: 'Morocco' } }, () => STANDARD);
	await assert.rejects(bad.done, (e) => e instanceof NodeOperationError && /two-letter/.test(e.message));
	assert.equal(bad.calls.length, 0);
});

test('text that is not a number is an answer, not a failure', async () => {
	const [{ json }] = await run({ phone: 'hello' }, () => NOT_A_NUMBER).done;
	assert.equal(json.phone_valid, false);
	assert.equal(json.reason, 'not_a_number');
});

test('an empty number stops the run before any credit is spent', async () => {
	const { calls, done } = run(fromItem, () => STANDARD, phones('+14169670000', '', '+14169670001'));
	await assert.rejects(done, (e) => /'Phone Number' is empty/.test(e.message) && e.context.itemIndex === 1);
	assert.equal(calls.length, 0);
});

test('with On Error set to continue, an empty number only costs its own item', async () => {
	const { calls, done } = run(fromItem, () => STANDARD, { ...phones('+14169670000', '', '+14169670001'), continueOnFail: true });
	const out = await done;
	assert.equal(calls.length, 2);
	assert.deepEqual(out.map((o) => o.pairedItem.item), [0, 1, 2]);
	assert.match(out[1].json.error, /empty/);
	assert.equal(out[1].json.phone, '');
	assert.equal(out[2].json.phone_valid, true);
});

test('credits left: one figure first, and no email address', async () => {
	const { calls, done } = run({ resource: 'account', operation: 'getCredits' }, () => CREDITS);
	assert.deepEqual((await done)[0].json, { credits_left: 4057, monthly_credits_left: 600, monthly_credits: 1000, pay_as_you_go_credits: 3457, plan: 'FREE' });
	assert.equal(calls[0].url, '/v3/credits');
});

test('credits run out in a list: one refused call, then a stop that says what to do', async () => {
	const { calls, done } = run(fromItem, (_, n) => (n <= 2 ? STANDARD : [402, NO_CREDITS]), phones('1', '2', '3', '4', '5'));
	await assert.rejects(done, (e) => {
		assert.ok(e instanceof NodeApiError);
		assert.equal(e.httpCode, '402');
		assert.equal(e.message, 'No Veriphone credits left');
		assert.equal(e.description, '2 of 5 numbers were checked; the other 3 were not, and cost nothing. Your monthly credits come back on 6 January 2027. Buy credits at https://app.veriphone.io/app/credits, then run the workflow again.');
		assert.equal(e.context.itemIndex, 2);
		return true;
	});
	assert.equal(calls.length, 3);
});

test('with On Error set to continue, the paid results are kept and the rest is not sent', async () => {
	const { calls, done } = run(fromItem, (_, n) => (n <= 2 ? STANDARD : [402, NO_CREDITS]), { ...phones('1', '2', '3', '4', '5'), continueOnFail: true });
	const out = await done;
	assert.equal(calls.length, 3);
	assert.equal(out.length, 5);
	assert.deepEqual(out.map((o) => Boolean(o.json.error)), [false, false, true, true, true]);
	assert.match(out[4].json.error, /No Veriphone credits left/);
	// each refused row keeps its number, and all three say the same thing
	assert.deepEqual(out.slice(2).map((o) => o.json.phone), ['3', '4', '5']);
	assert.equal(new Set(out.slice(2).map((o) => o.json.error)).size, 1);
	assert.match(out[4].json.error, /2 of 5 numbers were checked; the other 3 were not/);
});

test('a retry of a list that was half paid does not say that nothing was checked', async () => {
	const five = phones('1', '2', '3', '4', '5');
	const account = 'half-paid';
	const first = run(fromItem, (_, n) => (n <= 2 ? STANDARD : [402, NO_CREDITS]), { ...five, account, executionId: '1' });
	await assert.rejects(first.done);
	const retry = run(fromItem, () => STANDARD, { ...five, account, executionId: '1' });
	await assert.rejects(retry.done, (e) => /^2 of 5 numbers were checked; the other 3 were not/.test(e.description) && /was not asked again/.test(e.description));
	assert.equal(retry.calls.length, 0);
	// the next batch of a loop is another list
	const batch = run(fromItem, () => STANDARD, { ...five, account, executionId: '1', runIndex: 1 });
	await assert.rejects(batch.done, (e) => /^0 of 5 numbers were checked/.test(e.description));
});

test('current carrier on the free plan: says that bought credits are needed', async () => {
	await assert.rejects(run({ operation: 'getCurrentCarrier' }, () => [402, NO_PAID_CREDITS]).done, (e) => {
		assert.equal(e.message, 'Not enough paid Veriphone credits: 10 needed, 9 left');
		assert.match(e.description, /free monthly credits do not pay for current carrier lookups/);
		assert.doesNotMatch(e.description, /numbers were checked/);
		return true;
	});
});

test('Retry On Fail, a loop or the next trigger does not ask again; a person who presses the button does', async () => {
	const account = 'same-account';
	const refuse = () => [402, NO_CREDITS];
	const first = run({}, refuse, { account, executionId: '1' });
	await assert.rejects(first.done);
	assert.equal(first.calls.length, 1);

	const retry = run({}, refuse, { account, executionId: '1', mode: 'manual' });
	await assert.rejects(retry.done, (e) => /No Veriphone credits left/.test(e.message) && /was not asked again/.test(e.description));
	assert.equal(retry.calls.length, 0);

	const next = run({}, refuse, { account, executionId: '2' });
	await assert.rejects(next.done);
	assert.equal(next.calls.length, 0);

	// another account, or a lookup the balance may still cover, is not held back
	const other = run({}, () => STANDARD, { account: 'another-account' });
	await other.done;
	assert.equal(other.calls.length, 1);

	// credits bought: the button asks at once, and automatic runs follow
	const pressed = run({}, () => STANDARD, { account, executionId: '3', mode: 'manual' });
	await pressed.done;
	assert.equal(pressed.calls.length, 1);
	const after = run({}, () => STANDARD, { account, executionId: '4' });
	await after.done;
	assert.equal(after.calls.length, 1);
});

test('a minute later, automatic runs ask again', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
	const account = 'waits-a-minute';
	await assert.rejects(run({}, () => [402, NO_CREDITS], { account }).done);
	t.mock.timers.tick(59_000);
	const early = run({}, () => STANDARD, { account });
	await assert.rejects(early.done);
	assert.equal(early.calls.length, 0);
	t.mock.timers.tick(2_000);
	const late = run({}, () => STANDARD, { account });
	await late.done;
	assert.equal(late.calls.length, 1);
});

test('a wrong key: one call, and the page where the key is', async () => {
	const stop = run(fromItem, () => [401, BAD_KEY], phones('1', '2', '3'));
	await assert.rejects(stop.done, (e) => e.message === 'Veriphone does not accept this API key' && /app\.veriphone\.io\/app\/api/.test(e.description));
	assert.equal(stop.calls.length, 1);
	const on = run(fromItem, () => [401, BAD_KEY], { ...phones('1', '2', '3'), continueOnFail: true });
	assert.equal((await on.done).filter((o) => /does not accept/.test(o.json.error)).length, 3);
	assert.equal(on.calls.length, 1);
});

test('any other failure keeps what the API said, and its item', async () => {
	await assert.rejects(run(fromItem, (_, n) => (n === 1 ? STANDARD : [500, { status: 'error', code: 500, type: 'InternalServerError', message: 'Try again' }]), phones('1', '2')).done,
		(e) => e instanceof NodeApiError && e.httpCode === '500' && e.description === 'Try again' && e.context.itemIndex === 1);
});
