import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import type { Ctx, PiRoamPrincipal, Reference } from "@earendil-works/pi-roam/v1";
import type { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { GoogleAccountKind } from "../contract.ts";
import { GoogleCredential, SelectedSecret } from "../credential.ts";
import {
	GOOGLE_AUTH_METADATA_URL,
	GOOGLE_SERVICES,
	type GoogleService,
	googleOAuthSettings,
	OAUTH,
	serviceOf,
} from "../own.ts";
import { googleSignInFlow } from "../sign-in-flow.ts";

const GMAIL = GOOGLE_SERVICES[0];
const PEOPLE = serviceOf("people")!;
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const MARKER = "unexpected mock request";

function client() {
	return { clientId: `offline-${randomUUID()}.apps.googleusercontent.com`, clientSecret: randomUUID() };
}

function mockGoogle(tokenResponse: (form: URLSearchParams) => Response) {
	return async (input: URL | string, init?: RequestInit): Promise<Response> => {
		const url = new URL(input);
		if (url.href === GOOGLE_AUTH_METADATA_URL)
			return Response.json({
				issuer: "https://accounts.google.com",
				authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
				token_endpoint: TOKEN_URL,
				registration_endpoint: "https://accounts.google.com/unexpected-registration",
				response_types_supported: ["code"],
				token_endpoint_auth_methods_supported: ["client_secret_post"],
				code_challenge_methods_supported: ["S256"],
			});
		if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
			const service = GOOGLE_SERVICES.find(({ url: endpoint }) => new URL(endpoint).origin === url.origin);
			if (service !== undefined)
				return Response.json({
					resource: service.url.replace(/\/v1$/, ""),
					authorization_servers: ["https://accounts.google.com/"],
				});
		}
		if (url.href === TOKEN_URL && init?.body instanceof URLSearchParams) return tokenResponse(init.body);
		throw new Error(MARKER);
	};
}

it("uses native OAuth halves with an explicit client, independent People resource, and offline consent", async (test) => {
	const oauthClient = client();
	const syntheticGrant = {
		access_token: randomUUID(),
		refresh_token: randomUUID(),
		token_type: "Bearer",
		expires_in: 3600,
	};
	let validExchange = false;
	const fetch = test.mock.method(
		globalThis,
		"fetch",
		mockGoogle((form) => {
			validExchange =
				form.get("grant_type") === "authorization_code" &&
				form.get("resource") === PEOPLE.url.replace(/\/v1$/, "") &&
				form.get("client_id") === oauthClient.clientId &&
				form.get("client_secret") === oauthClient.clientSecret &&
				form.has("code_verifier");
			return Response.json(syntheticGrant);
		}),
	);
	const context = {
		get: async (contract: unknown) => {
			assert.ok(contract === GoogleCredential);
			return { client: async () => ({ client: oauthClient, revision: 1 }) };
		},
	} as unknown as Ctx<PiRoamPrincipal>;
	let consent: URL | undefined;
	let prompts = 0;
	const grant = await googleSignInFlow().run(
		{
			signal: test.signal,
			notify: (event) => {
				if (event.type === "auth_url") consent = new URL(event.url);
			},
			prompt: async (step) => {
				assert.equal(step.type, "text", "the paste step is visible with the stored client");
				assert.match(step.message, /paste the full callback URL/);
				assert.ok(consent !== undefined);
				if (++prompts === 1) return " "; // Blank does not discard an otherwise valid attempt.
				const returned = new URL(consent.searchParams.get("redirect_uri")!);
				returned.searchParams.set("state", consent.searchParams.get("state")!);
				returned.searchParams.set("code", randomUUID());
				return returned.href;
			},
		},
		{ thing: ids.thing("test-account", GoogleAccountKind), method: OAUTH, target: PEOPLE.id },
		context,
	);
	assert.ok(grant && validExchange, "pi-mcp completed a simulated exchange bound to the selected service");
	assert.ok(
		consent?.searchParams.get("access_type") === "offline" && consent.searchParams.get("prompt") === "consent",
	);
	assert.ok(consent.searchParams.get("scope") === googleOAuthSettings(PEOPLE, oauthClient).scope);
	assert.ok(!consent.searchParams.has("client_secret"));
	assert.ok(!fetch.mock.calls.some((call) => String(call.arguments[0]).endsWith("/unexpected-registration")));
});

it("serializes native refreshes, retains a refresh token omitted by Google, and isolates an invalidated grant", async (test) => {
	const oauthClient = client();
	const state = (service: GoogleService, expiresAt: number) => ({
		serverUrl: service.url,
		tokensExpireAt: expiresAt,
		tokens: { access_token: randomUUID(), refresh_token: randomUUID(), token_type: "Bearer" },
	});
	const gmail = state(GMAIL, Date.now() - 60000);
	const people = state(PEOPLE, Date.now() - 60000);
	let stored = Buffer.from(JSON.stringify({ client: oauthClient, grants: { gmail, people } }));
	const secrets = {
		get: async () => Buffer.from(stored),
		replace: async ({ value }: { value: Uint8Array }) => {
			stored.fill(0);
			stored = Buffer.from(value);
		},
	} as unknown as Reference<typeof Secrets>;
	let line = Promise.resolve<unknown>(undefined);
	const inOrder = <T>(fn: () => Promise<T>): Promise<T> => {
		const next = line.then(fn, fn);
		line = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	};
	const selection = new SelectedSecret(secrets, ids.thing("test-account", GoogleAccountKind), randomUUID(), inOrder);
	const access = randomUUID();
	let gmailRefreshes = 0;
	let peopleRefreshes = 0;
	test.mock.method(
		globalThis,
		"fetch",
		mockGoogle((form) => {
			if (form.get("grant_type") !== "refresh_token" || form.get("client_secret") !== oauthClient.clientSecret)
				return new Response(null, { status: 400 });
			if (
				form.get("refresh_token") === gmail.tokens.refresh_token &&
				form.get("resource") === GMAIL.url.replace(/\/v1$/, "")
			) {
				gmailRefreshes++;
				return Response.json({ access_token: access, token_type: "Bearer", expires_in: 3600 });
			}
			if (
				form.get("refresh_token") === people.tokens.refresh_token &&
				form.get("resource") === PEOPLE.url.replace(/\/v1$/, "")
			) {
				peopleRefreshes++;
				return Response.json({ error: "invalid_grant" }, { status: 400 });
			}
			throw new Error(MARKER);
		}),
	);
	try {
		const [a, b, rejected] = await Promise.all([
			selection.bearer(GMAIL),
			selection.bearer(GMAIL),
			selection.bearer(PEOPLE),
		]);
		assert.ok(a === access && b === access && rejected === undefined);
		assert.ok((await selection.bearer(GMAIL)) === access, "a still-valid bearer is returned without another refresh");
		assert.equal(gmailRefreshes, 1);
		assert.equal(peopleRefreshes, 1);
		const kept = await selection.read();
		assert.ok(
			kept?.grants.gmail?.tokens?.refresh_token === gmail.tokens.refresh_token &&
				kept?.grants.people?.tokens === undefined,
		);
	} finally {
		stored.fill(0);
	}
});
