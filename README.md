# Google Workspace MCP

A native Pi Roam plugin for Google's [generally available Workspace MCP servers](https://developers.google.com/workspace/guides/configure-mcp-servers): Gmail, Drive, Docs, Sheets, Slides, Calendar, Chat, Tasks, and People / Contacts. No proxy or stdio helper. This is an independent plugin, not an official Google integration.

> **Gmail limitation:** Sending mail to new recipients that Google has not already approved is not supported. When Google requires interactive approval, Pi Roam cannot complete it. Create a draft and send it manually in Gmail instead.

## Install

From a clone of this repository, with Pi Roam installed:

```sh
pi-roam plugin install "$PWD"
```

You can also add the checkout folder under **Plugins → Sources**. The plugin registers **Google Workspace MCP** in Global, with Gmail enabled and no saved authorizations. If you already configured other MCP servers for the same Google services, avoid duplicate tool namespaces. This plugin does not import their grants or read their configuration.

## Set up Google Personal mode

Google's Workspace MCP servers require **your own Google OAuth app**. For one Google account, the easiest route is [Personal mode onboarding for a Desktop app](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true) in Google Cloud Console.

1. Sign in to Google Cloud with the same account you want to use in Pi. Select an existing Personal mode project or create a new project.
2. Give the app a name. Keep **Application type → Desktop app** and **Use this client for an AI-powered agent** selected. Desktop apps don't need a fixed redirect URI for this plugin.
3. Review Google's User Data Policy and continue. Google creates the OAuth client and enables core Workspace APIs and MCP services. Copy its **Client ID** and **Client Secret** for Pi. If an API for a service you want is not enabled, follow [Google's setup guide](https://developers.google.com/workspace/guides/configure-mcp-servers) to enable it and its MCP service in the same project.

If you use an existing **Web application** client instead, it still needs the AI-powered-agent setting. Register the exact authorized redirect URI `http://127.0.0.1:<port>/callback` in Google Cloud, for example `http://127.0.0.1:8765/callback`.

## Connect in Pi Roam

1. Open **Global → Things → Google Workspace MCP → Settings → Set up Google OAuth client**. Enter the **Client ID**, leave **Loopback port** blank for **Desktop app**, then enter the **Client Secret** and press **Continue** to save. For **Web application**, enter just the port (e.g. `8765`); Settings shows the fixed redirect URI with a copy button.
2. Turn on the services you need. Gmail starts enabled. Each switch controls a keyed native MCP server with its own address and default tool namespace (`mcp__gmail__…`, `mcp__people__…`, etc.). Turning it off stops providing a bearer for that service and removes the server; it does not erase its grant.
3. Choose **Sign in with Google** for an enabled service and approve access in Google's tab. Pi finishes automatically if the browser reaches the loopback listener. If the page cannot load, copy its full address (`http://127.0.0.1:…/callback?…`) into the visible callback URL field under the Google link in the same attempt, and press **Continue**. Start the next service after the previous attempt finishes. A failed or cancelled OAuth attempt leaves the saved client unchanged.
4. **Change Google OAuth client** updates the saved client. Changing the ID or secret discards the prior service grants; changing only the port retains them. **Sign out and remove saved client** removes the client and all service grants locally. To revoke consent at Google, use Google's account settings.

Each service row shows **OAuth** (authorization saved, not authorized, or sign in again) separately from **MCP** (enabled or disabled). Authorization remains visible when you turn the service off. The OAuth badge reflects the locally saved authorization, not a live check, an email address, or a guarantee of tool permissions. See the individual MCP server's Settings for live connection status.

The account stores one OAuth client and separate service grants in Pi Secrets. The repository contains neither credentials nor an authorization. Enter secrets and return URLs only in the Pi form, never in chat, configuration files, or logs. Settings and ordinary thing state show status and switches only. The created MCP servers live in Global; review who can use them before granting access to your Workspace data. The OAuth flow uses Pi Auth and pi-mcp, including offline consent and expiry-based refresh. It requests the configure guides' baseline scopes, not every optional scope. For example, Gmail `create_filter` needs `gmail.settings.basic`, and Chat `create_conversation` with `historyOn` needs `chat.spaces`; those additional scopes are not requested here. Google additionally requires a Chat app for Chat writes. Google documents People / Contacts at `https://people.googleapis.com/mcp/v1`, not a `contactsmcp` hostname.

## Limitations in Pi Roam 1.10 and 1.11

- **Bearer and refresh:** `mcp.ts` contributes `McpSignInSources`. Pi's sourced HTTP connection in `plugins/mcp/connection.ts` checks that the current transport matches `source.url()` and calls `source.token(context)` before each request. It can attach a valid token, and `credential.ts` can use pi-mcp to refresh near recorded expiry. However, the `McpSignInSource` contract in `plugins/mcp/contract.server.ts` does not expose a server's authentication challenge or an `onUnauthorized` callback. The sourced transport is configured with only `{ token }`; it cannot refresh or retry *because* a server rejected a token or asked for more scope. A revoked grant requires a new sign-in for that service. An early rejection cannot be recovered automatically by this integration; reconnect may use a token that has since been renewed. Insufficient scope requires consent granting that scope; retrying the same baseline flow cannot add an omitted optional scope.
- **Approval prompts:** The sourced connection creates a native MCP client without advertising form elicitation or registering an `elicitation/create` handler. Google tools that require interactive confirmation on the official `/mcp/v1` endpoints cannot complete that confirmation. In particular, [Google can require confirmation](https://developers.google.com/workspace/guides/mcp-elicitation) for email to unapproved recipients, commonly external recipients under Workspace policy. Those calls can fail with `MissingRequiredClientCapability`. This does not block all Gmail tools: reads and private drafts normally do not require this approval, subject to Google's policy and the granted scopes. The plugin does not change endpoints or bypass approval.

For upstream: the sourced connection needs an address-bound auth-provider interface that can receive challenges, retry via pi-mcp, and settle refresh writes. Supporting Google confirmation prompts also requires native client capability negotiation, request handling, and a way to ask the person and return their decision. Neither is expressible through this release's source extension point.

## Development

Use Node 26.15.1 or later. The development lockfile uses Pi Roam 1.11.0 from the public npm registry. The plugin declares Pi Roam 1.10 or later in the 1.x series as its runtime peer.

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

The tests use isolated Pi instances, mocked HTTP responses, and synthetic OAuth test data. They do not authenticate with Google or call its tools. For a live smoke test, sign in to a single enabled service and try a read-only operation that does not require approval.
