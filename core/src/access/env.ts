// How Cortex is reached, from its environment: the addresses it is served at with their apps templates, and the proxy it trusts.
import { IP_DNS } from "@cortex/shared";
import { readTemplate, sitesOf, type Site } from "../apps/hosts.ts";

export type AccessEnv = {
  sites: Site[];
  /** CORTEX_PROXY: names or addresses of the proxies in front whose X-Forwarded-For and X-Forwarded-Proto are believed. */
  proxy: string | null;
  /** CORTEX_SIGN_IN_PROXY: the proxies whose Remote-User is believed; each must drop a client's own copy of it. */
  signInProxy: string | null;
  /** CORTEX_PROXY_USER: the user a sign-in proxy names for the owner; only with one. */
  proxyUser: string | null;
  /** What was set but ignored, for the log. */
  warnings: string[];
};

const list = (v: string | undefined) => (v ?? "").split(/[\s,]+/).filter(Boolean);

export function readAccessEnv(env: Record<string, string | undefined>): AccessEnv {
  const warnings: string[] = [];
  const urls: URL[] = [];
  for (const raw of list(env.CORTEX_URL)) {
    const u = URL.canParse(raw) ? new URL(raw) : null;
    if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) warnings.push(`ignoring ${raw} in CORTEX_URL: not a URL such as https://cortex.example.com`);
    // Never a name under sslip.io: those are ports' in the box.
    else if (u.hostname.endsWith(`.${IP_DNS}`)) warnings.push(`ignoring ${raw} in CORTEX_URL: ${IP_DNS} names are only for ports in the box`);
    else urls.push(new URL(u.origin));
  }
  const templates = list(env.CORTEX_APPS_URL).flatMap((raw) => {
    const t = readTemplate(raw);
    if (!t) warnings.push(`ignoring ${raw} in CORTEX_APPS_URL: not a URL with {port} in its first name, such as https://p{port}-cortex.example.com`);
    else if (!urls.some((u) => u.hostname === t.domain || u.hostname.endsWith(`.${t.domain}`))) warnings.push(`ignoring ${raw} in CORTEX_APPS_URL: it is under none of CORTEX_URL's names`);
    else return [t];
    return [];
  });
  const proxy = env.CORTEX_PROXY?.trim() || null;
  const signInProxy = env.CORTEX_SIGN_IN_PROXY?.trim() || null;
  const proxyUser = env.CORTEX_PROXY_USER?.trim() || null;
  if (proxyUser && !signInProxy) warnings.push("ignoring CORTEX_PROXY_USER: it needs CORTEX_SIGN_IN_PROXY, the proxy allowed to name the user");
  if (signInProxy && !proxyUser) warnings.push("ignoring CORTEX_SIGN_IN_PROXY: it needs CORTEX_PROXY_USER, the user it names for you");
  return { sites: sitesOf(urls, templates), proxy, signInProxy: proxyUser ? signInProxy : null, proxyUser: signInProxy ? proxyUser : null, warnings };
}
