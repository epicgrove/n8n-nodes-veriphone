import type { IDataObject, JsonObject } from 'n8n-workflow';

import { version } from '../../package.json';

export const API_BASE = 'https://api.veriphone.io';
export const USER_AGENT = `n8n-nodes-veriphone/${version}`;
export const CREDITS_URL = 'https://app.veriphone.io/app/credits';
export const API_PAGE_URL = 'https://app.veriphone.io/app/api';

/** After a refusal for lack of credits, automatic runs wait this long before they ask the API again. */
export const REFUSAL_PAUSE_MS = 60_000;

export type Lookup = 'static' | 'current';

/** The API's answer to a refused lookup (HTTP 402). */
export interface Refusal {
	message?: string;
	detail?: string;
	credits_required?: number;
	credits_available?: number;
	credits_reset_on?: string;
	upgrade_url?: string;
}

/**
 * Remembers who was refused, so a retry (Retry On Fail), a loop or the next trigger does not send another call that
 * is sure to be refused. One entry per credential and lookup: an account with 5 credits cannot pay for a current
 * carrier lookup, but it can still pay for a standard one.
 */
const refused = new Map<string, { until: number; run: Run; refusal: Refusal }>();

/** Which list was refused, and how much of it was already paid: a retry of the same list must not say "0 checked". */
export interface Run {
	executionId: string;
	/** The node and its turn in a loop. A retry keeps its turn, the next batch has another one. */
	turn: string;
	checked: number;
	total: number;
}

export function rememberRefusal(key: string, refusal: Refusal, run: Run, now: number) {
	refused.set(key, { until: now + REFUSAL_PAUSE_MS, run, refusal });
}

/**
 * The refusal that still holds, if any: for a minute, in the same execution and in other automatic ones.
 * A person who presses the button always gets a fresh answer: they may just have bought credits.
 */
export function standingRefusal(
	key: string,
	executionId: string,
	manual: boolean,
	now: number,
): { refusal: Refusal; run: Run } | undefined {
	const entry = refused.get(key);
	if (!entry) return undefined;
	if (entry.until <= now) {
		refused.delete(key);
		return undefined;
	}
	return entry.run.executionId === executionId || !manual ? entry : undefined;
}

export function forgetRefusal(key: string) {
	refused.delete(key);
}

const isObject = (value: unknown): value is JsonObject =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** The HTTP status of a failed request, wherever the version of n8n puts it. */
export function statusOf(error: unknown): number | undefined {
	const e = error as { httpCode?: unknown; statusCode?: unknown; response?: { status?: unknown } };
	const status = Number(e?.httpCode ?? e?.response?.status ?? e?.statusCode);
	return Number.isFinite(status) && status > 0 ? status : undefined;
}

/** The API's own answer inside a failed request, or an empty object. */
export function bodyOf(error: unknown): JsonObject {
	const e = error as {
		context?: { data?: unknown };
		response?: { data?: unknown; body?: unknown };
		cause?: { response?: { data?: unknown } };
	};
	for (const body of [e?.context?.data, e?.response?.data, e?.response?.body, e?.cause?.response?.data]) {
		if (isObject(body)) return body;
	}
	return {};
}

/** "2027-01-06" → "6 January 2027"; anything else comes back as it is. */
export function humanDay(isoDay: string): string {
	const date = new Date(`${isoDay}T00:00:00Z`);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDay) || Number.isNaN(date.getTime())) return isoDay;
	return date.toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC',
	});
}

/** What the person reads in n8n when the credits are used: what happened, then what to do. */
export function outOfCredits(
	refusal: Refusal,
	lookup: Lookup,
	run: { checked: number; total: number; asked: boolean },
) {
	// on the free plan a current carrier lookup takes bought credits only: say which balance is short
	const paidOnly = /purchased credits/i.test(refusal.message ?? '');
	const left = Number(refusal.credits_available ?? 0);
	const needs = Number(refusal.credits_required ?? (lookup === 'current' ? 10 : 1));
	const kind = paidOnly ? 'paid Veriphone credits' : 'Veriphone credits';
	const message = left > 0 ? `Not enough ${kind}: ${needs} needed, ${left} left` : `No ${kind} left`;

	const lines: string[] = [];
	if (run.total > 1) {
		const rest = run.total - run.checked;
		lines.push(
			`${run.checked} of ${run.total} numbers were checked; the other ${rest} ${rest === 1 ? 'was' : 'were'} not, and cost nothing.`,
		);
	}
	if (!run.asked) lines.push('Veriphone was not asked again: its last answer is less than a minute old.');
	if (paidOnly) lines.push('The free monthly credits do not pay for current carrier lookups.');
	else if (refusal.credits_reset_on) {
		lines.push(`Your monthly credits come back on ${humanDay(refusal.credits_reset_on)}.`);
	}
	lines.push(`Buy credits at ${refusal.upgrade_url ?? CREDITS_URL}, then run the workflow again.`);
	return { message, description: lines.join(' ') };
}

/** The fields most workflows need: at most ten, under the API's own names. */
export function simplifyLookup(result: IDataObject, lookup: Lookup): IDataObject {
	const fields = ['phone', 'phone_valid', 'e164', 'phone_type', 'carrier', 'country_code'];
	if (lookup === 'current') fields.push('current_carrier', 'current_line_type', 'ported');
	// why a number is not valid; absent on a valid one
	fields.push('reason');
	const out: IDataObject = {};
	for (const field of fields) if (result[field] !== undefined) out[field] = result[field];
	return out;
}

/** The balance as one figure first: what is left of the month plus the credits bought. */
export function simplifyCredits(account: IDataObject): IDataObject {
	const monthly = Number(account.limit ?? 0);
	const used = Number(account.counter ?? 0);
	const monthlyLeft = Math.max(0, monthly - used);
	const paid = Math.max(0, Number(account.payg ?? 0));
	return {
		credits_left: monthlyLeft + paid,
		monthly_credits_left: monthlyLeft,
		monthly_credits: monthly,
		pay_as_you_go_credits: paid,
		plan: account.plan,
	};
}
