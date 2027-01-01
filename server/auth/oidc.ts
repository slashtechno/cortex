// Signing in through a login server the user already runs, with OpenID Connect: Tinyauth, Pocket ID, Authentik and the like.
// The settings below turn it on, and it is then the only way in unless CORTEX_OIDC_ONLY is false. The page asks for the login server's address, goes there,
// and comes back to /oidc/callback with a code, which is traded here for the person's username.
// Who gets in is still decided here: that username has to be the name of somebody in Settings, People.
import {
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  discovery,
  fetchUserInfo,
  randomPKCECodeVerifier,
  randomState,
} from "openid-client";
import { listUsers, setName } from "./users.ts";

const {
  CORTEX_OIDC_ISSUER: issuer = "",
  CORTEX_OIDC_CLIENT_ID: clientId = "",
  CORTEX_OIDC_CLIENT_SECRET: secret = "",
  CORTEX_ADMIN: admin = "",
} = process.env;

export const usesOidc = Boolean(issuer || clientId || secret);
if (usesOidc && !(issuer && clientId && secret && admin))
  throw new Error(
    "CORTEX_OIDC_ISSUER, CORTEX_OIDC_CLIENT_ID, CORTEX_OIDC_CLIENT_SECRET and CORTEX_ADMIN go together: set all or none",
  );

// What it says about a person is believed because the connection is, so that has to be encrypted or stay on this machine.
const { protocol, hostname } = (usesOidc && URL.parse(issuer)) || {};
if (
  usesOidc &&
  protocol !== "https:" &&
  !(protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname!))
)
  throw new Error(`CORTEX_OIDC_ISSUER has to be a full address that starts with https://, and is ${issuer}`);

/** Whether passwords, passkeys and invitations are off. */
export const onlyOidc = usesOidc && process.env.CORTEX_OIDC_ONLY !== "false";

/** What the sign-in page calls the login server. */
export const loginServer = usesOidc ? new URL(issuer).host : null;

// Asked each time, which is rare, so that Cortex starts while the login server is down.
const ask = () =>
  discovery(new URL(issuer), clientId, secret, undefined, {
    execute: issuer.startsWith("http:") ? [allowInsecureRequests] : [],
  }).catch((error: Error) => {
    throw new Error(`${loginServer} cannot be reached for signing in: ${error.message}`, { cause: error });
  });

const callback = (origin: string) => `${origin}/oidc/callback`;

/** Where to send the browser, and what it has to keep meanwhile to prove that the answer is for this question. */
export async function startOidc(origin: string) {
  const state = randomState();
  const verifier = randomPKCECodeVerifier();
  const url = buildAuthorizationUrl(await ask(), {
    redirect_uri: callback(origin),
    scope: "openid profile",
    state,
    code_challenge: await calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
  });
  return { url: url.href, kept: `${state} ${verifier}` };
}

/** The username of whoever came back from the login server, with what it put in the address. */
export async function finishOidc(origin: string, search: string, kept: string): Promise<string> {
  const [expectedState, pkceCodeVerifier] = kept.split(" ");
  if (!expectedState || !pkceCodeVerifier)
    throw new Error("That sign-in took too long, or began in another browser");
  const server = await ask();
  const tokens = await authorizationCodeGrant(server, new URL(callback(origin) + search), {
    expectedState,
    pkceCodeVerifier,
    idTokenExpected: true,
  }).catch((error: Error) => {
    throw new Error(`${loginServer} did not sign you in: ${error.message}`, { cause: error });
  });
  const claims = tokens.claims()!;
  // Some login servers say the name only when asked again.
  const { preferred_username: name } = claims.preferred_username
    ? claims
    : await fetchUserInfo(server, tokens.access_token, claims.sub);
  if (typeof name !== "string" || !name) throw new Error(`${loginServer} did not say your username`);
  return name;
}

/** Makes sure that the admin can get in, and says so if not. */
export function checkAdmin() {
  const users = listUsers();
  // With one person here, it can only be them, whatever name they had before.
  if (users.length === 1) setName(users[0]!.id, admin);
  else if (!users.some((user) => user.admin && user.name === admin))
    console.log(
      `No admin here is called ${admin}, so CORTEX_ADMIN cannot sign in as one. Take out the CORTEX_OIDC_ settings, rename the admin in Settings, People, and put them back.`,
    );
}
