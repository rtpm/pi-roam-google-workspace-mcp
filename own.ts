// Names and fixed Google endpoints shared by the plugin's facets. This is not public plugin API.

import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { GoogleAccountKind } from "./contract.ts";

export const GOOGLE_FLOW = flowOf(GoogleAccountKind);
export const OAUTH = "oauth";
export const SETUP_CLIENT = "setup-client";
export const CLIENT_TARGET = "oauth-client";

export const loopbackRedirect = (port: number) => `http://127.0.0.1:${port}/callback`;

export const GMAIL_MCP_URL = "https://gmailmcp.googleapis.com/mcp/v1";

/** Google's published OpenID discovery document, used by pi-mcp as authorization-server metadata. */
export const GOOGLE_AUTH_METADATA_URL = "https://accounts.google.com/.well-known/openid-configuration";

const SCOPE = "https://www.googleapis.com/auth/";
const DRIVE = ["drive.readonly", "drive.file"];

/** The official GA services and baseline consent scopes from Google's product configure guides.
 * Tool-specific scopes are not requested by default (for example gmail.settings.basic for create_filter).
 */
export const GOOGLE_SERVICES = [
	{ id: "gmail", label: "Gmail", url: GMAIL_MCP_URL, scopes: ["gmail.readonly", "gmail.compose", "gmail.modify"] },
	{ id: "drive", label: "Drive", url: "https://drivemcp.googleapis.com/mcp/v1", scopes: DRIVE },
	{
		id: "docs",
		label: "Docs",
		url: "https://docsmcp.googleapis.com/mcp/v1",
		scopes: [...DRIVE, "documents.readonly", "documents"],
	},
	{
		id: "sheets",
		label: "Sheets",
		url: "https://sheetsmcp.googleapis.com/mcp/v1",
		scopes: [...DRIVE, "spreadsheets.readonly", "spreadsheets"],
	},
	{
		id: "slides",
		label: "Slides",
		url: "https://slidesmcp.googleapis.com/mcp/v1",
		scopes: [...DRIVE, "presentations.readonly", "presentations"],
	},
	{
		id: "calendar",
		label: "Calendar",
		url: "https://calendarmcp.googleapis.com/mcp/v1",
		scopes: [
			"calendar.calendarlist.readonly",
			"calendar.events.freebusy",
			"calendar.events.readonly",
			"calendar.events",
		],
	},
	{
		id: "chat",
		label: "Chat",
		url: "https://chatmcp.googleapis.com/mcp/v1",
		scopes: [
			"chat.spaces.readonly",
			"chat.memberships.readonly",
			"chat.messages.readonly",
			"chat.messages.create",
			"chat.users.readstate",
			"chat.users.spacesettings",
			"chat.memberships",
			"chat.messages.reactions.create",
			"chat.spaces.create",
		],
	},
	{ id: "tasks", label: "Tasks", url: "https://tasksmcp.googleapis.com/mcp/v1", scopes: ["tasks.readonly", "tasks"] },
	{
		id: "people",
		label: "People / Contacts",
		url: "https://people.googleapis.com/mcp/v1",
		scopes: ["directory.readonly", "userinfo.profile", "contacts.readonly"],
	},
] as const;

export type GoogleService = (typeof GOOGLE_SERVICES)[number];
export type ServiceId = GoogleService["id"];

export function serviceOf(id: unknown): GoogleService | undefined {
	return GOOGLE_SERVICES.find((service) => service.id === id);
}

/** Supply an explicit client for both code exchange and refresh. With an ID pi-mcp never registers a client. */
export function googleOAuthSettings(
	service: GoogleService,
	client: { clientId: string; clientSecret: string; callbackPort?: number },
) {
	return {
		...client,
		scope: service.scopes.map((scope) => SCOPE + scope).join(" "),
		authServerMetadataUrl: new URL(GOOGLE_AUTH_METADATA_URL),
	};
}

export function isGoogleClientId(value: unknown): value is string {
	return typeof value === "string" && /^[a-z0-9-]+\.apps\.googleusercontent\.com$/.test(value);
}
