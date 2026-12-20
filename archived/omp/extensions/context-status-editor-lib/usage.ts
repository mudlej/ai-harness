/*
 * Account and model/window selection adapted from OMP v18.0.3:
 * packages/coding-agent/src/modes/components/status-line/component.ts and
 * packages/coding-agent/src/slash-commands/helpers/active-oauth-account.ts.
 * Copyright (c) OMP contributors, MIT; see OMP_V18_LICENSE.
 */

import { settings, type ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { OAuthAccountIdentity, Provider, UsageLimit, UsageReport } from "@oh-my-pi/pi-ai";
import type { QuotaSnapshot, QuotaWindow, UsageContext } from "./types.ts";

type UsageWindowCandidate = {
	id?: string;
	windowClass: QuotaWindow["kind"];
	fraction: number;
	resetsAt?: number;
};

type UsageScopeGroup = {
	priority: number;
	tier?: string;
	candidates: UsageWindowCandidate[];
};

function normalizeScopeValue(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : undefined;
}

function matchesActiveAccount(
	report: UsageReport,
	limit: UsageLimit,
	identity: OAuthAccountIdentity | undefined,
): boolean {
	if (!identity) return false;
	const metadata = report.metadata ?? {};
	const activeAccountId = normalizeScopeValue(identity.accountId);
	const activeEmail = normalizeScopeValue(identity.email);
	const activeProjectId = normalizeScopeValue(identity.projectId);
	const activeOrgId = normalizeScopeValue(identity.orgId);
	const reportOrgId = normalizeScopeValue(metadata.orgId);

	if (activeOrgId || reportOrgId) {
		if (activeOrgId !== reportOrgId) return false;
		if (!activeAccountId && !activeEmail && !activeProjectId) return true;
	}
	if (activeAccountId) {
		const reportAccountId =
			normalizeScopeValue(metadata.accountId) ?? normalizeScopeValue(metadata.account_id);
		if (reportAccountId === activeAccountId) return true;
		if (normalizeScopeValue(limit.scope.accountId) === activeAccountId) return true;
	}
	if (activeEmail && normalizeScopeValue(metadata.email) === activeEmail) return true;
	if (activeProjectId) {
		if (normalizeScopeValue(metadata.projectId) === activeProjectId) return true;
		if (normalizeScopeValue(limit.scope.projectId) === activeProjectId) return true;
	}
	return false;
}

function cursorMonthlyPriority(limitId: unknown): number {
	if (limitId === "cursor:usd:individual-auto") return 0;
	if (limitId === "cursor:usd:individual-plan" || limitId === "cursor:usd:individual-overall") {
		return 1;
	}
	if (typeof limitId === "string" && limitId.startsWith("cursor:usd:individual-")) return 2;
	return 3;
}

export function getUsageContext(ctx: ExtensionContext): UsageContext {
	const model = ctx.models.current();
	const provider = (model?.provider as Provider | undefined) ?? null;
	const identity = provider
		? ctx.modelRegistry.authStorage.getOAuthAccountIdentity(
				provider,
				ctx.sessionManager.getSessionId(),
			)
		: undefined;
	const contextKey = [
		provider ?? "",
		identity?.accountId ?? "",
		identity?.email ?? "",
		identity?.projectId ?? "",
		identity?.orgId ?? "",
		model?.id ?? "",
	].join("\0");
	return { contextKey, provider, modelId: model?.id ?? null, identity };
}

export function selectActiveQuota(reports: unknown, context: UsageContext): QuotaSnapshot | null {
	if (!Array.isArray(reports) || !context.provider || !context.modelId) return null;
	const activeModelId = normalizeScopeValue(context.modelId);
	const scopeGroups = new Map<string, UsageScopeGroup>();

	for (const reportValue of reports) {
		if (!reportValue || typeof reportValue !== "object") continue;
		const provider = "provider" in reportValue ? reportValue.provider : undefined;
		if (provider !== context.provider) continue;
		const limits = "limits" in reportValue ? reportValue.limits : undefined;
		if (!Array.isArray(limits)) continue;
		const report = reportValue as UsageReport;

		for (const limitValue of limits) {
			if (
				!limitValue ||
				typeof limitValue !== "object" ||
				!("scope" in limitValue) ||
				!limitValue.scope ||
				typeof limitValue.scope !== "object" ||
				!("amount" in limitValue) ||
				!limitValue.amount ||
				typeof limitValue.amount !== "object"
			) {
				continue;
			}

			const limit = limitValue as UsageLimit;
			if (context.identity && !matchesActiveAccount(report, limit, context.identity)) continue;
			const fraction = "usedFraction" in limitValue.amount ? limitValue.amount.usedFraction : undefined;
			if (typeof fraction !== "number" || !Number.isFinite(fraction)) continue;

			const scope = limitValue.scope;
			const windowValue =
				"window" in limitValue && limitValue.window && typeof limitValue.window === "object"
					? limitValue.window
					: undefined;
			const windowId = "windowId" in scope ? scope.windowId : undefined;
			const durationValue = windowValue && "durationMs" in windowValue ? windowValue.durationMs : undefined;
			const durationMs =
				typeof durationValue === "number" && Number.isFinite(durationValue)
					? durationValue
					: undefined;
			const subscriptionWindow =
				windowId === "5h" || windowId === "7d"
					? windowId
					: durationMs !== undefined && Math.abs(durationMs - 5 * 3_600_000) <= 60_000
						? "5h"
						: durationMs !== undefined && Math.abs(durationMs - 7 * 86_400_000) <= 60_000
							? "7d"
							: undefined;
			const windowClass =
				subscriptionWindow ??
				((context.provider === "cursor" || context.provider === "opencode-go") &&
				(windowId === "monthly" || windowId === "30d")
					? "monthly"
					: undefined);
			if (!windowClass) continue;

			const modelId = normalizeScopeValue("modelId" in scope ? scope.modelId : undefined);
			if (modelId && modelId !== activeModelId) continue;
			const rawTier = "tier" in scope ? scope.tier : undefined;
			const tier = typeof rawTier === "string" && rawTier.trim() ? rawTier.trim() : undefined;
			const normalizedTier = normalizeScopeValue(tier);
			const scopeKey = `${modelId ?? ""}\0${normalizedTier ?? ""}`;
			const priority = modelId ? (normalizedTier ? 1 : 0) : normalizedTier ? 3 : 2;
			const id = "id" in limitValue && typeof limitValue.id === "string" ? limitValue.id : undefined;
			const resetValue = windowValue && "resetsAt" in windowValue ? windowValue.resetsAt : undefined;
			const candidate: UsageWindowCandidate = {
				id,
				windowClass,
				fraction,
				resetsAt:
					typeof resetValue === "number" && Number.isFinite(resetValue) ? resetValue : undefined,
			};
			const group = scopeGroups.get(scopeKey);
			if (group) group.candidates.push(candidate);
			else scopeGroups.set(scopeKey, { priority, tier, candidates: [candidate] });
		}
	}

	let selectedGroup: UsageScopeGroup | undefined;
	for (const group of scopeGroups.values()) {
		if (!selectedGroup || group.priority < selectedGroup.priority) selectedGroup = group;
	}
	if (!selectedGroup) return null;

	let fiveHour: UsageWindowCandidate | undefined;
	let sevenDay: UsageWindowCandidate | undefined;
	let monthly: UsageWindowCandidate | undefined;
	let monthlyPriority = Number.POSITIVE_INFINITY;
	for (const candidate of selectedGroup.candidates) {
		if (candidate.windowClass === "5h" && !fiveHour) fiveHour = candidate;
		if (candidate.windowClass === "7d" && !sevenDay) sevenDay = candidate;
		if (candidate.windowClass === "monthly") {
			const priority = cursorMonthlyPriority(candidate.id);
			if (priority < monthlyPriority) {
				monthly = candidate;
				monthlyPriority = priority;
			}
		}
	}

	const windows: QuotaWindow[] = [];
	if (fiveHour) {
		windows.push({
			kind: "5h",
			label: "5h",
			usedPercent: fiveHour.fraction * 100,
			resetsAt: fiveHour.resetsAt,
		});
	}
	if (sevenDay) {
		windows.push({
			kind: "7d",
			label: "Week",
			usedPercent: sevenDay.fraction * 100,
			resetsAt: sevenDay.resetsAt,
		});
	}
	if (monthly) {
		windows.push({
			kind: "monthly",
			label: "Month",
			usedPercent: monthly.fraction * 100,
			resetsAt: monthly.resetsAt,
		});
	}
	if (windows.length === 0) return null;
	return {
		contextKey: context.contextKey,
		provider: context.provider,
		tier: selectedGroup.tier,
		windows,
		fetchedAt: Date.now(),
	};
}

export async function fetchActiveQuota(
	ctx: ExtensionContext,
	expectedContext: UsageContext,
	signal: AbortSignal,
): Promise<QuotaSnapshot | null> {
	if (!expectedContext.provider || !expectedContext.modelId) return null;
	const reports = await ctx.modelRegistry.authStorage.fetchUsageReports({
		baseUrlResolver: provider => {
			if (provider === "google-antigravity") {
				const endpoint = settings.get("providers.antigravityEndpoint");
				if (endpoint === "sandbox") return "https://daily-cloudcode-pa.sandbox.googleapis.com";
				if (endpoint === "production") return "https://daily-cloudcode-pa.googleapis.com";
			}
			return ctx.modelRegistry.getProviderBaseUrl?.(provider);
		},
		signal,
	});
	return selectActiveQuota(reports, expectedContext);
}
