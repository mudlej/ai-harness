import {
	CustomEditor,
	settings,
	type ExtensionAPI,
	type ExtensionContext,
	type KeybindingsManager,
} from "@oh-my-pi/pi-coding-agent";
import {
	resolveThresholdTokens,
	type CompactionSettings,
} from "@oh-my-pi/pi-agent-core/compaction";
import type { EditorTheme, TUI } from "@oh-my-pi/pi-tui";
import { visibleWidth } from "@oh-my-pi/pi-tui";
import { loadGitState } from "./context-status-editor-lib/git.ts";
import {
	fitBorder,
	formatLocation,
	formatTokens,
	renderGitWidget,
	renderInlineUsage,
} from "./context-status-editor-lib/render.ts";
import type {
	ManagedTimer,
	SessionState,
	UsageContext,
} from "./context-status-editor-lib/types.ts";
import { fetchActiveQuota, getUsageContext } from "./context-status-editor-lib/usage.ts";

const GIT_WIDGET_KEY = "context-status.git";
const QUOTA_REFRESH_MS = 5 * 60_000;
const QUOTA_TIMEOUT_MS = 2_000;
const QUOTA_CLOCK_MS = 60_000;
const GIT_REFRESH_MS = 5_000;

type ContextDisplay = {
	usage: string;
	compaction: string;
	percent: number | null;
};

function formatContext(ctx: ExtensionContext): ContextDisplay {
	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.models.current()?.contextWindow;
	const compaction = settings.getGroup("compaction") as CompactionSettings;
	const compactionEnabled = compaction.enabled !== false && compaction.strategy !== "off";
	if (!contextWindow) {
		return {
			usage: "?/? (?%)",
			compaction: compactionEnabled ? "Auto @?" : "Auto off",
			percent: null,
		};
	}

	const used = usage?.tokens === undefined ? "?" : formatTokens(usage.tokens);
	const percent = usage?.percent;
	const percentLabel = percent === undefined ? "?" : percent.toFixed(1);
	return {
		usage: `${used}/${formatTokens(contextWindow)} (${percentLabel}%)`,
		compaction: compactionEnabled
			? `Auto @${formatTokens(resolveThresholdTokens(contextWindow, compaction))}`
			: "Auto off",
		percent: percent ?? null,
	};
}

export default function contextStatusEditor(pi: ExtensionAPI): void {
	let currentSession: SessionState | undefined;
	let epochCounter = 0;

	const requestRender = (state: SessionState): void => {
		if (!state.disposed) state.tui?.requestRender();
	};

	const clearQuotaClock = (state: SessionState): void => {
		const timerCtx = state.timerCtx;
		if (timerCtx && state.quotaClockInterval) timerCtx.clearTimer(state.quotaClockInterval);
		state.quotaClockInterval = null;
	};

	const syncQuotaClock = (state: SessionState): void => {
		clearQuotaClock(state);
		const timerCtx = state.timerCtx;
		if (
			!timerCtx ||
			state.disposed ||
			!state.latestQuota?.windows.some(window => window.resetsAt !== undefined)
		) {
			return;
		}
		state.quotaClockInterval = timerCtx.setInterval(() => requestRender(state), QUOTA_CLOCK_MS);
	};

	const disposeSession = (expected?: SessionState): void => {
		const state = currentSession;
		if (!state || (expected && state !== expected)) return;
		const ctx = state.ctx;
		const timerCtx = state.timerCtx;
		const ownsCurrentSession = currentSession === state;
		state.disposed = true;
		state.epoch = ++epochCounter;
		state.quotaGeneration++;
		state.quotaController?.abort();
		state.gitController?.abort();
		state.quotaController = null;
		state.gitController = null;

		if (timerCtx) {
			for (const timer of [
				state.quotaRefreshTimer,
				state.quotaTimeout,
				state.quotaInterval,
				state.quotaClockInterval,
				state.gitInterval,
			]) {
				if (timer) timerCtx.clearTimer(timer);
			}
		}
		if (ctx) {
			if (ownsCurrentSession && state.ownsWidget) ctx.ui.setWidget(GIT_WIDGET_KEY, undefined);
			if (ownsCurrentSession && state.ownsEditor) ctx.ui.setEditorComponent(undefined);
		}

		state.quotaRefreshScheduled = false;
		state.quotaRefreshTimer = null;
		state.quotaTimeout = null;
		state.quotaInterval = null;
		state.quotaClockInterval = null;
		state.gitInterval = null;
		state.gitInFlight = false;
		state.gitPending = false;
		state.ownsEditor = false;
		state.ownsWidget = false;
		state.quotaContext = null;
		state.latestQuota = null;
		state.gitState = null;
		state.tui = null;
		state.ctx = null;
		state.timerCtx = null;
		if (currentSession === state) currentSession = undefined;
	};

	const isCurrentQuotaRequest = (
		state: SessionState,
		ctx: ExtensionContext,
		expectedContext: UsageContext,
		epoch: number,
		generation: number,
		controller: AbortController,
	): boolean =>
		!state.disposed &&
		state.ctx === ctx &&
		state.epoch === epoch &&
		state.quotaContext?.contextKey === expectedContext.contextKey &&
		state.quotaGeneration === generation &&
		state.quotaController === controller;

	const runQuotaRefresh = async (
		state: SessionState,
		expectedContext: UsageContext,
	): Promise<void> => {
		const ctx = state.ctx;
		const timerCtx = state.timerCtx;
		if (
			state.disposed ||
			!ctx ||
			!timerCtx ||
			!expectedContext.provider ||
			!expectedContext.modelId
		) {
			return;
		}
		state.quotaController?.abort();
		if (state.quotaTimeout) timerCtx.clearTimer(state.quotaTimeout);
		const controller = new AbortController();
		const generation = ++state.quotaGeneration;
		const epoch = state.epoch;
		state.quotaController = controller;
		let timeout: ManagedTimer;
		timeout = timerCtx.setTimeout(() => controller.abort(), QUOTA_TIMEOUT_MS);
		state.quotaTimeout = timeout;

		try {
			const quota = await fetchActiveQuota(ctx, expectedContext, controller.signal);
			if (!isCurrentQuotaRequest(state, ctx, expectedContext, epoch, generation, controller)) return;
			state.latestQuota = quota;
			syncQuotaClock(state);
			requestRender(state);
		} catch {
			// Keep the last good snapshot for this exact identity/model context.
		} finally {
			if (state.quotaTimeout === timeout) {
				timerCtx.clearTimer(timeout);
				state.quotaTimeout = null;
			}
			if (state.quotaController === controller) state.quotaController = null;
		}
	};

	const scheduleQuotaRefresh = (state: SessionState): void => {
		const ctx = state.ctx;
		const timerCtx = state.timerCtx;
		if (state.disposed || !ctx || !timerCtx || state.quotaRefreshScheduled) return;
		const expectedContext = state.quotaContext;
		if (!expectedContext?.provider || !expectedContext.modelId) return;
		state.quotaRefreshScheduled = true;
		let timer: ManagedTimer;
		timer = timerCtx.setTimeout(() => {
			if (state.quotaRefreshTimer === timer) state.quotaRefreshTimer = null;
			state.quotaRefreshScheduled = false;
			if (
				state.disposed ||
				state.ctx !== ctx ||
				state.quotaContext?.contextKey !== expectedContext.contextKey
			) {
				return;
			}
			void runQuotaRefresh(state, expectedContext);
		}, 0);
		state.quotaRefreshTimer = timer;
	};

	const syncUsageContext = (state: SessionState): void => {
		const ctx = state.ctx;
		const timerCtx = state.timerCtx;
		if (state.disposed || !ctx || !timerCtx) return;
		const nextContext = getUsageContext(ctx);
		if (state.quotaContext?.contextKey === nextContext.contextKey) return;
		state.quotaGeneration++;
		state.quotaController?.abort();
		state.quotaController = null;
		if (state.quotaTimeout) timerCtx.clearTimer(state.quotaTimeout);
		state.quotaTimeout = null;
		if (state.quotaRefreshTimer) timerCtx.clearTimer(state.quotaRefreshTimer);
		state.quotaRefreshTimer = null;
		state.quotaRefreshScheduled = false;
		state.quotaContext = nextContext;
		state.latestQuota = null;
		clearQuotaClock(state);
		scheduleQuotaRefresh(state);
		requestRender(state);
	};

	const runGitRefresh = async (state: SessionState): Promise<void> => {
		const ctx = state.ctx;
		if (state.disposed || !ctx) {
			state.gitInFlight = false;
			return;
		}
		const epoch = state.epoch;
		const cwd = ctx.cwd;
		const controller = new AbortController();
		state.gitController = controller;
		const gitState = await loadGitState(pi, cwd, controller.signal);
		if (
			!state.disposed &&
			state.epoch === epoch &&
			state.ctx?.cwd === cwd &&
			state.gitController === controller
		) {
			state.gitState = gitState;
			requestRender(state);
		}
		if (state.gitController === controller) state.gitController = null;
		state.gitInFlight = false;
		if (!state.disposed && state.gitPending) {
			state.gitPending = false;
			requestGitRefresh(state);
		}
	};

	function requestGitRefresh(state: SessionState): void {
		if (state.disposed) return;
		if (state.gitInFlight) {
			state.gitPending = true;
			return;
		}
		state.gitInFlight = true;
		void runGitRefresh(state);
	}

	const invalidateUsageContext = (state: SessionState): void => {
		const timerCtx = state.timerCtx;
		state.quotaGeneration++;
		state.quotaController?.abort();
		state.quotaController = null;
		if (timerCtx && state.quotaTimeout) timerCtx.clearTimer(state.quotaTimeout);
		if (timerCtx && state.quotaRefreshTimer) timerCtx.clearTimer(state.quotaRefreshTimer);
		state.quotaTimeout = null;
		state.quotaRefreshTimer = null;
		state.quotaRefreshScheduled = false;
		state.quotaContext = null;
		state.latestQuota = null;
		clearQuotaClock(state);
	};

	const adoptSessionContext = (ctx: ExtensionContext): void => {
		const state = currentSession;
		if (!state || state.disposed || ctx.mode !== "tui") return;
		state.epoch = ++epochCounter;
		state.ctx = ctx;
		invalidateUsageContext(state);
		state.gitController?.abort();
		state.gitState = null;
		syncUsageContext(state);
		requestGitRefresh(state);
		requestRender(state);
	};

	const installSession = (ctx: ExtensionContext): void => {
		if (ctx.mode !== "tui") return;
		disposeSession();
		const state: SessionState = {
			epoch: ++epochCounter,
			disposed: false,
			ctx,
			timerCtx: ctx,
			tui: null,
			ownsEditor: false,
			ownsWidget: false,
			quotaContext: null,
			latestQuota: null,
			quotaGeneration: 0,
			quotaController: null,
			quotaRefreshScheduled: false,
			quotaRefreshTimer: null,
			quotaTimeout: null,
			quotaInterval: null,
			quotaClockInterval: null,
			gitState: null,
			gitController: null,
			gitInFlight: false,
			gitPending: false,
			gitInterval: null,
		};
		currentSession = state;

		class ContextStatusEditor extends CustomEditor {
			readonly #topLeft: string;
			readonly #bottomLeft: string;
			readonly #bottomRight: string;

			constructor(editorTui: TUI, editorTheme: EditorTheme, keybindings: KeybindingsManager) {
				super(editorTui, editorTheme, keybindings);
				state.tui = editorTui;
				this.#topLeft = editorTheme.symbols.boxRound.topLeft;
				this.#bottomLeft = `${editorTheme.symbols.boxRound.bottomLeft}${editorTheme.symbols.boxRound.horizontal}`;
				this.#bottomRight = `${editorTheme.symbols.boxRound.horizontal}${editorTheme.symbols.boxRound.bottomRight}`;
			}

			render(width: number): string[] {
				const liveCtx = state.ctx;
				if (!liveCtx || state.disposed) return [...super.render(width)];
				this.borderColor = text => liveCtx.ui.theme.fg("borderAccent", text);
				const lines = [...super.render(width)];
				if (!lines[0]?.includes(this.#topLeft)) return lines;

				syncUsageContext(state);
				const theme = liveCtx.ui.theme;
				const activeModel = liveCtx.models.current();
				const model = (activeModel?.name ?? activeModel?.id ?? "No model").replace(/\s+/g, "-");
				const thinking = String(pi.getThinkingLevel());
				const location = formatLocation(liveCtx.cwd);
				const context = formatContext(liveCtx);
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
				const right = sessionName ? ` ${theme.fg("accent", theme.bold(sessionName))} ` : "";
				const quotaWidth =
					width -
					2 -
					visibleWidth(`${baseLeft} `) -
					visibleWidth(right) -
					3 -
					visibleWidth(separator);
				const inlineUsage = renderInlineUsage(state.latestQuota, quotaWidth, theme);
				const left = inlineUsage ? `${baseLeft}${separator}${inlineUsage} ` : `${baseLeft} `;
				const border = (text: string): string => theme.fg("borderAccent", text);
				lines[0] = fitBorder(left, right, width, border);
				for (let index = 1; index < lines.length; index++) {
					const line = lines[index];
					if (!line?.includes(this.#bottomLeft) || !line.includes(this.#bottomRight)) continue;
					lines[index] = line
						.replace(this.#bottomLeft, "  ")
						.replace(this.#bottomRight, "  ");
					break;
				}
				return lines;
			}
		}

		ctx.ui.setEditorComponent(
			(editorTui, editorTheme, keybindings) =>
				new ContextStatusEditor(editorTui, editorTheme, keybindings),
		);
		state.ownsEditor = true;

		ctx.ui.setWidget(GIT_WIDGET_KEY, undefined);
		ctx.ui.setWidget(
			GIT_WIDGET_KEY,
			(widgetTui, initialTheme) => {
				state.tui = widgetTui;
				return {
					render: width =>
						renderGitWidget(state.gitState, width, state.ctx?.ui.theme ?? initialTheme),
					invalidate: () => {},
					dispose: () => {
						if (state.tui === widgetTui) state.tui = null;
					},
				};
			},
			{ placement: "belowEditor" },
		);
		state.ownsWidget = true;

		syncUsageContext(state);
		requestGitRefresh(state);
		state.quotaInterval = ctx.setInterval(() => {
			syncUsageContext(state);
			scheduleQuotaRefresh(state);
		}, QUOTA_REFRESH_MS);
		state.gitInterval = ctx.setInterval(() => requestGitRefresh(state), GIT_REFRESH_MS);
	};

	pi.on("session_start", (_event, ctx) => installSession(ctx));
	pi.on("session_switch", (_event, ctx) => installSession(ctx));
	pi.on("session_branch", (_event, ctx) => adoptSessionContext(ctx));
	pi.on("session_tree", (_event, ctx) => adoptSessionContext(ctx));
	pi.on("turn_start", (_event, ctx) => {
		const state = currentSession;
		if (!state || state.disposed || ctx.mode !== "tui") return;
		state.ctx = ctx;
		syncUsageContext(state);
	});
	pi.on("turn_end", (_event, ctx) => {
		const state = currentSession;
		if (!state || state.disposed || ctx.mode !== "tui") return;
		state.ctx = ctx;
		syncUsageContext(state);
		requestGitRefresh(state);
	});
	pi.on("session_shutdown", () => disposeSession());
}
