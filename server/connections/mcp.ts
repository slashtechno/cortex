// Tools of an MCP server, such as Notion's. Cortex talks to it, so its token stays here.
import { randomBytes } from "node:crypto";
import {
  auth,
  Client,
  type ContentBlock,
  type OAuthClientProvider,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
  type StreamableHTTPClientTransportOptions,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import prettyBytes from "pretty-bytes";
import type { Tool } from "../tools/tool.ts";
import { type Connection, getConnection, listConnections, type McpData, saveConnection } from "./store.ts";

type McpConnection = Extract<Connection, { kind: "mcp" }>;

/** The tools as the server listed them last, so that an agent never waits for a server it does not use. */
export function mcpTools(connection: McpConnection): Tool[] {
  refreshNowAndThen(connection);
  return connection.data.tools.map(({ name, title, description, schema, reads }) => ({
    name,
    description,
    schema,
    parse: (input) => input,
    ...(!reads && {
      asks: (input: unknown) => ({ title: title || name, detail: JSON.stringify(input, null, 2) }),
    }),
    run: (input: unknown) => callTool(connection, name, input as Record<string, unknown>),
  }));
}

const refreshed = new Map<string, number>();

function refreshNowAndThen(connection: McpConnection) {
  if (Date.now() - (refreshed.get(connection.id) ?? 0) < 3_600_000) return;
  refreshed.set(connection.id, Date.now());
  loadTools(connection).catch(() => {}); // the last list stays, and using a tool says what is wrong
}

export async function loadTools({ user_id, id }: McpConnection) {
  const { tools } = await withServer(user_id, id, (client) => client.listTools());
  refreshed.set(id, Date.now());
  update(user_id, id, {
    tools: tools.map(({ name, title, description = "", inputSchema, annotations }) => ({
      name,
      title: title ?? annotations?.title,
      description,
      schema: inputSchema,
      reads: annotations?.readOnlyHint === true,
    })),
  });
}

async function callTool({ user_id, id }: McpConnection, name: string, input: Record<string, unknown>) {
  const call = (client: Client) =>
    client.callTool({ name, arguments: input }, { timeout: 5 * 60_000 }).catch((error) => {
      if (!(error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout)) throw error;
      throw new Error("The tool did not answer in 5 minutes. It may still be working on it.");
    });
  const result = await withServer(user_id, id, call);
  const text = result.content.map(asText).join("\n");
  if (result.isError) throw new Error(text || "The tool failed without saying why");
  return text || JSON.stringify(result.structuredContent ?? "Done.");
}

function asText(part: ContentBlock): string {
  if (part.type === "text") return part.text;
  if (part.type === "resource")
    return "text" in part.resource ? part.resource.text : unseen(part.resource.blob, part.resource.mimeType);
  if (part.type === "resource_link") return part.uri;
  return unseen(part.data, part.mimeType);
}

/** A picture or file, whose letters would only fill up the conversation. */
const unseen = (base64: string, type = "a file") =>
  `[${type}, ${prettyBytes((base64.length * 3) / 4)}, not shown]`;

/** Connects anew each time, so that a server that restarts or a laptop that sleeps leaves nothing broken. */
async function withServer<T>(userId: string, id: string, work: (client: Client) => Promise<T>): Promise<T> {
  const { name, data } = getConnection(userId, id) as McpConnection;
  try {
    await renewed(userId, id);
    const client = await connect(data.url, {
      ...(data.secret
        ? { requestInit: { headers: { authorization: `Bearer ${data.secret}` } } }
        : data.oauth.tokens && { authProvider: new SignIn(userId, id) }),
    });
    return await work(client).finally(() => client.close());
  } catch (error) {
    if (!isRefused(error)) throw error;
    throw new NeedsSignIn(
      data.secret
        ? `${name} refused its token. Enter a new one in Settings, Connections.`
        : `${name} needs you to sign in again, in Settings, Connections.`,
    );
  }
}

/** Speaks the newest MCP, or the one before it. Some older servers fail in their own way when asked for the newest, so
 * those get a second try. Once none are left, "auto" and that try can go. */
async function connect(
  url: string,
  options: StreamableHTTPClientTransportOptions,
  mode: "auto" | "legacy" = "auto",
): Promise<Client> {
  const client = new Client({ name: "Cortex", version: "1" }, { versionNegotiation: { mode } });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), options));
    return client;
  } catch (error) {
    await client.close().catch(() => {});
    if (mode === "legacy" || isRefused(error)) throw error;
    return connect(url, options, "legacy");
  }
}

const isRefused = (error: unknown) =>
  error instanceof UnauthorizedError || (error instanceof SdkHttpError && error.status === 401);

export class NeedsSignIn extends Error {}

// ---- signing in with OAuth ----

const renewals = new Map<string, Promise<unknown>>();

/** Renews a sign-in that has ended, once for all who need it: servers take a second use of the same renewal for theft. */
async function renewed(userId: string, id: string) {
  let renewal = renewals.get(id);
  if (!renewal) {
    const { data } = getConnection(userId, id) as McpConnection;
    if (!data.oauth.tokens?.refresh_token || !data.oauth.ends || Date.now() < data.oauth.ends) return;
    renewal = auth(new SignIn(userId, id), { serverUrl: data.url }).finally(() => renewals.delete(id));
    renewals.set(id, renewal);
  }
  await renewal;
}

/** The page of the server where the user agrees, or nothing if it lets Cortex in already. */
export async function startSignIn(userId: string, id: string, redirect: string): Promise<string | undefined> {
  const { data } = getConnection(userId, id) as McpConnection;
  // Cortex registers itself with the address it is used at. At another address it has to register again.
  update(userId, id, {
    oauth:
      data.oauth.redirect === redirect
        ? { ...data.oauth, tokens: undefined, found: undefined }
        : { redirect, client: data.client },
  });
  const signIn = new SignIn(userId, id, true);
  try {
    // A server says where to sign in when it refuses a request, which for some is only the list of tools.
    const client = await connect(data.url, { authProvider: signIn });
    await client.listTools().finally(() => client.close());
  } catch (error) {
    if (error instanceof UnauthorizedError) return signIn.page;
    throw new Error(
      `Cortex cannot sign in there: ${(error as Error).message}. If the server gives out tokens, use one, or else the client ID of an app you create there.`,
    );
  }
}

/** Ends what startSignIn began. state says which connection it was for, and iss which server sent the user back. */
export async function finishSignIn(userId: string, state: string, code: string, iss?: string) {
  const connection = listConnections(userId).find(
    (one) => one.kind === "mcp" && one.data.oauth.state === state,
  );
  if (connection?.kind !== "mcp" || !state)
    throw new Error("This sign-in was not started here, or is too old");
  const { id, data } = connection;
  await auth(new SignIn(userId, id), { serverUrl: data.url, authorizationCode: code, iss });
  const { oauth } = (getConnection(userId, id) as McpConnection).data;
  update(userId, id, { oauth: { ...oauth, state: undefined, verifier: undefined } });
  await loadTools(connection);
  return id;
}

function update(userId: string, id: string, changes: Partial<McpData>) {
  const connection = getConnection(userId, id) as McpConnection;
  saveConnection({ ...connection, data: { ...connection.data, ...changes } });
}

/** What the MCP library asks for during a sign-in, kept with the connection. */
class SignIn implements OAuthClientProvider {
  page?: string;
  private readonly userId: string;
  private readonly id: string;
  private readonly userIsHere: boolean;
  constructor(userId: string, id: string, userIsHere = false) {
    this.userId = userId;
    this.id = id;
    this.userIsHere = userIsHere;
  }

  private get saved() {
    return (getConnection(this.userId, this.id) as McpConnection).data.oauth;
  }
  private save(changes: Partial<McpData["oauth"]>) {
    update(this.userId, this.id, { oauth: { ...this.saved, ...changes } });
  }

  get redirectUrl() {
    return this.saved.redirect;
  }
  get clientMetadata() {
    return {
      client_name: "Cortex",
      redirect_uris: [this.saved.redirect ?? ""],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
    };
  }
  clientInformation = () => this.saved.client;
  saveClientInformation = (client: McpData["oauth"]["client"]) => this.save({ client });
  tokens = () => this.saved.tokens;
  saveTokens = (tokens: NonNullable<McpData["oauth"]["tokens"]>) => {
    // The library also saves the old ones again, with a note of whose they are. They do not last longer for that.
    if (tokens.access_token === this.saved.tokens?.access_token) return this.save({ tokens });
    // A minute early, so that it does not end on the way.
    this.save({ tokens, ends: tokens.expires_in && Date.now() + (tokens.expires_in - 60) * 1000 });
  };
  state() {
    if (!this.userIsHere) throw new UnauthorizedError(); // an agent cannot agree for the user
    const state = randomBytes(24).toString("base64url");
    this.save({ state });
    return state;
  }
  redirectToAuthorization = (page: URL) => {
    this.page = page.href;
  };
  discoveryState = () => this.saved.found;
  saveDiscoveryState = (found: McpData["oauth"]["found"]) => this.save({ found });
  saveCodeVerifier = (verifier: string) => this.save({ verifier });
  codeVerifier = () => this.saved.verifier ?? "";
  invalidateCredentials(what: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (what === "all" || what === "client") this.save({ client: undefined });
    if (what === "all" || what === "tokens") this.save({ tokens: undefined });
  }
}
