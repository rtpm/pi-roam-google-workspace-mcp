import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { type Attempt, type AttemptId, CredentialSignIn, type PromptId } from "@earendil-works/pi-roam/v1/auth";
import { ids, targetPath } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { within } from "@testing-library/dom";
import { type AccountState, type ClientSetup, GoogleAccountKind, type GrantStatus } from "../contract.ts";
import { messages } from "../messages.ts";
import { CLIENT_TARGET, GOOGLE_FLOW, OAUTH, SETUP_CLIENT } from "../own.ts";
import { googleMcpPlugin } from "../plugin.ts";
import web from "../web.tsx";

function Page() {
	return <PageView current page={usePageView()} />;
}

it("saves the client separately, shows the callback field in place, and adopts only attempts started here", async (test) => {
	const workspace = ids.workspace("pi");
	const thing = ids.thing("google", GoogleAccountKind);
	const finished: Extract<Attempt, { status: "done" }> = {
		status: "done",
		attempt: "not-started-here" as AttemptId,
		flow: GOOGLE_FLOW,
		method: OAUTH,
		thing,
		target: "gmail",
		chose: null,
		notices: [],
	};
	const started = "started-here" as AttemptId;
	const setupId = "client-started-here" as AttemptId;
	const setupAttempt = { ...finished, attempt: setupId, method: SETUP_CLIENT, target: CLIENT_TARGET } as const;
	const attempt = standInValue<Attempt | null>(finished);
	const account = standInValue<AccountState>({ kind: "signedOut" });
	const clientSetup = standInValue<ClientSetup>({ kind: "missing" });
	let enabled: Record<string, boolean> = { gmail: true, drive: true };
	const services = standInValue(enabled);
	let adopted = 0;
	let answerCount = 0;
	const page = await pageStandIns(
		{
			tree: {
				workspace,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				things: [{ thing, kind: GoogleAccountKind.name, name: "Google MCP", ticks: ["manage"] }],
			},
			serve: [
				standIn(GoogleAccountKind, ({ self }) => ({
					account: () => account.watch(self),
					clientSetup: () => clientSetup.watch(self),
					services: () => services.watch(self),
					grants: () =>
						self.derive(
							[account.watch(self)],
							([status]): Record<string, GrantStatus> =>
								status.kind === "signedIn"
									? { gmail: "signedIn", people: "signedIn", drive: "needsSignIn" }
									: {},
						),
					setService: async ({ service, enabled: on }) => {
						enabled = { ...enabled, [service]: on };
						services.set(enabled);
						return null;
					},
					startClientSetup: async () => {
						attempt.set({
							...setupAttempt,
							status: "working",
							prompt: {
								prompt: "setup-secret" as PromptId,
								type: "secret",
								said: { kind: "theirs", text: "Google OAuth Client Secret" },
							},
						});
						return setupId;
					},
					saveClient: async ({ attempt }) => {
						assert.equal(attempt, setupId);
						clientSetup.set({ kind: "saved", callbackPort: 8765 });
						return null;
					},
					startSignIn: async ({ service }) => {
						assert.equal(service, "gmail");
						attempt.set({
							...finished,
							status: "working",
							attempt: started,
							notices: [{ type: "auth_url", url: "https://accounts.google.com/o/oauth2/v2/auth" }],
							prompt: {
								prompt: "native-prompt" as PromptId,
								type: "text",
								said: { kind: "theirs", text: "Paste the full callback URL" },
							},
						});
						return started;
					},
					signIn: async ({ service, attempt }) => {
						assert.equal(service, "gmail");
						assert.equal(attempt, started);
						adopted++;
						account.set({ kind: "signedIn" });
						return null;
					},
					signOut: async () => {
						clientSetup.set({ kind: "missing" });
						account.set({ kind: "signedOut" });
						return null;
					},
				})),
				{
					serve: (host) =>
						host.serve(
							CredentialSignIn,
							(_params, _principal, _admitted, self) => ({
								flows: constant([
									{
										flow: GOOGLE_FLOW,
										methods: [
											{ method: OAUTH, label: messages.message("oauthMethod"), browser: true as const },
											{ method: SETUP_CLIENT, label: messages.message("setupClient") },
										],
									},
								]),
								attempt: self.derive([attempt.watch(self)], ([current]) => current),
								start: async () => {
									throw invalid("args", "The form must start via the account thing");
								},
								answer: async () => {
									answerCount++;
									return null;
								},
								cancel: async () => null,
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "auth"],
			facets: [{ name: googleMcpPlugin.name, facet: web }],
			address: targetPath([workspace], { kind: "thing", workspace, thing }, { kind: "settings" }),
		},
		context,
	);
	test.after(() => page.close(context));
	test.mock.method(window, "open", () => null);
	page.render(<Page />);
	const setup = await page.screen.findByRole("button", { name: "Set up Google OAuth client" });
	assert.equal(page.screen.queryByRole("button", { name: "Sign in with Google for Gmail" }), null);
	const gmail = within(page.screen.getByRole("region", { name: "Gmail" }));
	assert.ok(gmail.getByText("OAuth: Not authorized"));
	assert.ok(gmail.getByText("MCP: Enabled"));
	assert.ok(page.screen.getByText("0 of 2 enabled services have saved OAuth authorization."));
	assert.equal(adopted, 0, "an unrequested finished attempt was ignored");
	await page.user.click(setup);
	const masked = await page.screen.findByLabelText("Google OAuth Client Secret");
	assert.equal(masked.getAttribute("type"), "password");
	attempt.set(setupAttempt);
	const signIn = await gmail.findByRole("button", { name: "Sign in with Google for Gmail" });
	assert.ok(page.screen.getByRole("button", { name: "Copy redirect URI" }));
	assert.ok(page.screen.getByText("http://127.0.0.1:8765/callback"));
	await page.user.click(signIn);
	assert.ok(await gmail.findByLabelText("Paste the full callback URL"));
	assert.equal(page.screen.queryByRole("button", { name: "Doesn't work?" }), null);
	// Only report finished attempt IDs to the page; no prompt answers or credentials are used.
	attempt.set({ ...finished, attempt: started });
	await gmail.findByRole("button", { name: "Sign in to Gmail again" });
	assert.ok(gmail.getByText("OAuth: Authorization saved"));
	assert.ok(page.screen.getByText("1 of 2 enabled services have saved OAuth authorization."));
	const people = within(page.screen.getByRole("region", { name: "People / Contacts" }));
	assert.ok(people.getByText("OAuth: Authorization saved"));
	assert.ok(people.getByText("MCP: Disabled"));
	assert.equal(people.queryByRole("button", { name: /sign in/i }), null);
	const drive = within(page.screen.getByRole("region", { name: "Drive" }));
	assert.ok(drive.getByText("OAuth: Sign in again"));
	assert.ok(drive.getByText("MCP: Enabled"));
	assert.ok(drive.getByRole("button", { name: "Sign in to Drive again" }));
	await page.user.click(gmail.getByRole("switch"));
	assert.ok(await gmail.findByText("MCP: Disabled"));
	assert.ok(gmail.getByText("OAuth: Authorization saved"));
	assert.ok(page.screen.getByText("0 of 1 enabled services have saved OAuth authorization."));
	await page.user.click(await page.screen.findByRole("button", { name: "Sign out and remove saved client" }));
	await page.screen.findByRole("button", { name: "Set up Google OAuth client" });
	assert.equal(adopted, 1, "the already-used attempt wasn't replayed after the form remounted");
	assert.equal(answerCount, 0);
	assert.deepEqual(page.errors, []);
});
