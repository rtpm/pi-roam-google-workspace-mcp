// The Google MCP account (`workspace.google.workspace-account`): one seeded thing at Global. Its credential never appears in
// state: only whether Pi is signed in. Auth runs the sign-in; this kind adopts the
// finished attempt behind Manage.

import {
	admin,
	bool,
	type IdOf,
	int,
	lit,
	map,
	method,
	obj,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { googleMcpPlugin } from "./plugin.ts";

/** Only status reaches the account page. */
export const AccountState = union([
	obj({ kind: lit("signedOut") }),
	obj({ kind: lit("signedIn") }),
	obj({ kind: lit("needsSignIn") }),
]);

export type AccountState = Static<typeof AccountState>;

/** No client ID or secret is exposed; the administrator can copy the fixed redirect address if configured. */
export const CallbackPort = int({ min: 1024, max: 65535 });
export const ClientSetup = union([
	obj({ kind: lit("missing") }),
	obj({ kind: lit("saved"), callbackPort: opt(CallbackPort) }),
]);
export type ClientSetup = Static<typeof ClientSetup>;

export const GrantStatus = union([lit("signedIn"), lit("needsSignIn")]);
export type GrantStatus = Static<typeof GrantStatus>;

/** Pi's one Google MCP sign-in, seeded at Global and fixed there. */
export const GoogleAccountKind = googleMcpPlugin.thing("workspace-account", {
	version: 1,
	seed: { name: "Google Workspace MCP", input: {} },
	input: obj({}),
	state: { account: AccountState, clientSetup: ClientSetup, services: map(bool()), grants: map(GrantStatus) },
	methods: {
		/** Starts masked client setup without contacting Google. */
		startClientSetup: method(obj({}), AttemptId),
		/** Saves the caller's finished client setup independently of OAuth consent. */
		saveClient: method(obj({ attempt: AttemptId })),
		/** Enables or removes this plugin's keyed MCP server for an available service. */
		setService: method(obj({ service: str(), enabled: bool() })),
		/** Starts Auth's attempt for this thing behind the Manage tick. */
		startSignIn: method(obj({ service: str() }), AttemptId),
		/** Adopts the caller's finished Google OAuth attempt and keeps its credential in Pi Secrets. */
		signIn: method(obj({ service: str(), attempt: AttemptId })),
		/** Removes the kept credential and stops the MCP server's authenticated requests. */
		signOut: method(obj({})),
	},
	ticks: {
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			gives: [
				"account",
				"clientSetup",
				"services",
				"grants",
				"startClientSetup",
				"saveClient",
				"setService",
				"startSignIn",
				"signIn",
				"signOut",
			],
			atLeast: admin,
		},
	},
});

export type GoogleAccountId = IdOf<typeof GoogleAccountKind>;
