// The seeded Google MCP account on the server. Auth owns the interactive attempt; this kind only adopts a finished
// attempt behind Manage and keeps the resulting envelope in Secrets.

import { type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { GoogleAccountKind } from "./contract.ts";
import { GoogleCredential } from "./credential.ts";
import { GoogleMcpServices } from "./mcp.ts";
import { CLIENT_TARGET, GOOGLE_FLOW, OAUTH, SETUP_CLIENT, serviceOf } from "./own.ts";

export function serveAccount(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, GoogleAccountKind, {
		implement: ({ thing, caller, self }) => {
			const credential = self.get(GoogleCredential, {});
			const mcp = self.get(GoogleMcpServices, {});
			const person = () => {
				if (caller.kind !== "person") throw invalid("args", "google-mcp: only a person signs in to Google");
				return caller.person;
			};
			const canSignIn = (id: string) => {
				const service = serviceOf(id);
				if (service === undefined || mcp.enabled.value[id] !== true)
					throw invalid("args", "Enable the Google service in Settings before signing in.");
				return person();
			};
			return {
				account: () => credential.current,
				clientSetup: () => credential.clientSetup,
				services: () => mcp.enabled,
				grants: () => credential.grants,
				startClientSetup: async (_args, ctx) => {
					const signIns = await ctx.get(CredentialSignIns, { person: person() });
					return signIns.start(
						{
							flow: GOOGLE_FLOW,
							method: SETUP_CLIENT,
							thing,
							target: { key: CLIENT_TARGET, value: CLIENT_TARGET },
						},
						ctx,
					);
				},
				saveClient: ({ attempt }, ctx) => credential.saveClient({ person: person(), thing, attempt }, ctx),
				setService: (args, ctx) => {
					person();
					return mcp.setEnabled(args, ctx);
				},
				startSignIn: async ({ service }, ctx) => {
					const who = canSignIn(service);
					if (credential.clientSetup.value.kind !== "saved")
						throw invalid("args", "Save the Google OAuth client in Settings before signing in.");
					const signIns = await ctx.get(CredentialSignIns, { person: who });
					return signIns.start(
						{ flow: GOOGLE_FLOW, method: OAUTH, thing, target: { key: service, value: service } },
						ctx,
					);
				},
				signIn: ({ service, attempt }, ctx) =>
					credential.adopt({ person: canSignIn(service), thing, service, attempt }, ctx),
				signOut: (_args, ctx) => {
					person();
					return credential.clear({ thing }, ctx);
				},
			};
		},
	});
}
