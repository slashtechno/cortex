// A mail account behind the connections port: signs in over IMAP for each call, sends over SMTP, and runs the tools in tools.ts.
import type { CallResult, ConnectionAdapter, ConnectionTarget } from "../../ports/connections.ts";
import { wallClock } from "@cortex/shared";
import { localAddress, openAddresses } from "../../net/ssrf.ts";
import { openImap, serverText, type Account, type MailSession, type OpenMail } from "./session.ts";
import { sendSmtp, type SendMail } from "./smtp.ts";
import { defineMailTools, runMailTool } from "./tools.ts";
import { Refused, scopeOf, visibleTo } from "./visible.ts";

const SMTP_PORT = 587;

type SignIn = Omit<Account, "address">;

/** `imaps://user@host:993`; a user name with an @ in it is percent-encoded. Plain `imap://` is for a local address only, checked once it is resolved. */
function accountOf(t: ConnectionTarget): SignIn {
  const u = URL.canParse(t.url) ? new URL(t.url) : null;
  if (!u || !/^imaps?:$/.test(u.protocol) || !u.hostname || !u.username) throw new Error("A mail address reads imaps://user@host:993.");
  const secure = u.protocol === "imaps:";
  return { host: u.hostname, port: Number(u.port) || (secure ? 993 : 143), secure, user: decodeURIComponent(u.username), pass: t.secret ?? "" };
}

const addressOf = (a: SignIn) => (a.user.includes("@") ? a.user : `${a.user}@${a.host.replace(/^imap\./, "")}`);

/** The SMTP server: `?smtp=host:port` on the address, or the IMAP host with smtp. for imap.; port 587 unless given. */
function smtpOf(t: ConnectionTarget, imapHost: string): { host: string; port: number } | null {
  const given = new URL(t.url).searchParams.get("smtp")?.trim();
  if (given) {
    const u = URL.canParse(`smtp://${given}`) ? new URL(`smtp://${given}`) : null;
    return u?.hostname ? { host: u.hostname, port: Number(u.port) || SMTP_PORT } : null;
  }
  return /^imap\./i.test(imapHost) ? { host: imapHost.replace(/^imap\./i, "smtp."), port: SMTP_PORT } : null;
}

/** `timeZone`: the user's, which times are written in. `open`, `send` and `resolve` are replaced in tests. */
export function mail(o: { timeZone: () => string; open?: OpenMail; send?: SendMail; resolve?: (host: string) => Promise<string> }): ConnectionAdapter {
  const open = o.open ?? openImap;
  const send = o.send ?? sendSmtp;
  const resolve = o.resolve ?? (async (host: string) => (await openAddresses(host))[0]!);

  async function withSession<T>(t: ConnectionTarget, fn: (s: MailSession, a: SignIn) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const a = accountOf(t);
    const address = await resolve(a.host);
    if (!a.secure && !localAddress(address)) throw new Error("imap:// without TLS is for a local address only. Use imaps://.");
    let s: MailSession;
    try {
      s = await open({ ...a, address });
    } catch (e) {
      throw new Error(`${a.host} said: ${serverText(e)}`);
    }
    const stop = () => void s.close();
    signal?.addEventListener("abort", stop, { once: true });
    try {
      return await fn(s, a);
    } finally {
      signal?.removeEventListener("abort", stop);
      await s.close().catch(() => {});
    }
  }

  /** Sends from the account through its SMTP server, with the same sign-in. */
  const deliverer = (t: ConnectionTarget, a: SignIn) => async (raw: Uint8Array, to: string[]) => {
    const server = smtpOf(t, a.host);
    if (!server) throw new Refused(`No SMTP server is known for ${a.host}. Remove this connection and add it again with its SMTP server.`);
    const address = await resolve(server.host);
    try {
      await send({ ...server, secure: server.port === 465, plain: !a.secure && localAddress(address), user: a.user, pass: a.pass, address }, raw, { from: addressOf(a), to });
    } catch (e) {
      throw new Refused(`${server.host} said: ${serverText(e)}`);
    }
  };

  return {
    listTools: (t, signal) => withSession(t, async (s) => defineMailTools(await scopeOf(t, s)), signal),
    call: (t, tool, args, { signal, readFile }) =>
      withSession(
        t,
        async (session, a): Promise<CallResult> => {
          try {
            return await runMailTool(
              tool,
              { session, visible: visibleTo(t, session), me: addressOf(a), clock: (at) => wallClock(o.timeZone(), at), deliver: deliverer(t, a), ...(readFile ? { readFile } : {}) },
              args,
            );
          } catch (e) {
            return { ok: false, output: e instanceof Refused ? e.message : `${a.host} said: ${serverText(e)}` };
          }
        },
        signal,
      ),
    mailboxes: (t, signal) => withSession(t, async (s) => (await s.folders()).map((f) => ({ path: f.path, all: f.specialUse === "\\All" })), signal),
  };
}
