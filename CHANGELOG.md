# Changelog

## [0.3.0]

- First public release of Google Workspace MCP for Pi Roam.
- Native opt-in service switches and separate OAuth grants for the nine Google Workspace MCP services.
- Configure one shared OAuth client in Pi Secrets before signing in. Failed or cancelled authorization attempts do not erase it.
- Copy the fixed redirect URI from Settings when configured. Paste the result directly in the sign-in form if the automatic loopback return is unavailable.
- See which services have saved OAuth authorization, independently of whether each MCP server is enabled.
