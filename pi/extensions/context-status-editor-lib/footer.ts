/*
 * Adapted from @ogulcancelik/pi-minimal-footer v0.1.11,
 * https://github.com/ogulcancelik/pi-extensions/tree/main/packages/pi-minimal-footer,
 * Copyright (c) 2025 Can Celik, MIT; modified for integrated editor/footer ownership.
 */

import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { GitState, RateWindow, UsageSnapshot } from "./types.ts";

function formatReset(resetAtMs: number, nowMs: number): string {
	const difference = resetAtMs - nowMs;
	if (!Number.isFinite(difference) || difference <= 0) return "now";
	const minutes = Math.floor(difference / 60_000);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	const remainingMinutes = minutes % 60;
	if (hours < 24) return remainingMinutes > 0 ? `${hours}h${remainingMinutes}m` : `${hours}h`;
	const days = Math.floor(hours / 24);
	const remainingHours = hours % 24;
	return remainingHours > 0 ? `${days}d${remainingHours}h` : `${days}d`;
}


function renderUsageWindow(
	window: RateWindow,
	barWidth: number,
	includeReset: boolean,
	theme: Theme,
	nowMs: number,
): string {
	const used = Math.max(0, Math.min(100, window.usedPercent));
	const filled = Math.round((used / 100) * barWidth);
	const color: ThemeColor = used >= 92 ? "error" : used >= 85 ? "warning" : "success";
	const bar = theme.fg(color, "━".repeat(filled)) + theme.fg("dim", "─".repeat(barWidth - filled));
	const reset = includeReset && window.resetAtMs !== undefined
		? ` ${theme.fg("dim", formatReset(window.resetAtMs, nowMs))}`
		: "";
	return `${theme.fg("dim", window.label)} ${bar} ${theme.fg("dim", `${Math.round(used)}%`)}${reset}`;
}

function renderGit(git: GitState | null, width: number, theme: Theme): string[] {
	if (!git) return [];
	const reference = git.branch ?? (git.detachedOid ? `detached@${git.detachedOid.slice(0, 7)}` : null);
	if (!reference) return [];
	const branchColor: ThemeColor = git.dirty ? "warning" : "success";
	let line = `${theme.fg("accent", "git")} ${theme.fg(branchColor, reference)}`;
	if (git.dirty) line += ` ${theme.fg("warning", "*")}`;
	if (git.ahead > 0) line += ` ${theme.fg("success", `↑${git.ahead}`)}`;
	if (git.behind > 0) line += ` ${theme.fg("error", `↓${git.behind}`)}`;
	return [truncateToWidth(line, Math.max(1, width), "")];
}

export function renderInlineUsage(
	usage: UsageSnapshot | null,
	maxWidth: number,
	theme: Theme,
	nowMs = Date.now(),
): string {
	if (!usage || usage.windows.length === 0 || maxWidth <= 0) return "";
	const separator = theme.fg("dim", " | ");
	for (const options of [
		{ barWidth: 10, includeReset: true },
		{ barWidth: 8, includeReset: true },
		{ barWidth: 8, includeReset: false },
		{ barWidth: 6, includeReset: false },
		{ barWidth: 4, includeReset: false },
	] as const) {
		const candidate = usage.windows
			.map((window) =>
				renderUsageWindow(window, options.barWidth, options.includeReset, theme, nowMs),
			)
			.join(separator);
		if (visibleWidth(candidate) <= maxWidth) return candidate;
	}
	return "";
}

export function renderGitFooter(git: GitState | null, width: number, theme: Theme): string[] {
	const safeWidth = Math.max(1, width);
	return renderGit(git, safeWidth, theme).map((line) => truncateToWidth(line, safeWidth, ""));
}
