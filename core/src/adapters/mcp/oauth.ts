// The OAuthClientProvider the MCP SDK needs, over the sealed state on a connection row. Only `authorize` may start a flow.
import { randomBytes } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { NeedsAuth, type OAuthStore } from "../../ports/connections.ts";

export class StoredOAuth implements OAuthClientProvider {
  authorizationUrl: string | undefined;

  constructor(
    private readonly store: OAuthStore,
    private readonly redirect: string | undefined,
    // A refresh outside the Settings flow must never start a new one: that would overwrite a consent in progress.
    private readonly interactive: boolean,
  ) {}

  private update(fn: (s: ReturnType<OAuthStore["load"]>) => void) {
    const s = this.store.load();
    fn(s);
    this.store.save(s);
  }

  get redirectUrl(): string {
    const url = this.redirect ?? this.store.load().redirectUrl;
    if (!url) throw new NeedsAuth("Connect it in Settings, Connections.");
    return url;
  }

  get clientMetadata(): OAuthClientMetadata {
    return { client_name: "Cortex", redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
  }

  state(): string {
    if (!this.interactive) {
      // The SDK drops the tokens when they are refused, so one still here means the refresh itself failed.
      if (this.tokens()?.refresh_token) throw new Error("The connection's sign-in could not be renewed. Try again later, or sign out and connect it again in Settings, Connections.");
      throw new NeedsAuth("The connection's sign-in expired. Connect it again in Settings, Connections.");
    }
    const state = randomBytes(24).toString("hex");
    this.update((s) => void (s.state = state));
    return state;
  }

  clientInformation() {
    return this.store.load().client as OAuthClientInformationMixed | undefined;
  }

  saveClientInformation(info: OAuthClientInformationMixed) {
    this.update((s) => void (s.client = info as Record<string, unknown>));
  }

  tokens() {
    return this.store.load().tokens as OAuthTokens | undefined;
  }

  saveTokens(tokens: OAuthTokens) {
    this.update((s) => void (s.tokens = tokens as Record<string, unknown>));
  }

  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url.toString();
  }

  saveCodeVerifier(verifier: string) {
    this.update((s) => void (s.verifier = verifier));
  }

  codeVerifier(): string {
    const v = this.store.load().verifier;
    if (!v) throw new NeedsAuth("No authorization is in progress. Start it again in Settings, Connections.");
    return v;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    this.update((s) => {
      // A client the user entered cannot be registered again, so it stays.
      if ((scope === "all" || scope === "client") && !s.clientStatic) delete s.client;
      if (scope === "all" || scope === "tokens") delete s.tokens;
      if (scope === "all" || scope === "verifier") delete s.verifier;
    });
  }
}
