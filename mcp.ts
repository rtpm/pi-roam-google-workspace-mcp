// The plugin's keyed MCP servers. The native source is live before its onLive make runs; a seeded account alone does
// not hold its Settings implementation open. Pi itself owns the HTTP transport and the MCP connection.

import { bool, type FacetHost, invalid, map, method, obj, type PiRoamPrincipal, str } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { makeThing, Things, thingIdFor } from "@earendil-works/pi-roam/v1/server";
import { McpSignInSources } from "@earendil-works/pi-roam/v1/server/mcp";
import { GoogleCredential } from "./credential.ts";
import { messages } from "./messages.ts";
import { GOOGLE_SERVICES, type GoogleService, type ServiceId } from "./own.ts";
import { googleMcpPlugin } from "./plugin.ts";

export const GoogleMcpServices = googleMcpPlugin.local("mcp-services", {
	version: 1,
	params: {},
	members: {
		enabled: map(bool()),
		setEnabled: method(obj({ service: str(), enabled: bool() })),
	},
});

const Switches = googleMcpPlugin.table("mcp-services", {
	version: 1,
	columns: { service: str(), enabled: bool() },
	key: ["service"],
});

/** Use stable per-service keys; do not adopt servers configured outside this plugin. */
const serviceKey = (id: ServiceId) => googleMcpPlugin.id(`workspace-${id}`);

export function serveGoogleMcp(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(GoogleMcpServices, (_params, self) => {
		const credential = self.get(GoogleCredential, {});
		const things = self.get(Things, {});
		const rows = self.table(Switches);
		const enabled = self.writable<Readonly<Record<string, boolean>>>({});
		const changes = self.writable(0);
		let line = Promise.resolve<unknown>(undefined);

		const inOrder = <T>(fn: () => Promise<T>): Promise<T> => {
			const next = line.then(fn, fn);
			line = next.catch(() => undefined);
			return next;
		};
		const wake = () => changes.set(changes.value + 1);
		self.on(credential.changes, wake);
		self.open(
			async (ctx) => {
				const initial: Record<string, boolean> = {};
				for (const { id } of GOOGLE_SERVICES) {
					const row = await self.tx((tx) => tx.get(rows, { service: id }), ctx);
					initial[id] = row?.enabled ?? id === "gmail";
				}
				enabled.set(initial);
			},
			() => {},
		);

		self.contribute(
			McpSignInSources,
			GOOGLE_SERVICES.map((service) => ({
				source: serviceKey(service.id),
				maker: googleMcpPlugin.name,
				label: messages.message("mcpSource"),
				signedOut: messages.message("mcpSignedOut"),
				url: () => (enabled.value[service.id] ? service.url : undefined),
				token: async (context) => {
					if (!enabled.value[service.id]) return undefined;
					const value = await credential.token({ service: service.id }, context);
					return enabled.value[service.id] ? (value ?? undefined) : undefined;
				},
				changes,
				// A manual deletion remains in effect until the service is re-enabled or the plugin next starts.
				gone: async () => {},
			})),
		);

		const follow = async (service: GoogleService, ctx: Parameters<typeof things.pi>[1]) => {
			const workspace = await things.pi({}, ctx);
			const key = serviceKey(service.id);
			if (enabled.value[service.id]) {
				await makeThing(
					things,
					McpServerKind,
					{
						workspace,
						name: service.id,
						input: { transport: { kind: "http", url: service.url }, source: serviceKey(service.id) },
						by: { kind: "plugin", plugin: googleMcpPlugin.name },
						key,
					},
					ctx,
				);
			} else {
				const thing = thingIdFor(workspace, McpServerKind, key);
				if ((await things.nameOf({ thing }, ctx)) !== null) await things.remove({ thing }, ctx);
			}
		};
		// Opening runs before a registry contribution goes live. Make checks the live source's maker and URL.
		for (const service of GOOGLE_SERVICES) self.onLive((ctx) => inOrder(() => follow(service, ctx)));
		return {
			enabled: self.derive([enabled], ([value]) => value),
			setEnabled: ({ service: id, enabled: on }, ctx) =>
				inOrder(async () => {
					const service = GOOGLE_SERVICES.find((service) => service.id === id);
					if (service === undefined) throw invalid("args", "Unknown Google MCP service.");
					await self.tx((tx) => tx.put(rows, { service: id, enabled: on }), ctx);
					enabled.set({ ...enabled.value, [id]: on });
					wake();
					await follow(service, ctx);
					return null;
				}),
		};
	});
}
