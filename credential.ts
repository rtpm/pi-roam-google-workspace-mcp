// One Pi Secrets value bound to the seeded account: the shared OAuth client and resource-bound grants. The database
// records only the selected opaque Secrets handle. Native pi-mcp uses a store for one service, never a cross-service grant.

import {
	BACKGROUND_CONTEXT,
	type Context,
	type FacetHost,
	int,
	invalid,
	map,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	type Reference,
	type Static,
	str,
	ThingId,
	union,
	until,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import {
	createMcpAuthProvider,
	type McpOAuthServerStore,
	type McpOAuthState,
	OneThing,
} from "@earendil-works/pi-roam/v1/server";
import { saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { AccountState, CallbackPort, ClientSetup, GoogleAccountKind, GrantStatus } from "./contract.ts";
import {
	GOOGLE_FLOW,
	GOOGLE_SERVICES,
	type GoogleService,
	googleOAuthSettings,
	isGoogleClientId,
	type ServiceId,
	serviceOf,
} from "./own.ts";
import { googleMcpPlugin } from "./plugin.ts";

const Client = obj({ clientId: str(), clientSecret: str(), callbackPort: opt(CallbackPort) });
type Client = Static<typeof Client>;
type Grants = Partial<Record<ServiceId, McpOAuthState>>;
type Statuses = Readonly<Record<string, GrantStatus>>;
type GoogleEnvelope = { readonly client: Client; readonly grants: Grants };
type InOrder = <T>(fn: () => Promise<T>) => Promise<T>;

/** Server-only and untraced; neither client() nor token() can be requested by a page or worker. */
export const GoogleCredential = googleMcpPlugin.local("workspace-credential", {
	version: 1,
	params: {},
	members: {
		current: AccountState,
		clientSetup: ClientSetup,
		grants: map(GrantStatus),
		changes: int(),
		client: method(obj({ thing: ThingId }), obj({ client: union([Client, nul()]), revision: int() })),
		saveClient: method(obj({ person: PersonId, thing: ThingId, attempt: AttemptId })),
		adopt: method(obj({ person: PersonId, thing: ThingId, service: str(), attempt: AttemptId })),
		clear: method(obj({ thing: ThingId })),
		token: method(obj({ service: str() }), union([str(), nul()])),
	},
});

// Only the opaque Secrets handle and the owning thing are stored in the account table.
const Credentials = googleMcpPlugin.table("workspace-credential", {
	version: 1,
	columns: { slot: str(), thing: ThingId, token: str() },
	key: ["slot"],
});

const SLOT = "google";
const SIGNED_OUT: AccountState = { kind: "signedOut" };
const MISSING_CLIENT: ClientSetup = { kind: "missing" };

export function serveCredential(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		GoogleCredential,
		(_params, self) => {
			const rows = self.table(Credentials);
			const secrets = self.get(Secrets, {});
			const account = self.get(OneThing, { kind: GoogleAccountKind.name });
			const current = self.writable<AccountState>(SIGNED_OUT);
			const clientSetup = self.writable<ClientSetup>(MISSING_CLIENT);
			const grants = self.writable<Statuses>({});
			const changes = self.writable(0);
			let selection: SelectedSecret | undefined;
			let revision = 0;
			let writes = Promise.resolve<unknown>(undefined);

			// pi-mcp holds this lock across the refresh and save. No adoption can lose a rotated refresh token from a
			// different grant, and sign-out cannot race with a write that would revive the removed credential.
			const inOrder: InOrder = (fn) => {
				const next = writes.then(fn, fn);
				writes = next.then(
					() => undefined,
					() => undefined,
				);
				return next;
			};
			const show = (next: Statuses, setup = clientSetup.value) => {
				clientSetup.set(setup);
				grants.set(next);
				const statuses = Object.values(next);
				const kind = statuses.includes("signedIn")
					? "signedIn"
					: statuses.length > 0 || (selection !== undefined && setup.kind === "missing")
						? "needsSignIn"
						: "signedOut";
				if (current.value.kind !== kind) current.set({ kind });
			};
			const cleanup = (thing: ThingId, ctx: Context) =>
				secrets.keepOnly({ thing, tokens: selection?.thing === thing ? [selection.token] : [] }, ctx);
			const requireAccount = (thing: ThingId) => {
				if (account.thing.value !== thing) throw invalid("args", "This isn't the seeded Google MCP account.");
			};
			// The candidate is in Secrets before committing its opaque handle. Never remove the old value first.
			const select = async (thing: ThingId, token: string, metadata: { grants: Statuses; setup: ClientSetup }) => {
				try {
					await self.tx((tx) => tx.put(rows, { slot: SLOT, thing, token }), BACKGROUND_CONTEXT);
				} catch {
					await secrets.remove({ thing, token }, BACKGROUND_CONTEXT).catch(() => undefined);
					throw new Error("Pi couldn't save the Google configuration. Please try again.");
				}
				selection = new SelectedSecret(secrets, thing, token, inOrder);
				show(metadata.grants, metadata.setup);
				changes.set(changes.value + 1);
				await cleanup(thing, BACKGROUND_CONTEXT).catch(() => undefined);
			};
			self.open(
				async (ctx) => {
					const row = await self.tx((tx) => tx.get(rows, { slot: SLOT }), ctx);
					if (row === undefined) return;
					selection = new SelectedSecret(secrets, row.thing, row.token, inOrder);
					const value = await selection.read().catch(() => undefined);
					show(value === undefined ? {} : statusesOf(value), setupOf(value?.client));
				},
				() => {
					selection = undefined;
				},
			);
			self.onLive(async (ctx) => {
				const thing = await until(account.thing, (id) => id !== "", ctx);
				await inOrder(() => cleanup(thing, ctx));
			});

			return {
				current: self.derive([current], ([value]) => value),
				clientSetup: self.derive([clientSetup], ([value]) => value),
				grants: self.derive([grants], ([value]) => value),
				changes: self.derive([changes], ([value]) => value),
				client: ({ thing }) =>
					inOrder(async () => {
						requireAccount(thing);
						return { client: (await selection?.read())?.client ?? null, revision };
					}),
				saveClient: ({ person, thing, attempt }, ctx) =>
					inOrder(async () => {
						ctx.abortSignal?.throwIfAborted();
						requireAccount(thing);
						const { token, metadata } = await saveSignInCredential(
							{ person, attempt, flow: GOOGLE_FLOW, thing, binding: "thing" },
							async (value) => {
								if (!record(value) || value.type !== "client" || value.revision !== revision)
									throw invalid("args", "Start a new Google OAuth client setup in Settings.");
								const client = parseClient(value.client);
								const previous = await selection?.read();
								// A redirect-port change alone does not affect a refresh grant. Do not mix different clients.
								const kept =
									previous !== undefined && sameOAuthClient(previous.client, client) ? previous.grants : {};
								const next = { client, grants: kept };
								return { value: next, metadata: { grants: statusesOf(next), setup: setupOf(client) } };
							},
							ctx,
						);
						await select(thing, token, metadata);
						revision++;
						return null;
					}),
				adopt: ({ person, thing, service: id, attempt }, ctx) =>
					inOrder(async () => {
						ctx.abortSignal?.throwIfAborted();
						requireAccount(thing);
						const service = requireService(id);
						const { token, metadata } = await saveSignInCredential(
							{ person, attempt, flow: GOOGLE_FLOW, thing, binding: "thing" },
							async (value) => {
								const finished = grantOf(value, service);
								if (finished.revision !== revision)
									throw invalid(
										"args",
										"The saved Google client changed during consent. Start again in Settings.",
									);
								const previous = await selection?.read();
								if (previous === undefined || !sameClient(previous.client, finished.client))
									throw invalid(
										"args",
										"The saved Google client changed during consent. Start again in Settings.",
									);
								const merged = {
									client: previous.client,
									grants: { ...previous.grants, [service.id]: finished.state },
								};
								return {
									value: merged,
									metadata: { grants: statusesOf(merged), setup: setupOf(merged.client) },
								};
							},
							ctx,
						);
						await select(thing, token, metadata);
						return null;
					}),
				clear: ({ thing }, ctx) =>
					inOrder(async () => {
						ctx.abortSignal?.throwIfAborted();
						requireAccount(thing);
						await self.tx((tx) => tx.delete(rows, { slot: SLOT }), BACKGROUND_CONTEXT);
						selection = undefined;
						revision++;
						show({}, MISSING_CLIENT);
						changes.set(changes.value + 1);
						await cleanup(thing, BACKGROUND_CONTEXT);
						return null;
					}),
				token: async ({ service: id }, ctx) => {
					const service = requireService(id);
					const now = selection;
					if (now === undefined || grants.value[id] === undefined || ctx.abortSignal?.aborted === true)
						return null;
					const value = await now.bearer(service);
					// A request waiting for refresh can't use a sign-in since cleared or replaced.
					if (selection !== now || ctx.abortSignal?.aborted) return null;
					const status = value === undefined ? "needsSignIn" : "signedIn";
					if (grants.value[id] !== status) show({ ...grants.value, [id]: status });
					return value ?? null;
				},
			};
		},
		{ untraced: true },
	);
}

/** Each provider accesses just its own state; all grant updates share the account's write lock. */
export class SelectedSecret {
	readonly #providers = new Map<ServiceId, Promise<ReturnType<typeof createMcpAuthProvider> | undefined>>();
	readonly #secrets: Reference<typeof Secrets>;
	readonly thing: ThingId;
	readonly token: string;
	readonly #inOrder: InOrder;

	constructor(secrets: Reference<typeof Secrets>, thing: ThingId, token: string, inOrder: InOrder) {
		this.#secrets = secrets;
		this.thing = thing;
		this.token = token;
		this.#inOrder = inOrder;
	}

	async bearer(service: GoogleService): Promise<string | undefined> {
		let ready = this.#providers.get(service.id);
		if (ready === undefined) {
			ready = this.provider(service);
			this.#providers.set(service.id, ready);
		}
		try {
			const provider = await ready;
			if (provider === undefined) this.#providers.delete(service.id);
			return await provider?.token();
		} catch {
			this.#providers.delete(service.id);
			throw new Error("Pi couldn't use the saved Google sign-in.");
		}
	}

	async read(): Promise<GoogleEnvelope | undefined> {
		try {
			return await withSecret(
				this.#secrets,
				{ thing: this.thing, token: this.token },
				(bytes) => parseEnvelope(JSON.parse(new TextDecoder().decode(bytes))),
				BACKGROUND_CONTEXT,
			);
		} catch (error) {
			if (valueUnavailable(error)) return undefined;
			// JSON parse/validation failures may include text from the Secrets value. Do not retain the cause.
			throw new Error("Pi couldn't read the saved Google sign-in from Secrets.");
		}
	}

	private async provider(service: GoogleService) {
		const snapshot = await this.read();
		if (snapshot?.grants[service.id] === undefined) return undefined;
		const settings = googleOAuthSettings(service, snapshot.client);
		const store: McpOAuthServerStore = {
			load: async () => (await this.read())?.grants[service.id],
			save: async (state) => {
				const current = await this.read();
				if (current === undefined) throw new Error("The Google sign-in is no longer kept.");
				// An invalid_grant response can clear just this service's tokens. The other grants remain usable.
				const bytes = Buffer.from(
					JSON.stringify({
						client: current.client,
						grants: { ...current.grants, [service.id]: parseState(state, service) },
					}),
					"utf8",
				);
				try {
					await this.#secrets.replace({ thing: this.thing, token: this.token, value: bytes }, BACKGROUND_CONTEXT);
				} finally {
					bytes.fill(0);
				}
			},
			withRefreshLock: this.#inOrder,
		};
		return createMcpAuthProvider({
			serverUrl: service.url,
			store,
			settings: () => settings,
			clientName: "Pi Roam Google MCP",
			onChallenge: () => {},
		});
	}
}

function statusesOf({ grants }: GoogleEnvelope): Statuses {
	const statuses: Record<string, GrantStatus> = {};
	for (const { id } of GOOGLE_SERVICES) {
		const state = grants[id];
		if (state !== undefined) statuses[id] = state.tokens === undefined ? "needsSignIn" : "signedIn";
	}
	return statuses;
}

/** Validate both the service tag and the exact pi-mcp resource address before handing a grant to Settings. */
export function grantOf(value: unknown, service: GoogleService) {
	if (
		!record(value) ||
		value.service !== service.id ||
		typeof value.revision !== "number" ||
		!Number.isSafeInteger(value.revision) ||
		value.revision < 0
	)
		throw invalid("args", "That Google sign-in is for a different service or attempt.");
	const client = parseClient(value.client);
	const state = parseState(value.state, service);
	if (state.tokens === undefined)
		throw invalid("args", "Google returned no offline grant. Sign in again and approve offline access.");
	return { client, service: service.id, revision: value.revision, state };
}

function parseEnvelope(value: unknown): GoogleEnvelope {
	if (!record(value) || !record(value.grants)) throw invalid("args", "The saved Google grants are not valid.");
	const grants: Grants = {};
	for (const service of GOOGLE_SERVICES) {
		const state = value.grants[service.id];
		if (state !== undefined) grants[service.id] = parseState(state, service);
	}
	return { client: parseClient(value.client), grants };
}

function parseClient(value: unknown): Client {
	if (
		!record(value) ||
		!isGoogleClientId(value.clientId) ||
		typeof value.clientSecret !== "string" ||
		value.clientSecret.trim() === ""
	)
		throw invalid("args", "The Google sign-in is missing its OAuth client.");
	const { clientId, clientSecret, callbackPort } = value;
	if (
		callbackPort !== undefined &&
		(typeof callbackPort !== "number" ||
			!Number.isInteger(callbackPort) ||
			callbackPort < 1024 ||
			callbackPort > 65535)
	)
		throw invalid("args", "The Google OAuth client has an invalid loopback port.");
	return { clientId, clientSecret, ...(callbackPort === undefined ? {} : { callbackPort }) };
}

/** Only durable refresh state, not the finished exchange's verifier, state or ID token. */
function parseState(value: unknown, service: GoogleService): McpOAuthState {
	if (!record(value) || value.serverUrl !== service.url)
		throw invalid("args", "This Google grant belongs to another MCP server.");
	const { tokens, tokensExpireAt } = value;
	if (tokens === undefined) return { serverUrl: service.url };
	if (
		!record(tokens) ||
		typeof tokens.access_token !== "string" ||
		tokens.access_token.trim() === "" ||
		typeof tokens.refresh_token !== "string" ||
		tokens.refresh_token.trim() === "" ||
		typeof tokens.token_type !== "string" ||
		tokens.token_type.toLowerCase() !== "bearer" ||
		typeof tokensExpireAt !== "number" ||
		!Number.isFinite(tokensExpireAt) ||
		tokensExpireAt <= 0
	)
		throw invalid("args", "Google returned no usable offline grant. Sign in again and approve offline access.");
	return {
		serverUrl: service.url,
		tokensExpireAt,
		tokens: {
			access_token: tokens.access_token,
			refresh_token: tokens.refresh_token,
			token_type: tokens.token_type,
			...(typeof tokens.scope === "string" ? { scope: tokens.scope } : {}),
		},
	};
}

function setupOf(client: Client | undefined): ClientSetup {
	if (client === undefined) return MISSING_CLIENT;
	return { kind: "saved", ...(client.callbackPort === undefined ? {} : { callbackPort: client.callbackPort }) };
}

function sameOAuthClient(a: Client, b: Client): boolean {
	return a.clientId === b.clientId && a.clientSecret === b.clientSecret;
}

function sameClient(a: Client, b: Client): boolean {
	return sameOAuthClient(a, b) && a.callbackPort === b.callbackPort;
}

function requireService(id: unknown): GoogleService {
	const service = serviceOf(id);
	if (service === undefined) throw invalid("args", "Unknown Google MCP service.");
	return service;
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
