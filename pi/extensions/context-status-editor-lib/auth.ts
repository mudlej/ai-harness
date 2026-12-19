import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { UsageAuthResult, UsageProviderKey } from "./types.ts";

const PROVIDERS: Readonly<Record<string, UsageProviderKey>> = {
	anthropic: "claude",
	"openai-codex": "codex",
	"github-copilot": "copilot",
	"google-gemini-cli": "gemini",
	minimax: "minimax",
	"minimax-cn": "minimax-cn",
	"kimi-coding": "kimi-coding",
	"opencode-go": "opencode-go",
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function detectUsageProvider(modelProvider: string): UsageProviderKey | null {
	return Object.hasOwn(PROVIDERS, modelProvider) ? PROVIDERS[modelProvider] : null;
}

function decodeCodexAccountId(token: string): string | undefined {
	try {
		const payloadPart = token.split(".")[1];
		if (!payloadPart) return undefined;
		const parsed: unknown = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
		if (!isRecord(parsed)) return undefined;
		const auth = parsed["https://api.openai.com/auth"];
		if (!isRecord(auth)) return undefined;
		const accountId = auth.chatgpt_account_id;
		return typeof accountId === "string" && accountId.length > 0 ? accountId : undefined;
	} catch {
		return undefined;
	}
}

async function readCopilotOAuthToken(): Promise<string | undefined> {
	const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
	try {
		const parsed: unknown = JSON.parse(await readFile(join(agentDir, "auth.json"), "utf8"));
		if (!isRecord(parsed)) return undefined;
		const credential = parsed["github-copilot"];
		if (!isRecord(credential) || credential.type !== "oauth") return undefined;
		return typeof credential.refresh === "string" && credential.refresh.length > 0
			? credential.refresh
			: undefined;
	} catch {
		return undefined;
	}
}

export async function resolveUsageAuth(
	ctx: ExtensionContext,
	model: NonNullable<ExtensionContext["model"]>,
	key: UsageProviderKey,
	signal: AbortSignal,
): Promise<UsageAuthResult> {
	if (key === "claude" && !ctx.modelRegistry.isUsingOAuth(model)) {
		return { ok: false, kind: "no-auth" };
	}

	let token: string | undefined;
	try {
		const resolved = await ctx.modelRegistry.getProviderAuth(model.provider);
		token = resolved?.auth.apiKey;
	} catch {
		return { ok: false, kind: "no-auth" };
	}
	if (signal.aborted) return { ok: false, kind: "no-auth" };

	if (key === "copilot") {
		const copilotToken = await readCopilotOAuthToken();
		if (signal.aborted || !copilotToken) return { ok: false, kind: "no-auth" };
		return { ok: true, auth: { token: copilotToken } };
	}

	if (!token) return { ok: false, kind: "no-auth" };
	const accountId = key === "codex" ? decodeCodexAccountId(token) : undefined;
	return {
		ok: true,
		auth: accountId ? { token, accountId } : { token },
	};
}
