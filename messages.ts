// The plugin's texts people read.

import { googleMcpPlugin } from "./plugin.ts";

export const messages = googleMcpPlugin.messages({
	en: {
		kindTitle: "Google MCP",
		tickManage: "Manage the Google MCP sign-in",
		mcpSource: "Google OAuth (Google MCP plugin)",
		mcpSignedOut: "Sign in to Google in Google Workspace MCP Settings.",
		oauthMethod: "Google OAuth in the browser",
		clientHeading: "Shared Google OAuth client",
		setupClient: "Set up Google OAuth client",
		changeClient: "Change Google OAuth client",
		clientMissing: "Save one client before signing in to any Google service.",
		clientSaved: "Client saved in Pi Secrets. All services use it, even if a sign-in fails.",
		clientReplacement:
			"Using a different Client ID or Client Secret removes the saved service authorizations. Changing only the port keeps them.",
		fixedRedirect: "Authorized redirect URI (register exactly this address in Google Cloud):",
		automaticRedirect: "Desktop app: Pi chooses the loopback port automatically.",
		copyRedirect: "Copy redirect URI",
		copied: "Copied",
		callbackNote:
			"Sign in to one service at a time. If the Google tab ends on an address that won't load, copy the full URL and paste it into the field shown below that service’s Google link.",
		serviceHeading: "Google services and authorization",
		authorizedSummary: (saved: number, enabled: number) =>
			`${saved} of ${enabled} enabled services have saved OAuth authorization.`,
		noEnabledServices: "No MCP services are enabled.",
		statusNote:
			"OAuth shows what Pi has saved. The MCP switch only enables the server; it does not sign you in or remove saved authorization. See the individual MCP server’s Settings for its live connection status.",
		unreadableClient:
			"Pi could not read the saved Google credentials. Remove the saved client before setting it up again.",
		oauthSaved: "OAuth: Authorization saved",
		oauthMissing: "OAuth: Not authorized",
		oauthNeedsSignIn: "OAuth: Sign in again",
		oauthUnavailable: "OAuth: Status unavailable",
		mcpOn: "MCP: Enabled",
		mcpOff: "MCP: Disabled",
		signInFor: (service: string) => `Sign in with Google for ${service}`,
		signInAgainFor: (service: string) => `Sign in to ${service} again`,
		signOut: "Sign out and remove saved client",
		updating: "Updating Google Workspace MCP Settings…",
		setupNote:
			"Enable each service's required APIs in Google Cloud and use an OAuth client configured for an AI-powered agent. Authorize each enabled service separately.",
		docs: "Google's Workspace MCP setup guide",
	},
});
