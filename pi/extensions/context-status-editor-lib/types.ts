import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

export type UsageProviderKey =
	| "claude"
	| "codex"
	| "copilot"
	| "gemini"
	| "minimax"
	| "minimax-cn"
	| "kimi-coding"
	| "opencode-go";

export type RateWindow = {
	label: string;
	usedPercent: number;
	resetAtMs?: number;
};

export type UsageSnapshot = {
	key: UsageProviderKey;
	providerLabel: string;
	windows: RateWindow[];
	fetchedAtMs: number;
};

export type UsageFailureKind = "no-auth" | "http" | "timeout" | "invalid-data" | "unsupported";

export type UsageResult =
	| { ok: true; snapshot: UsageSnapshot }
	| { ok: false; kind: UsageFailureKind; status?: number };

export type UsageAuth = {
	token: string;
	accountId?: string;
};

export type UsageAuthResult =
	| { ok: true; auth: UsageAuth }
	| { ok: false; kind: "no-auth" | "unsupported" };

export type GitState = {
	branch: string | null;
	detachedOid: string | null;
	dirty: boolean;
	ahead: number;
	behind: number;
};

export type SessionState = {
	epoch: number;
	disposed: boolean;
	ctx: ExtensionContext | null;
	tui: TUI | null;
	activeProvider: UsageProviderKey | null;
	activeModel: NonNullable<ExtensionContext["model"]> | null;
	usageCache: Map<UsageProviderKey, UsageSnapshot>;
	latestUsage: UsageSnapshot | null;
	usageGeneration: number;
	usageController: AbortController | null;
	usageInterval: NodeJS.Timeout | null;
	clockInterval: NodeJS.Timeout | null;
	gitState: GitState | null;
	gitController: AbortController | null;
	gitInFlight: boolean;
	gitPending: boolean;
	branchUnsubscribe: (() => void) | null;
};
