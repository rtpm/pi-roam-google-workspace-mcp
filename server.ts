// The Google MCP plugin on the server: the seeded account, its Secrets-backed credential, Auth's Google OAuth flow,
// and the Workspace MCP servers signed in through the plugin's native MCP sign-in source.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { CredentialFlows } from "@earendil-works/pi-roam/v1/server/auth";
import { serveAccount } from "./account.ts";
import { serveCredential } from "./credential.ts";
import { serveGoogleMcp } from "./mcp.ts";
import { googleSignInFlow } from "./sign-in-flow.ts";

export default defineFacet((host, self) => {
	serveCredential(host);
	serveGoogleMcp(host);
	serveAccount(host);
	self.contribute(CredentialFlows, [googleSignInFlow()]);
});
