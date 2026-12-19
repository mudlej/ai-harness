/*
 * Adapted from @ogulcancelik/pi-minimal-footer v0.1.11,
 * https://github.com/ogulcancelik/pi-extensions/tree/main/packages/pi-minimal-footer,
 * Copyright (c) 2025 Can Celik, MIT; modified for integrated editor/footer ownership.
 */

import type {
	RateWindow,
	UsageAuth,
	UsageProviderKey,
	UsageResult,
	UsageSnapshot,
} from "./types.ts";

const FETCH_TIMEOUT_MS = 5_000;

const PROVIDER_LABELS: Readonly<Record<UsageProviderKey, string>> = {
	claude: "Claude",
	codex: "Codex",
	copilot: "Copilot",
	gemini: "Gemini",
	minimax: "MiniMax",
	"minimax-cn": "MiniMax CN",
	"kimi-coding": "Kimi Coding",
	"opencode-go": "OpenCode Go",
};

type JsonFetchResult =
	| { ok: true; data: unknown }
	| { ok: false; kind: "http" | "timeout" | "invalid-data"; status?: number };

function record(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function finiteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clampPercent(value: number): number {
	return Math.max(0, Math.min(100, value));
}

function resetAtMs(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) {
		const milliseconds = value < 1_000_000_000_000 ? value * 1_000 : value;
		return Number.isFinite(milliseconds) ? milliseconds : undefined;
	}
	if (typeof value === "string") {
		const parsed = Date.parse(value);
		return Number.isFinite(parsed) ? parsed : undefined;
	}
	return undefined;
}

function windowLabel(durationMs: number | undefined, fallback: string): string {
	if (durationMs === undefined || durationMs <= 0) return fallback;
	const hour = 60 * 60 * 1_000;
	const day = 24 * hour;
	const week = 7 * day;
	if (fallback === "Week" || Math.abs(durationMs - week) <= 2 * hour) return "Week";
	if (fallback === "Day" || Math.abs(durationMs - day) <= 2 * hour) return "Day";
	if (fallback === "5h" || Math.abs(durationMs - 5 * hour) <= 2 * hour) return "5h";
	if (durationMs >= hour) {
		const hours = Math.round(durationMs / hour);
		return hours < 48 ? `${hours}h` : `${Math.round(durationMs / day)}d`;
	}
	return `${Math.max(1, Math.round(durationMs / 60_000))}m`;
}

async function fetchJson(url: string, init: RequestInit, signal: AbortSignal): Promise<JsonFetchResult> {
	const controller = new AbortController();
	let timedOut = false;
	const abortFromCaller = () => controller.abort(signal.reason);
	if (signal.aborted) abortFromCaller();
	else signal.addEventListener("abort", abortFromCaller, { once: true });
	const timeout = setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, FETCH_TIMEOUT_MS);

	try {
		const response = await fetch(url, { ...init, signal: controller.signal });
		if (!response.ok) return { ok: false, kind: "http", status: response.status };
		const text = await response.text();
		try {
			const data: unknown = JSON.parse(text);
			return { ok: true, data };
		} catch {
			return { ok: false, kind: "invalid-data" };
		}
	} catch {
		return { ok: false, kind: timedOut ? "timeout" : "invalid-data" };
	} finally {
		clearTimeout(timeout);
		signal.removeEventListener("abort", abortFromCaller);
	}
}

function parseClaude(data: unknown): RateWindow[] {
	const root = record(data);
	if (!root) return [];
	const windows: RateWindow[] = [];
	for (const [field, label] of [
		["five_hour", "5h"],
		["seven_day", "Week"],
	] as const) {
		const value = record(root[field]);
		const utilization = finiteNumber(value?.utilization);
		if (utilization === undefined) continue;
		const reset = resetAtMs(value?.resets_at);
		windows.push({
			label,
			usedPercent: clampPercent(utilization),
			...(reset === undefined ? {} : { resetAtMs: reset }),
		});
	}
	return windows;
}

function parseCodex(data: unknown): RateWindow[] {
	const rateLimit = record(record(data)?.rate_limit);
	if (!rateLimit) return [];
	const windows: RateWindow[] = [];
	for (const [field, fallback] of [
		["primary_window", "5h"],
		["secondary_window", "Week"],
	] as const) {
		const value = record(rateLimit[field]);
		const used = finiteNumber(value?.used_percent);
		if (used === undefined) continue;
		const durationSeconds = finiteNumber(value?.limit_window_seconds);
		const reset = resetAtMs(value?.reset_at);
		windows.push({
			label: windowLabel(durationSeconds === undefined ? undefined : durationSeconds * 1_000, fallback),
			usedPercent: clampPercent(used),
			...(reset === undefined ? {} : { resetAtMs: reset }),
		});
	}
	return windows;
}

function parseCopilot(data: unknown): RateWindow[] {
	const root = record(data);
	const snapshots = record(root?.quota_snapshots);
	if (!root || !snapshots) return [];
	const reset = resetAtMs(root.quota_reset_date_utc);
	const windows: RateWindow[] = [];
	for (const [field, label] of [
		["premium_interactions", "Premium"],
		["chat", "Chat"],
	] as const) {
		const value = record(snapshots[field]);
		if (!value || (field === "chat" && value.unlimited === true)) continue;
		const remaining = finiteNumber(value.percent_remaining);
		if (remaining === undefined) continue;
		windows.push({
			label,
			usedPercent: clampPercent(100 - remaining),
			...(reset === undefined ? {} : { resetAtMs: reset }),
		});
	}
	return windows;
}

function parseGemini(data: unknown): RateWindow[] {
	const buckets = record(data)?.buckets;
	if (!Array.isArray(buckets)) return [];
	let proMinimum: number | undefined;
	let flashMinimum: number | undefined;
	for (const item of buckets) {
		const bucket = record(item);
		const model = bucket?.modelId;
		const remaining = finiteNumber(bucket?.remainingFraction);
		if (typeof model !== "string" || remaining === undefined || remaining < 0 || remaining > 1) continue;
		const lower = model.toLowerCase();
		if (lower.includes("pro") && (proMinimum === undefined || remaining < proMinimum)) proMinimum = remaining;
		if (lower.includes("flash") && (flashMinimum === undefined || remaining < flashMinimum)) {
			flashMinimum = remaining;
		}
	}
	const windows: RateWindow[] = [];
	if (proMinimum !== undefined) windows.push({ label: "Pro", usedPercent: (1 - proMinimum) * 100 });
	if (flashMinimum !== undefined) windows.push({ label: "Flash", usedPercent: (1 - flashMinimum) * 100 });
	return windows;
}

function parseMinimax(data: unknown): RateWindow[] {
	const root = record(data);
	if (!root) return [];
	const baseResponse = record(root.base_resp);
	const statusCode = finiteNumber(baseResponse?.status_code);
	if (statusCode !== undefined && statusCode !== 0) return [];
	if (!Array.isArray(root.model_remains)) return [];
	const buckets = root.model_remains.map(record).filter((value): value is Record<string, unknown> => value !== undefined);
	const bucket =
		buckets.find((value) => value.model_name === "general" && finiteNumber(value.current_interval_status) === 1) ??
		buckets.find((value) => value.model_name === "general") ??
		buckets.find((value) => finiteNumber(value.current_interval_status) === 1) ??
		buckets[0];
	if (!bucket) return [];

	const windows: RateWindow[] = [];
	const intervalRemaining = finiteNumber(bucket.current_interval_remaining_percent);
	if (intervalRemaining !== undefined) {
		const start = resetAtMs(bucket.start_time);
		const end = resetAtMs(bucket.end_time);
		windows.push({
			label: windowLabel(start === undefined || end === undefined ? undefined : end - start, "5h"),
			usedPercent: clampPercent(100 - intervalRemaining),
			...(end === undefined ? {} : { resetAtMs: end }),
		});
	}
	const weeklyRemaining = finiteNumber(bucket.current_weekly_remaining_percent);
	if (weeklyRemaining !== undefined) {
		const start = resetAtMs(bucket.weekly_start_time);
		const end = resetAtMs(bucket.weekly_end_time);
		windows.push({
			label: windowLabel(start === undefined || end === undefined ? undefined : end - start, "Week"),
			usedPercent: clampPercent(100 - weeklyRemaining),
			...(end === undefined ? {} : { resetAtMs: end }),
		});
	}
	return windows;
}

function parseKimi(data: unknown): RateWindow[] {
	const root = record(data);
	if (!root) return [];
	const windows: RateWindow[] = [];
	if (Array.isArray(root.limits)) {
		for (const item of root.limits) {
			const limit = record(item);
			const detail = record(limit?.detail);
			const maximum = finiteNumber(detail?.limit);
			const remaining = finiteNumber(detail?.remaining);
			if (maximum === undefined || remaining === undefined || maximum <= 0) continue;
			const window = record(limit?.window);
			const duration = finiteNumber(window?.duration);
			const durationMs = window?.timeUnit === "TIME_UNIT_MINUTE" && duration !== undefined
				? duration * 60_000
				: undefined;
			const reset = resetAtMs(detail?.resetTime);
			windows.push({
				label: windowLabel(durationMs, "5h"),
				usedPercent: clampPercent(((maximum - remaining) / maximum) * 100),
				...(reset === undefined ? {} : { resetAtMs: reset }),
			});
		}
	}
	const weekly = record(root.usage);
	const maximum = finiteNumber(weekly?.limit);
	const remaining = finiteNumber(weekly?.remaining);
	if (maximum !== undefined && remaining !== undefined && maximum > 0) {
		const reset = resetAtMs(weekly?.resetTime);
		windows.push({
			label: "Weekly",
			usedPercent: clampPercent(((maximum - remaining) / maximum) * 100),
			...(reset === undefined ? {} : { resetAtMs: reset }),
		});
	}
	return windows;
}

function parseOpencode(data: unknown, now: number): RateWindow[] {
	const root = record(data);
	if (!root) return [];
	const windows: RateWindow[] = [];
	for (const [field, label] of [
		["rollingUsage", "5h"],
		["weeklyUsage", "Week"],
		["monthlyUsage", "Month"],
	] as const) {
		const value = record(root[field]);
		const used = finiteNumber(value?.usagePercent);
		if (used === undefined) continue;
		const resetSeconds = finiteNumber(value?.resetInSec);
		const reset = resetSeconds === undefined ? undefined : now + resetSeconds * 1_000;
		windows.push({
			label,
			usedPercent: clampPercent(used),
			...(reset === undefined || !Number.isFinite(reset) ? {} : { resetAtMs: reset }),
		});
	}
	return windows;
}

export async function fetchUsage(
	key: UsageProviderKey,
	auth: UsageAuth,
	signal: AbortSignal,
): Promise<UsageResult> {
	let url: string;
	let init: RequestInit;
	switch (key) {
		case "claude":
			url = "https://api.anthropic.com/api/oauth/usage";
			init = { method: "GET", headers: { Authorization: `Bearer ${auth.token}`, "anthropic-beta": "oauth-2025-04-20" } };
			break;
		case "codex": {
			const headers: Record<string, string> = {
				Authorization: `Bearer ${auth.token}`,
				Accept: "application/json",
				"User-Agent": "pi-agent",
			};
			if (auth.accountId) headers["ChatGPT-Account-Id"] = auth.accountId;
			url = "https://chatgpt.com/backend-api/wham/usage";
			init = { method: "GET", headers };
			break;
		}
		case "copilot":
			url = "https://api.github.com/copilot_internal/user";
			init = {
				method: "GET",
				headers: {
					Authorization: `token ${auth.token}`,
					Accept: "application/json",
					"Editor-Version": "vscode/1.96.2",
					"User-Agent": "GitHubCopilotChat/0.26.7",
					"X-Github-Api-Version": "2025-04-01",
				},
			};
			break;
		case "gemini":
			url = "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota";
			init = {
				method: "POST",
				headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
				body: "{}",
			};
			break;
		case "minimax":
		case "minimax-cn":
			url = key === "minimax-cn"
				? "https://api.minimaxi.com/v1/token_plan/remains"
				: "https://api.minimax.io/v1/token_plan/remains";
			init = { method: "GET", headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" } };
			break;
		case "kimi-coding":
			url = "https://api.kimi.com/coding/v1/usages";
			init = { method: "GET", headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" } };
			break;
		case "opencode-go":
			url = "https://opencode.ai/zen/go/v1/usage";
			init = { method: "GET", headers: { Authorization: `Bearer ${auth.token}` } };
			break;
	}

	const response = await fetchJson(url, init, signal);
	if (!response.ok) return response;
	const now = Date.now();
	let windows: RateWindow[];
	switch (key) {
		case "claude": windows = parseClaude(response.data); break;
		case "codex": windows = parseCodex(response.data); break;
		case "copilot": windows = parseCopilot(response.data); break;
		case "gemini": windows = parseGemini(response.data); break;
		case "minimax":
		case "minimax-cn": windows = parseMinimax(response.data); break;
		case "kimi-coding": windows = parseKimi(response.data); break;
		case "opencode-go": windows = parseOpencode(response.data, now); break;
	}
	if (windows.length === 0) return { ok: false, kind: "invalid-data" };
	const snapshot: UsageSnapshot = {
		key,
		providerLabel: PROVIDER_LABELS[key],
		windows,
		fetchedAtMs: now,
	};
	return { ok: true, snapshot };
}
