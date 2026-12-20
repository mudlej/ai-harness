/*
 * Adapted from @ogulcancelik/pi-minimal-footer v0.1.11,
 * https://github.com/ogulcancelik/pi-extensions/tree/main/packages/pi-minimal-footer,
 * Copyright (c) 2025 Can Celik, MIT; see PI_MINIMAL_FOOTER_LICENSE.
 */

import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import type { GitState } from "./types.ts";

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

export async function loadGitState(
	pi: ExtensionAPI,
	cwd: string,
	signal: AbortSignal,
): Promise<GitState | null> {
	try {
		const result = await pi.exec(
			"git",
			["status", "--porcelain=v2", "--branch", "--ahead-behind", "--untracked-files=normal"],
			{ cwd, timeout: 1_000, signal },
		);
		return result.code === 0 ? parseGitStatus(result.stdout) : null;
	} catch {
		return null;
	}
}
