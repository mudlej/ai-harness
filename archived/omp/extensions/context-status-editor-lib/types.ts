import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { OAuthAccountIdentity, Provider } from "@oh-my-pi/pi-ai";
import type { TUI } from "@oh-my-pi/pi-tui";

export type QuotaWindow = {
	kind: "5h" | "7d" | "monthly";
	label: "5h" | "Week" | "Month";
	usedPercent: number;
	resetsAt?: number;
};

export type QuotaSnapshot = {
	contextKey: string;
	provider: Provider;
	tier?: string;
	windows: QuotaWindow[];
	fetchedAt: number;
};

export type GitState = {
	branch: string | null;
	detachedOid: string | null;
	dirty: boolean;
	ahead: number;
	behind: number;
};

export type UsageContext = {
	contextKey: string;
	provider: Provider | null;
	modelId: string | null;
	identity: OAuthAccountIdentity | undefined;
};

export type ManagedTimer = Timer;

export type SessionState = {
	epoch: number;
	disposed: boolean;
	ctx: ExtensionContext | null;
	timerCtx: ExtensionContext | null;
	tui: TUI | null;
	ownsEditor: boolean;
	ownsWidget: boolean;

	quotaContext: UsageContext | null;
	latestQuota: QuotaSnapshot | null;
	quotaGeneration: number;
	quotaController: AbortController | null;
	quotaRefreshScheduled: boolean;
	quotaRefreshTimer: ManagedTimer | null;
	quotaTimeout: ManagedTimer | null;
	quotaInterval: ManagedTimer | null;
	quotaClockInterval: ManagedTimer | null;

	gitState: GitState | null;
	gitController: AbortController | null;
	gitInFlight: boolean;
	gitPending: boolean;
	gitInterval: ManagedTimer | null;
};
