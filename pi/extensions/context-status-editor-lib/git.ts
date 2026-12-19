/*
 * Adapted from @ogulcancelik/pi-minimal-footer v0.1.11,
 * https://github.com/ogulcancelik/pi-extensions/tree/main/packages/pi-minimal-footer,
 * Copyright (c) 2025 Can Celik, MIT; modified for integrated editor/footer ownership.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GitState, SessionState } from "./types.ts";

function parseGitStatus(output: string): GitState {
	let branch: string | null = null;
	let detachedOid: string | null = null;
	let oid: string | null = null;
	let detached = false;
	let dirty = false;
	let ahead = 0;
	let behind = 0;

	for (const line of output.split("\n")) {
		if (line.startsWith("# branch.head ")) {
			const head = line.slice("# branch.head ".length);
			if (head === "(detached)") detached = true;
			else if (head && head !== "(unknown)") branch = head;
			continue;
		}
		if (line.startsWith("# branch.oid ")) {
			const value = line.slice("# branch.oid ".length);
			if (/^[0-9a-fA-F]{7,}$/.test(value)) oid = value;
			continue;
		}
		if (line.startsWith("# branch.ab ")) {
			const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
			if (match) {
				ahead = Number(match[1]);
				behind = Number(match[2]);
			}
			continue;
		}
		if (
			line.startsWith("1 ") ||
			line.startsWith("2 ") ||
			line.startsWith("u ") ||
			line.startsWith("? ")
		) {
			dirty = true;
		}
	}

	if (detached && oid) detachedOid = oid;
	return { branch, detachedOid, dirty, ahead, behind };
}

async function runGitRefresh(pi: ExtensionAPI, state: SessionState): Promise<void> {
	const epoch = state.epoch;
	const ctx = state.ctx;
	if (!ctx) {
		state.gitInFlight = false;
		return;
	}
	const controller = new AbortController();
	state.gitController = controller;
	let nextState: GitState | null = null;
	try {
		const result = await pi.exec(
			"git",
			["status", "--porcelain=v2", "--branch", "--ahead-behind", "--untracked-files=normal"],
			{ cwd: ctx.cwd, timeout: 1_000, signal: controller.signal },
		);
		if (result.code === 0) nextState = parseGitStatus(result.stdout);
	} catch {
		nextState = null;
	}

	if (!state.disposed && state.epoch === epoch && state.gitController === controller) {
		state.gitState = nextState;
		state.tui?.requestRender();
	}
	if (state.gitController === controller) state.gitController = null;
	state.gitInFlight = false;
	if (!state.disposed && state.epoch === epoch && state.gitPending) {
		state.gitPending = false;
		requestGitRefresh(pi, state);
	}
}

export function requestGitRefresh(pi: ExtensionAPI, state: SessionState): void {
	if (state.disposed) return;
	if (state.gitInFlight) {
		state.gitPending = true;
		return;
	}
	state.gitInFlight = true;
	void runGitRefresh(pi, state);
}
