import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { grantOf } from "../credential.ts";
import { GMAIL_MCP_URL, GOOGLE_SERVICES } from "../own.ts";

// Shape-only, generated placeholders. No test credential values are stored or printed.
const gmail = GOOGLE_SERVICES[0];
const validate = (value: unknown) => grantOf(value, gmail);

function grant() {
	return {
		client: { clientId: `test-${randomUUID()}.apps.googleusercontent.com`, clientSecret: randomUUID() },
		service: "gmail",
		revision: 0,
		state: {
			serverUrl: GMAIL_MCP_URL,
			tokens: { access_token: randomUUID(), refresh_token: randomUUID(), token_type: "Bearer" },
			tokensExpireAt: Date.now() + 3600000,
			codeVerifier: randomUUID(),
			oauthState: randomUUID(),
		},
	};
}

it("keeps a refreshable Gmail grant, but not the finished exchange's verifier or state", () => {
	const input = grant();
	const envelope = validate(input);
	assert.ok(envelope.client.clientId === input.client.clientId);
	assert.ok(envelope.state.tokens?.refresh_token === input.state.tokens.refresh_token);
	assert.ok(envelope.state.codeVerifier === undefined && envelope.state.oauthState === undefined);
});

it("cannot adopt a grant for another MCP address", () => {
	const input = grant();
	input.state.serverUrl = "https://example.invalid/mcp";
	assert.throws(() => validate(input), /another MCP server/);
});

it("cannot adopt a grant without a nonempty refresh token and known expiry", () => {
	const input = grant();
	assert.throws(
		() => validate({ ...input, state: { ...input.state, tokens: { ...input.state.tokens, refresh_token: "" } } }),
		/no usable offline grant/,
	);
	const missingExpiry = grant();
	assert.throws(
		() => validate({ ...missingExpiry, state: { ...missingExpiry.state, tokensExpireAt: undefined } }),
		/no usable offline grant/,
	);
});

it("cannot adopt a grant without an explicit Google OAuth client", () => {
	assert.throws(() => validate({ ...grant(), client: {} }), /missing its OAuth client/);
	assert.throws(
		() => validate({ ...grant(), client: { ...grant().client, clientSecret: "" } }),
		/missing its OAuth client/,
	);
});

it("cannot select a finished attempt for a different service", () => {
	assert.throws(() => grantOf(grant(), GOOGLE_SERVICES[1]), /different service/);
});
