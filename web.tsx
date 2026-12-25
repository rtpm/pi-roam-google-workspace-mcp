// The Google MCP account's Settings face. Auth draws the interactive sign-in (client prompts, consent link and paste
// fallback); this part only shows non-secret status and adopts the finished attempt through the account's Manage tick.

import { Button, CopyButton, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	CloudIcon,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { GoogleAccountKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { CLIENT_TARGET, GOOGLE_FLOW, GOOGLE_SERVICES, loopbackRedirect, OAUTH, SETUP_CLIENT } from "./own.ts";
import styles from "./settings.module.css";

const SETTINGS_READ = ["account", "clientSetup", "services", "grants"] as const;
const METHODS = [OAUTH] as const;
const SETUP_METHODS = [SETUP_CLIENT] as const;
const OAUTH_LABEL = {
	signedIn: "oauthSaved",
	needsSignIn: "oauthNeedsSignIn",
	missing: "oauthMissing",
	unavailable: "oauthUnavailable",
} as const;

export default defineFacet((_host, self) => {
	thingPage(self, GoogleAccountKind, {
		title: messages.message("kindTitle"),
		icon: CloudIcon,
		views: [],
		configuration: true,
		settings: { component: GoogleAccountSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});

/** Status and sign-in actions for an Admin; readers see status only. */
export function GoogleAccountSettings({
	held,
	readOnly,
	thing,
}: ThingSettingsProps<typeof GoogleAccountKind, typeof SETTINGS_READ>) {
	const { account, clientSetup, services, grants } = held.data;
	const saved = clientSetup.kind === "saved";
	const redirect =
		saved && clientSetup.callbackPort !== undefined ? loopbackRedirect(clientSetup.callbackPort) : undefined;
	const enabled = GOOGLE_SERVICES.filter(({ id }) => services[id] === true);
	const authorized = enabled.filter(({ id }) => grants[id] === "signedIn").length;
	const unavailable = !saved && account.kind === "needsSignIn";
	const manage = readOnly ? undefined : held.can.manage;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const signOut =
		manage === undefined || (!saved && account.kind === "signedOut") ? null : (
			<Button onClick={() => void action.run((ctx) => manage.signOut({}, ctx))}>{t("signOut")}</Button>
		);
	return (
		<Stack align="stretch" gap="small" data-google-mcp-settings>
			<div aria-live="polite" className={styles.summary}>
				{unavailable
					? t("unreadableClient")
					: enabled.length === 0
						? t("noEnabledServices")
						: t("authorizedSummary", authorized, enabled.length)}
			</div>
			<RowHeading>{t("clientHeading")}</RowHeading>
			<Text data-google-mcp-client={clientSetup.kind}>{t(saved ? "clientSaved" : "clientMissing")}</Text>
			{saved ? (
				redirect === undefined ? (
					<Text>{t("automaticRedirect")}</Text>
				) : (
					<Text>
						{t("fixedRedirect")} <code>{redirect}</code>{" "}
						<CopyButton aria-label={t("copyRedirect")} copiedLabel={t("copied")} value={redirect} />
					</Text>
				)
			) : null}
			{manage === undefined || action.pending ? null : (
				<SignInResume.Provider value="started-here">
					{saved ? <Text>{t("clientReplacement")}</Text> : null}
					<SignInForm
						flow={GOOGLE_FLOW}
						forThing={{ thing, target: CLIENT_TARGET, start: (_method, ctx) => manage.startClientSetup({}, ctx) }}
						label={t(saved ? "changeClient" : "setupClient")}
						methods={SETUP_METHODS}
						name="Google OAuth"
						onDone={(attempt) => void action.run((ctx) => manage.saveClient({ attempt }, ctx))}
						press="row"
					/>
				</SignInResume.Provider>
			)}
			<RowHeading>{t("serviceHeading")}</RowHeading>
			<RowNote>{t("statusNote")}</RowNote>
			{manage !== undefined && saved && enabled.length > 0 ? <RowNote>{t("callbackNote")}</RowNote> : null}
			<SignInResume.Provider value="started-here">
				<div className={styles.services}>
					{GOOGLE_SERVICES.map(({ id, label }) => {
						const on = services[id] === true;
						const oauth = unavailable ? "unavailable" : (grants[id] ?? "missing");
						return (
							<section className={styles.service} key={id} aria-label={label}>
								<RowList>
									<SwitchRow
										label={label}
										checked={on}
										description={
											<span className={styles.statuses}>
												<span className={styles.badge} data-oauth={oauth}>
													{t(OAUTH_LABEL[oauth])}
												</span>
												<span className={styles.badge}>{t(on ? "mcpOn" : "mcpOff")}</span>
											</span>
										}
										disabled={action.pending}
										onChange={
											manage === undefined
												? undefined
												: (enabled) =>
														void action.run((ctx) => manage.setService({ service: id, enabled }, ctx))
										}
									/>
								</RowList>
								{saved && on && manage !== undefined && !action.pending ? (
									<div className={styles.serviceAction}>
										<SignInForm
											flow={GOOGLE_FLOW}
											forThing={{
												thing,
												target: id,
												start: (_method, ctx) => manage.startSignIn({ service: id }, ctx),
											}}
											label={t(
												oauth === "signedIn" || oauth === "needsSignIn" ? "signInAgainFor" : "signInFor",
												label,
											)}
											methods={METHODS}
											name={label}
											onDone={(attempt) =>
												void action.run((ctx) => manage.signIn({ service: id, attempt }, ctx))
											}
											press="row"
										/>
									</div>
								) : null}
							</section>
						);
					})}
				</div>
			</SignInResume.Provider>
			{action.pending ? <Text>{t("updating")}</Text> : signOut}
			<ErrorLine text={action.error} />
			<Text>{t("setupNote")}</Text>
			<a
				href="https://developers.google.com/workspace/guides/configure-mcp-servers"
				target="_blank"
				rel="noreferrer"
			>
				{t("docs")}
			</a>
		</Stack>
	);
}
