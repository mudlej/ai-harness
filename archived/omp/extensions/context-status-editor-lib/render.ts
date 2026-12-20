/*
 * Bar and Git presentation adapted from @ogulcancelik/pi-minimal-footer v0.1.11,
 * https://github.com/ogulcancelik/pi-extensions/tree/main/packages/pi-minimal-footer,
 * Copyright (c) 2025 Can Celik, MIT; see PI_MINIMAL_FOOTER_LICENSE.
 */

import { homedir } from "node:os";
import type { Theme, ThemeColor } from "@oh-my-pi/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@oh-my-pi/pi-tui";
import type { GitState, QuotaSnapshot, QuotaWindow } from "./types.ts";

export function formatTokens(tokens: number): string {
	if (tokens < 1_000) return String(Math.round(tokens));
	if (tokens < 1_000_000) {
		const thousands = tokens / 1_000;
		return `${thousands >= 10 ? Math.round(thousands) : thousands.toFixed(1)}K`;
	}
	const millions = tokens / 1_000_000;
	return `${millions >= 10 ? Math.round(millions) : millions.toFixed(1)}M`;
}

export function formatLocation(cwd: string): string {
	const home = homedir();
	if (cwd === home) return "~";
	return cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
}

export function formatReset(resetsAt: number, now: number): string {
	const difference = resetsAt - now;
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

export function fitBorder(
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
	const borderWidth = 2;
	const minimumGap = 3;
	while (
		borderWidth + visibleWidth(leftText) + visibleWidth(rightText) + minimumGap > width &&
		visibleWidth(rightText) > 0
	) {
		rightText = truncateToWidth(rightText, Math.max(0, visibleWidth(rightText) - 1), "");
	}
	while (
		borderWidth + visibleWidth(leftText) + visibleWidth(rightText) + minimumGap > width &&
		visibleWidth(leftText) > 0
	) {
		leftText = truncateToWidth(leftText, Math.max(0, visibleWidth(leftText) - 1), "");
	}
	const gap = Math.max(0, width - borderWidth - visibleWidth(leftText) - visibleWidth(rightText));
	return `${border("─")}${leftText}${fill("─".repeat(gap))}${rightText}${border("─")}`;
}

function renderQuotaWindow(
	window: QuotaWindow,
	barWidth: number,
	includeReset: boolean,
	theme: Theme,
	now: number,
): string {
	const used = Math.max(0, Math.min(100, window.usedPercent));
	const filled = Math.round((used / 100) * barWidth);
	const color: ThemeColor = used >= 92 ? "error" : used >= 85 ? "warning" : "success";
	const bar = theme.fg(color, "━".repeat(filled)) + theme.fg("dim", "─".repeat(barWidth - filled));
	const reset =
		includeReset && window.resetsAt !== undefined
			? ` ${theme.fg("dim", formatReset(window.resetsAt, now))}`
			: "";
	return `${theme.fg("dim", window.label)} ${bar} ${theme.fg("dim", `${Math.round(used)}%`)}${reset}`;
}

export function renderInlineUsage(
	quota: QuotaSnapshot | null,
	maxWidth: number,
	theme: Theme,
	now = Date.now(),
): string {
	if (!quota || quota.windows.length === 0 || maxWidth <= 0) return "";
	const separator = theme.fg("dim", " | ");
	for (const options of [
		{ barWidth: 10, includeReset: true },
		{ barWidth: 8, includeReset: true },
		{ barWidth: 8, includeReset: false },
		{ barWidth: 6, includeReset: false },
		{ barWidth: 4, includeReset: false },
	] as const) {
		const candidate = quota.windows
			.map(window => renderQuotaWindow(window, options.barWidth, options.includeReset, theme, now))
			.join(separator);
		if (visibleWidth(candidate) <= maxWidth) return candidate;
	}
	return "";
}

export function renderGitWidget(git: GitState | null, width: number, theme: Theme): string[] {
	if (!git || width <= 0) return [];
	const reference = git.branch ?? (git.detachedOid ? `detached@${git.detachedOid.slice(0, 7)}` : null);
	if (!reference) return [];
	const branchColor: ThemeColor = git.dirty ? "warning" : "success";
	let line = `${theme.fg("accent", "git")} ${theme.fg(branchColor, reference)}`;
	if (git.dirty) line += ` ${theme.fg("warning", "*")}`;
	if (git.ahead > 0) line += ` ${theme.fg("success", `↑${git.ahead}`)}`;
	if (git.behind > 0) line += ` ${theme.fg("error", `↓${git.behind}`)}`;
	return [truncateToWidth(line, width, "")];
}
