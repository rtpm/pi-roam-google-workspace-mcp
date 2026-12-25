import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, sleep, until } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { OneThing, Things, thingIdFor } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { owner, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type GoogleAccountId, GoogleAccountKind } from "../contract.ts";
import { CLIENT_TARGET } from "../own.ts";
import { googleMcpPlugin } from "../plugin.ts";

it("opens its source without a Settings hold, reconciles all nine keyed servers, and starts only a thing-bound attempt", async (test) => {
	// No requests leave this process; any native MCP connection receives a synthetic 401 instead.
	test.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
	// Keep the tested plugin's root separate from the built-in plugins nested under this project's node_modules.
	const fixture = await mkdtemp(join(tmpdir(), "google-mcp-"));
	test.after(() => rm(fixture, { recursive: true, force: true }));
	for (const name of [
		"plugin.json",
		"package.json",
		"contract.ts",
		"own.ts",
		"plugin.ts",
		"messages.ts",
		"account.ts",
		"credential.ts",
		"mcp.ts",
		"server.ts",
		"sign-in-flow.ts",
		"web.tsx",
		"settings.module.css",
	]) {
		await copyFile(new URL(`../${name}`, import.meta.url), join(fixture, name));
	}
	const server = await testServer({ plugins: [fixture] }, within("start isolated Pi", BACKGROUND_CONTEXT));
	try {
		const ctx = within("Google MCP startup and switches", BACKGROUND_CONTEXT);
		const { workspace, gmail, account } = await server.host.root(async (root) => {
			const things = await root.get(Things, {});
			const workspace = await things.pi({}, root);
			const gmail = thingIdFor(workspace, McpServerKind, googleMcpPlugin.id("workspace-gmail"));
			while ((await things.nameOf({ thing: gmail }, root)) === null) await sleep(20, root);
			assert.equal(await things.nameOf({ thing: gmail }, root), "gmail");
			const one = await root.get(OneThing, { kind: GoogleAccountKind.name });
			const account = (await until(one.thing, (id) => id !== "", root)) as GoogleAccountId;
			assert.equal(await things.nameOf({ thing: account }, root), "Google Workspace MCP");
			return { workspace, gmail, account };
		}, ctx);
		const person = await owner(server, ctx);
		const client = await server.client(person, ctx);
		const hasGmail = () =>
			server.host.root(
				async (root) => (await (await root.get(Things, {})).nameOf({ thing: gmail }, root)) !== null,
				ctx,
			);
		await client.root(async (page) => {
			const held = await page.get(GoogleAccountKind.contract, { workspace, thing: account });
			assert.equal(held.account?.value.kind, "signedOut");
			assert.equal(await hasGmail(), true);
			await held.setService!({ service: "gmail", enabled: false }, page);
			assert.equal(await hasGmail(), false);
			await assert.rejects(held.startSignIn!({ service: "gmail" }, page), /Enable the Google service/);
			await assert.rejects(held.setService!({ service: "classroom", enabled: true }, page));
			const endpoints = {
				gmail: "https://gmailmcp.googleapis.com/mcp/v1",
				drive: "https://drivemcp.googleapis.com/mcp/v1",
				docs: "https://docsmcp.googleapis.com/mcp/v1",
				sheets: "https://sheetsmcp.googleapis.com/mcp/v1",
				slides: "https://slidesmcp.googleapis.com/mcp/v1",
				calendar: "https://calendarmcp.googleapis.com/mcp/v1",
				chat: "https://chatmcp.googleapis.com/mcp/v1",
				tasks: "https://tasksmcp.googleapis.com/mcp/v1",
				people: "https://people.googleapis.com/mcp/v1",
			};
			const nameOf = (thing: typeof gmail) =>
				server.host.root(async (root) => (await root.get(Things, {})).nameOf({ thing }, root), ctx);
			for (const [service, url] of Object.entries(endpoints)) {
				const key = googleMcpPlugin.id(`workspace-${service}`);
				const thing = thingIdFor(workspace, McpServerKind, key);
				assert.equal(await nameOf(thing), null);
				await held.setService!({ service, enabled: true }, page);
				assert.equal(await nameOf(thing), service);
				const mcp = await page.get(McpServerKind.contract, { workspace, thing });
				assert.deepEqual(mcp.transport?.value, { kind: "http", url });
				assert.ok(mcp.source?.value?.label.key === "mcpSource");
				await held.setService!({ service, enabled: false }, page);
				assert.equal(await nameOf(thing), null);
			}
			await held.setService!({ service: "gmail", enabled: true }, page);
			assert.equal(await hasGmail(), true, "the same key is used again");
			assert.deepEqual(held.clientSetup!.value, { kind: "missing" });
			await assert.rejects(held.startSignIn!({ service: "gmail" }, page), /Save the Google OAuth client/);
			const setup = await held.startClientSetup!({}, page);
			await server.host.root(async (root) => {
				const signIns = await root.get(CredentialSignIns, { person: person.person });
				const answer = async (label: string, value: string) => {
					const state = await until(
						signIns.attempt,
						(state) =>
							state?.status === "working" &&
							state.prompt?.said.kind === "theirs" &&
							state.prompt.said.text.includes(label),
						root,
					);
					assert.ok(state?.status === "working" && state.prompt !== null);
					assert.ok(state.attempt === setup && state.thing === account && state.target === CLIENT_TARGET);
					await signIns.answer({ prompt: state.prompt.prompt, value }, root);
				};
				await answer("Client ID", `test-${randomUUID()}.apps.googleusercontent.com`);
				await answer("Loopback port", "");
				await answer("Client Secret", randomUUID());
				await until(signIns.attempt, (state) => state?.status === "done" && state.attempt === setup, root);
			}, ctx);
			await held.saveClient!({ attempt: setup }, page);
			await until(held.clientSetup!, (setup) => setup.kind === "saved", page);
			assert.deepEqual(held.grants!.value, {}, "the OAuth client was saved before consent");
			for (let retry = 0; retry < 2; retry++) {
				const attempt = await held.startSignIn!({ service: "gmail" }, page);
				await server.host.root(async (root) => {
					const signIns = await root.get(CredentialSignIns, { person: person.person });
					const ended = await until(
						signIns.attempt,
						(state) => state?.attempt === attempt && state.status === "ended",
						root,
					);
					assert.ok(ended?.thing === account && ended.target === "gmail");
				}, ctx);
				assert.equal(held.clientSetup!.value.kind, "saved", "OAuth failure does not erase the saved client");
			}
		}, ctx);
	} finally {
		await server.close(BACKGROUND_CONTEXT);
	}
});
