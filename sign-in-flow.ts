// Pi Auth collects the shared OAuth client separately from consent. For a service, pi-mcp opens a loopback listener,
// accepts a browser callback or the pasted return URL, and exchanges the code. Pi Auth keeps each finished attempt on
// the server until the account adopts it into Secrets. Provider answer bodies never reach the page.

import type { JsonValue } from "@earendil-works/pi-roam/v1";
import {
	completeMcpSignIn,
	listenForLoopbackSignIn,
	type McpOAuthServerStore,
	type McpOAuthState,
	McpSignInCancelledError,
	OAuthError,
	startMcpSignIn,
	waitForLoopbackSignIn,
} from "@earendil-works/pi-roam/v1/server";
import {
	type CredentialFlow,
	type CredentialInteraction,
	returnPageHtml,
} from "@earendil-works/pi-roam/v1/server/auth";
import { GoogleCredential, grantOf } from "./credential.ts";
import { messages } from "./messages.ts";
import {
	CLIENT_TARGET,
	GOOGLE_FLOW,
	googleOAuthSettings,
	isGoogleClientId,
	OAUTH,
	SETUP_CLIENT,
	serviceOf,
} from "./own.ts";

/** Separate credentials setup and service consent, using the same account's native Auth form. */
export function googleSignInFlow(): CredentialFlow {
	return {
		flow: GOOGLE_FLOW,
		methods: [
			{ method: SETUP_CLIENT, label: messages.message("setupClient") },
			{ method: OAUTH, label: messages.message("oauthMethod"), browser: true },
		],
		failures: "own",
		run: async (interaction, { thing, method, target: requested }, ctx) => {
			try {
				const service = serviceOf(requested);
				if (thing === null || (method === SETUP_CLIENT ? requested !== CLIENT_TARGET : service === undefined))
					throw new Refusal("Start Google setup or sign-in from Google Workspace MCP Settings.");
				const credential = await ctx.get(GoogleCredential, {});
				const { client: oauthClient, revision } = await credential.client({ thing }, ctx);
				if (method === SETUP_CLIENT)
					return { type: "client", client: await promptForClient(interaction), revision };
				if (service === undefined || oauthClient === null)
					throw new Refusal("Save the Google OAuth client in Settings before signing in.");
				const store = memoryStore();
				const settings = googleOAuthSettings(service, oauthClient);
				const client = { serverUrl: service.url, store, settings, clientName: "Pi Roam Google MCP" };
				const target = await listenForLoopbackSignIn({
					...client,
					renderPage: (page) => returnPageHtml(page.ok ? "received" : "failed"),
				});
				try {
					const options = { ...client, redirectUrl: target.redirectUrl, signal: interaction.signal };
					const start = await startMcpSignIn(options);
					if (start.kind === "redirect") {
						// pi-mcp manages state, PKCE and the redirect URI. Google additionally needs offline consent.
						const authorizationUrl = new URL(start.authorizationUrl);
						if (authorizationUrl.origin !== "https://accounts.google.com")
							throw new Refusal("The authorization URL wasn't on Google Accounts.");
						authorizationUrl.searchParams.set("access_type", "offline");
						authorizationUrl.searchParams.set("prompt", "consent");
						interaction.notify({ type: "auth_url", url: authorizationUrl.href });
						const response = await waitForLoopbackSignIn({
							callback: target.callback,
							authorization: start,
							// Pi Auth 1.10 hides a manual_code fallback on loopback pages. A regular step is visible.
							// pi-mcp still validates the full URL's origin, path and state before any exchange.
							promptForRedirectUrl: (signal) => promptForReturn(interaction, start.redirectUrl, signal),
							signal: interaction.signal,
						}).catch((error: unknown) => {
							if (error instanceof McpSignInCancelledError || interaction.signal.aborted) throw error;
							throw new Refusal(
								"No valid Google callback was received. Try again and use the full return URL from that same attempt.",
							);
						});
						interaction.notify({ type: "progress", message: "Finishing Google sign-in…" });
						await completeMcpSignIn({ ...options, authorization: start, response });
					}
					const state = await store.load();
					try {
						return grantOf(
							{ client: oauthClient, service: service.id, revision, state },
							service,
						) as unknown as JsonValue;
					} catch {
						throw new Refusal(
							"Google returned no usable offline grant. Sign in again and approve offline access.",
						);
					}
				} finally {
					await target.callback.close();
				}
			} catch (error) {
				throw failureOf(error);
			}
		},
	};
}

async function promptForReturn(interaction: CredentialInteraction, redirectUrl: string, signal: AbortSignal) {
	while (true) {
		const pasted = (
			await interaction.prompt({
				type: "text",
				message: "If the browser cannot return automatically, paste the full callback URL from its address bar.",
				placeholder: `${redirectUrl}?code=…&state=…`,
				signal,
			})
		).trim();
		if (pasted !== "") return pasted;
		signal.throwIfAborted();
	}
}

async function promptForClient(interaction: CredentialInteraction) {
	const clientId = (
		await interaction.prompt({ type: "text", message: "Google OAuth Client ID (from Google Cloud Console)" })
	).trim();
	if (!isGoogleClientId(clientId)) throw new Refusal("Enter a Google OAuth client ID from Google Cloud Console.");
	const port = (
		await interaction.prompt({
			type: "text",
			message:
				"Loopback port — leave blank for Desktop app. For Web application enter just the port registered in Google Cloud (e.g. 8765).",
		})
	).trim();
	if (port !== "" && (!/^\d{1,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535))
		throw new Refusal("Enter a registered loopback port from 1024 to 65535 or leave it blank.");
	const clientSecret = (
		await interaction.prompt({
			type: "secret",
			message: "Google OAuth Client Secret — Continue to save in Pi Secrets",
		})
	).trim();
	if (clientSecret === "") throw new Refusal("Enter the Google OAuth client secret.");
	return { clientId, clientSecret, ...(port === "" ? {} : { callbackPort: Number(port) }) };
}

/** A refusal in words safe to show the person. */
class Refusal extends Error {}

/** Keeps provider answer bodies and secrets out of Auth's failure text. */
function failureOf(error: unknown): Error {
	if (error instanceof McpSignInCancelledError || error instanceof Refusal) return error;
	if (error instanceof Error && "code" in error && error.code === "EADDRINUSE")
		return new Error(
			"The configured loopback port is already in use. Free the port or change it in Google OAuth client setup.",
		);
	if (error instanceof OAuthError && (error.code === "invalid_client" || error.code === "unauthorized_client"))
		return new Error("Google rejected the OAuth client. Check the client ID, secret and client configuration.");
	return new Error(
		"Pi couldn't finish Google sign-in. Check the client ID, client secret and authorized loopback redirect URI, then try again.",
	);
}

/** One sign-in's in-memory pi-mcp state; the finished credential moves to Secrets when the account adopts it. */
function memoryStore(): McpOAuthServerStore {
	let state: McpOAuthState | undefined;
	return {
		load: () => (state === undefined ? undefined : structuredClone(state)),
		save: (next) => {
			state = structuredClone(next);
		},
		withRefreshLock: (fn) => fn(),
	};
}
