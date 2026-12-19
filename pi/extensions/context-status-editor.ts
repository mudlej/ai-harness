import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	CustomEditor,
	type ExtensionAPI,
	type ExtensionContext,
	type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import type { EditorTheme, TUI } from "@earendil-works/pi-tui";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { detectUsageProvider, resolveUsageAuth } from "./context-status-editor-lib/auth.ts";
import { renderGitFooter, renderInlineUsage } from "./context-status-editor-lib/footer.ts";
import { requestGitRefresh } from "./context-status-editor-lib/git.ts";
import type { SessionState, UsageProviderKey } from "./context-status-editor-lib/types.ts";
import { fetchUsage } from "./context-status-editor-lib/usage.ts";

const DEFAULT_RESERVE_TOKENS = 16_384;

type CompactionSettings = {
	enabled: boolean;
	reserveTokens: number;
};

type ContextDisplay = {
	usage: string;
	compaction: string;
	percent: number | null;
};

type SettingsFile = {
	compaction?: {
		enabled?: boolean;
		reserveTokens?: number;
	};
};

function readSettings(path: string): SettingsFile | undefined {
	if (!existsSync(path)) return undefined;
	try {
		return JSON.parse(readFileSync(path, "utf8")) as SettingsFile;
	} catch {
		return undefined;
	}
}

function getCompactionSettings(cwd: string): CompactionSettings {
	const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
	const global = readSettings(join(agentDir, "settings.json"))?.compaction;
	const project = readSettings(join(cwd, ".pi", "settings.json"))?.compaction;
	return {
		enabled: project?.enabled ?? global?.enabled ?? true,
		reserveTokens: project?.reserveTokens ?? global?.reserveTokens ?? DEFAULT_RESERVE_TOKENS,
	};
}

function formatTokens(tokens: number): string {
	if (tokens < 1_000) return String(Math.round(tokens));
	if (tokens < 1_000_000) {
		const thousands = tokens / 1_000;
		return `${thousands >= 10 ? Math.round(thousands) : thousands.toFixed(1)}K`;
	}
	const millions = tokens / 1_000_000;
	return `${millions >= 10 ? Math.round(millions) : millions.toFixed(1)}M`;
}

function formatLocation(cwd: string): string {
	const home = homedir();
	return cwd === home ? "~" : cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
}

function formatContext(ctx: ExtensionContext, compaction: CompactionSettings): ContextDisplay {
	const usage = ctx.getContextUsage();
	const window = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (!window) {
		return {
			usage: "?/? (?%)",
			compaction: compaction.enabled ? "Auto @?" : "Auto off",
			percent: null,
		};
	}

	const used = usage?.tokens === null || usage?.tokens === undefined ? "?" : formatTokens(usage.tokens);
	const percentLabel =
		usage?.percent === null || usage?.percent === undefined ? "?" : usage.percent.toFixed(1);
	return {
		usage: `${used}/${formatTokens(window)} (${percentLabel}%)`,
		compaction: compaction.enabled
			? `Auto @${formatTokens(Math.max(0, window - compaction.reserveTokens))}`
			: "Auto off",
		percent: usage?.percent ?? null,
	};
}

function fitBorder(
	left: string,
	right: string,
	width: number,
	border: (text: string) => string,
	fill: (text: string) => string = border,
): string {
	if (width <= 0) return "";
	if (width === 1) return border("─");

	let leftText = left;
	let rightText = right;
	const fixedWidth = 2;
	const minimumGap = 3;

	while (
		fixedWidth + visibleWidth(leftText) + visibleWidth(rightText) + minimumGap > width &&
		visibleWidth(rightText) > 0
	) {
		rightText = truncateToWidth(rightText, Math.max(0, visibleWidth(rightText) - 1), "");
	}
	while (
		fixedWidth + visibleWidth(leftText) + visibleWidth(rightText) + minimumGap > width &&
		visibleWidth(leftText) > 0
	) {
		leftText = truncateToWidth(leftText, Math.max(0, visibleWidth(leftText) - 1), "");
	}

	const gap = Math.max(0, width - fixedWidth - visibleWidth(leftText) - visibleWidth(rightText));
	return `${border("─")}${leftText}${fill("─".repeat(gap))}${rightText}${border("─")}`;
}

const USAGE_REFRESH_MS = 5 * 60 * 1_000;
const CLOCK_REFRESH_MS = 60 * 1_000;

export default function contextStatusEditor(pi: ExtensionAPI): void {
	let currentSession: SessionState | undefined;
	let epochCounter = 0;

	const disposeSession = (expected?: SessionState) => {
		const state = currentSession;
		if (!state || (expected && state !== expected)) return;
		currentSession = undefined;
		state.disposed = true;
		state.epoch = ++epochCounter;
		if (state.usageInterval) clearInterval(state.usageInterval);
		if (state.clockInterval) clearInterval(state.clockInterval);
		state.usageInterval = null;
		state.clockInterval = null;
		state.usageController?.abort();
		state.gitController?.abort();
		state.usageController = null;
		state.gitController = null;
		state.gitPending = false;
		state.gitInFlight = false;
		const unsubscribe = state.branchUnsubscribe;
		state.branchUnsubscribe = null;
		unsubscribe?.();
		state.tui = null;
		state.ctx = null;
		state.activeModel = null;
		state.activeProvider = null;
		state.latestUsage = null;
		state.gitState = null;
		state.usageCache.clear();
	};

	const syncClockInterval = (state: SessionState) => {
		if (state.clockInterval) {
			clearInterval(state.clockInterval);
			state.clockInterval = null;
		}
		if (!state.latestUsage?.windows.some((window) => window.resetAtMs !== undefined)) return;
		state.clockInterval = setInterval(() => {
			if (!state.disposed) state.tui?.requestRender();
		}, CLOCK_REFRESH_MS);
	};

	const isCurrentUsageRequest = (
		state: SessionState,
		epoch: number,
		provider: UsageProviderKey,
		generation: number,
		controller: AbortController,
	) =>
		!state.disposed &&
		state.epoch === epoch &&
		state.activeProvider === provider &&
		state.usageGeneration === generation &&
		state.usageController === controller;

	const refreshUsage = async (state: SessionState) => {
		const ctx = state.ctx;
		const provider = state.activeProvider;
		const model = state.activeModel;
		if (state.disposed || !ctx || !provider || !model) return;
		state.usageController?.abort();
		const controller = new AbortController();
		state.usageController = controller;
		const generation = ++state.usageGeneration;
		const epoch = state.epoch;

		const auth = await resolveUsageAuth(ctx, model, provider, controller.signal);
		if (!isCurrentUsageRequest(state, epoch, provider, generation, controller)) return;
		if (!auth.ok) {
			state.usageController = null;
			return;
		}
		const result = await fetchUsage(provider, auth.auth, controller.signal);
		if (!isCurrentUsageRequest(state, epoch, provider, generation, controller)) return;
		state.usageController = null;
		if (!result.ok) return;
		state.usageCache.set(provider, result.snapshot);
		state.latestUsage = result.snapshot;
		syncClockInterval(state);
		state.tui?.requestRender();
	};

	const selectUsageModel = (
		state: SessionState,
		model: NonNullable<ExtensionContext["model"]> | undefined,
	) => {
		const ctx = state.ctx;
		state.usageGeneration++;
		state.usageController?.abort();
		state.usageController = null;
		if (state.usageInterval) clearInterval(state.usageInterval);
		if (state.clockInterval) clearInterval(state.clockInterval);
		state.usageInterval = null;
		state.clockInterval = null;
		state.activeModel = model ?? null;
		const provider = model ? detectUsageProvider(model.provider) : null;
		if (
			!ctx ||
			!model ||
			!provider ||
			(provider === "claude" && !ctx.modelRegistry.isUsingOAuth(model))
		) {
			state.activeProvider = null;
			state.latestUsage = null;
			state.tui?.requestRender();
			return;
		}

		state.activeProvider = provider;
		state.latestUsage = state.usageCache.get(provider) ?? null;
		syncClockInterval(state);
		state.tui?.requestRender();
		void refreshUsage(state);
		state.usageInterval = setInterval(() => {
			if (!state.disposed) void refreshUsage(state);
		}, USAGE_REFRESH_MS);
	};

	pi.registerCommand("exit", {
		description: "Exit Pi cleanly",
		handler: async (_args, ctx) => {
			ctx.shutdown();
		},
	});

	pi.on("session_start", (_event, ctx) => {
		disposeSession();
		const state: SessionState = {
			epoch: ++epochCounter,
			disposed: false,
			ctx,
			tui: null,
			activeProvider: null,
			activeModel: null,
			usageCache: new Map(),
			latestUsage: null,
			usageGeneration: 0,
			usageController: null,
			usageInterval: null,
			clockInterval: null,
			gitState: null,
			gitController: null,
			gitInFlight: false,
			gitPending: false,
			branchUnsubscribe: null,
		};
		currentSession = state;
		const compaction = getCompactionSettings(ctx.cwd);

		ctx.ui.setWorkingVisible(false);
		ctx.ui.setFooter((footerTui, theme, footerData) => {
			if (state.disposed) {
				return { render: () => [], invalidate: () => {} };
			}
			state.tui = footerTui;
			state.branchUnsubscribe = footerData.onBranchChange(() => requestGitRefresh(pi, state));
			requestGitRefresh(pi, state);
			return {
				render: (width: number) => renderGitFooter(state.gitState, width, theme),
				invalidate: () => {},
				dispose: () => disposeSession(state),
			};
		});

		class ContextStatusEditor extends CustomEditor {
			constructor(editorTui: TUI, theme: EditorTheme, keybindings: KeybindingsManager) {
				super(editorTui, theme, keybindings, { paddingX: 0 });
			}

			render(width: number): string[] {
				const lines = super.render(width);
				if (lines.length < 2) return lines;

				const theme = ctx.ui.theme;
				const model = (ctx.model?.name ?? ctx.model?.id ?? "No model").replace(/\s+/g, "-");
				const thinking = pi.getThinkingLevel();
				const location = formatLocation(ctx.cwd);
				const context = formatContext(ctx, compaction);
				const contextColor =
					context.percent === null
						? "muted"
						: context.percent >= 90
							? "error"
							: context.percent >= 70
								? "warning"
								: "success";
				const separator = theme.fg("dim", " | ");
				const baseLeft = ` ${theme.fg("accent", theme.bold(model))}${separator}${theme.fg(contextColor, thinking)}${separator}${theme.fg("text", location)}${separator}${theme.fg(contextColor, context.usage)}${separator}${theme.fg("accent", context.compaction)}`;
				const sessionName = pi.getSessionName();
				const right = sessionName
					? ` ${theme.fg("accent", theme.bold(sessionName))} `
					: "";
				const inlineUsageWidth =
					width -
					2 -
					visibleWidth(`${baseLeft} `) -
					visibleWidth(right) -
					3 -
					visibleWidth(separator);
				const inlineUsage = renderInlineUsage(state.latestUsage, inlineUsageWidth, theme);
				const left = inlineUsage ? `${baseLeft}${separator}${inlineUsage} ` : `${baseLeft} `;
				const border = (text: string) => theme.fg("borderAccent", text);
				lines[0] = fitBorder(left, right, width, border);
				lines[lines.length - 1] = border("─".repeat(width));
				return lines;
			}
		}

		ctx.ui.setEditorComponent(
			(editorTui, theme, keybindings) => new ContextStatusEditor(editorTui, theme, keybindings),
		);
		selectUsageModel(state, ctx.model);
	});

	pi.on("model_select", (event) => {
		const state = currentSession;
		if (state && !state.disposed) selectUsageModel(state, event.model);
	});

	pi.on("turn_end", () => {
		const state = currentSession;
		if (state && !state.disposed) requestGitRefresh(pi, state);
	});

	pi.on("session_shutdown", () => {
		disposeSession();
	});
}
