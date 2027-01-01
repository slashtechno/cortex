import { posix } from "node:path";
import prettyBytes from "pretty-bytes";
import { z } from "zod";
import { fileStats, readFile, writeFile } from "../../boxes/files.ts";
import { openBox } from "../../boxes/live.ts";
import type { Session } from "../../sessions/store.ts";
import { clock, zoneOf } from "../../time.ts";
import { type Tool, tool } from "../../tools/tool.ts";
import type { MailData } from "../store.ts";
import { addressesIn, checkFolder, type MailAccount, withMail } from "./account.ts";
import { compose, type File } from "./message.ts";

const ids = z.array(z.string()).min(1).describe("Ids from search, such as 12@INBOX.");
const day = z.string().optional();
const letter = z.object({
  to: z.string().describe("Addresses, with commas between them."),
  cc: z.string().optional(),
  bcc: z.string().optional(),
  subject: z.string(),
  body: z.string().describe("Markdown."),
  files: z.array(z.string()).default([]).describe("Paths of files to attach."),
  answers: z.string().optional().describe("The id of the mail this answers, to stay in its conversation."),
  forwards: z.string().optional().describe("The id of a mail to pass on, with its files, below the body."),
});
type Letter = z.infer<typeof letter>;

export function mailTools(data: MailData): Tool[] {
  const folders = data.folders ? `Folders: ${data.folders.join(", ")}.` : "Every folder is open.";
  return [
    tool({
      name: "search",
      description: `Searches one folder of ${data.address}, newest first. ${folders}`,
      input: z.object({
        folder: z.string().default(data.folders?.[0] ?? "INBOX"),
        text: z.string().optional().describe("Words anywhere in the mail."),
        from: z.string().optional(),
        to: z.string().optional(),
        subject: z.string().optional(),
        since: day.describe("From this day on, such as 2027-01-31."),
        before: day.describe("Before this day."),
        unread: z.boolean().optional(),
        starred: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).default(25),
      }),
      run: ({ folder, limit, ...wanted }, { user_id }) =>
        withMail(data, async (account) => {
          const { mails, total } = await account.search(folder, wanted, limit).catch(async (error) => {
            if (data.folders || !error.message.startsWith("There is no folder")) throw error;
            throw new Error(`${error.message}. There are: ${(await account.folders()).join(", ")}`);
          });
          if (mails.length === 0) return "No mail matches.";
          const zone = zoneOf(user_id);
          const lines = mails.map(({ id, date, from, subject, state }) =>
            [id, clock(date, zone), from, subject, state].map(oneLine).filter(Boolean).join(" | "),
          );
          return `${mails.length} of ${total}:\n${lines.join("\n")}`;
        }),
    }),
    tool({
      name: "read",
      description: "Reads one mail.",
      input: z.object({
        id: z.string().describe("From search, such as 12@INBOX."),
        save_files: z.boolean().default(false).describe("Also save its attached files in the box."),
      }),
      run: ({ id, save_files }, session) =>
        withMail(data, async (account) => {
          const mail = await account.read(id);
          const saved = save_files ? await saveFiles(session, id, mail.files) : [];
          const attached = mail.files.map(({ name, content }) => `${name} (${prettyBytes(content.length)})`);
          return [
            `From: ${mail.from}`,
            `To: ${mail.to}`,
            mail.cc && `Cc: ${mail.cc}`,
            `Date: ${mail.date && clock(new Date(mail.date), zoneOf(session.user_id))}`,
            `Subject: ${mail.subject}`,
            attached.length > 0 && `Files: ${attached.join(", ")}`,
            saved.length > 0 && `Saved as: ${saved.join(", ")}`,
            `\n${mail.text}`,
          ]
            .filter(Boolean)
            .join("\n");
        }),
    }),
    tool({
      name: "mark",
      description: "Marks mails as read or unread, or adds or takes away their star.",
      input: z.object({ ids, as: z.enum(["read", "unread", "starred", "unstarred"]) }),
      allowed: true,
      asks: async ({ ids, as }) => ({ title: `Mark as ${as}`, detail: await describeMails(data, ids) }),
      run: ({ ids, as }) =>
        withMail(data, async (account) => {
          await account.mark(ids, as.endsWith("read") ? "\\Seen" : "\\Flagged", !as.startsWith("un"));
          return "Done.";
        }),
    }),
    tool({
      name: "move",
      description: `Moves mails to another folder, which gives them new ids. ${folders}`,
      input: z.object({ ids, to: z.string() }),
      asks: async ({ ids, to }) => {
        checkFolder(data, to);
        return { title: `Move to ${to}`, detail: await describeMails(data, ids) };
      },
      run: ({ ids, to }) =>
        withMail(data, async (account) => {
          await account.move(ids, to);
          return "Moved.";
        }),
    }),
    tool({
      name: "draft",
      description: "Saves a mail as a draft, for the user to finish and send in their mail app.",
      input: letter,
      allowed: true,
      asks: (input) => ({ title: `Save a draft to ${input.to}`, detail: describe(input) }),
      run: (input, session) =>
        withMail(data, async (account) => {
          await account.saveDraft(await write(data, input, session, account));
          return "Saved as a draft. Nothing was sent.";
        }),
    }),
    tool({
      name: "send",
      description: `Sends a mail from ${data.address}. To that same address it needs no permission in Auto.`,
      input: letter,
      exception: "Does not ask for mail to your own address",
      asks: (input, { mode }) => {
        const everyone = recipientsOf(input); // a mistake goes back to the agent, not to the user
        const own = everyone.every((who) => who.toLowerCase() === data.address.toLowerCase());
        if (own && mode === "auto") return;
        return { title: `Send a mail to ${everyone.join(", ")}`, detail: describe(input) };
      },
      run: (input, session) =>
        withMail(data, async (account) => {
          const everyone = recipientsOf(input);
          await account.send(await write(data, input, session, account), everyone);
          // Only a nicety, and the mail is on its way.
          if (input.answers) await account.mark([input.answers], "\\Answered", true).catch(() => {});
          return `Sent to ${everyone.join(", ")}.`;
        }),
    }),
  ];
}

function recipientsOf({ to, cc, bcc }: Letter) {
  const everyone = addressesIn(to, cc, bcc);
  if (everyone.length === 0 || everyone.some((who) => !who.includes("@")))
    throw new Error("to, cc and bcc take addresses such as robin@example.com");
  return everyone;
}

const describe = ({ to, cc, bcc, subject, body, files, forwards }: Letter) =>
  [
    `To: ${to}`,
    cc && `Cc: ${cc}`,
    bcc && `Bcc: ${bcc}`,
    `Subject: ${subject}`,
    files.length > 0 && `Files: ${files.join(", ")}`,
    forwards && `Forwards mail ${forwards} with its files`,
    `\n${body}`,
  ]
    .filter(Boolean)
    .join("\n");

/** An id says nothing to the user, so they see who each mail is from and what it is about. */
const describeMails = (data: MailData, ids: string[]) =>
  withMail(data, async (account) => {
    const lines: string[] = [];
    for (const id of ids) {
      const { from, subject } = await account.peek(id);
      lines.push(`${oneLine(from)}: ${oneLine(subject)}`);
    }
    return lines.join("\n");
  });

async function write(data: MailData, input: Letter, session: Session, account: MailAccount) {
  const { to, cc, bcc, subject, body } = input;
  return compose({
    from: { name: data.sender, address: data.address },
    to,
    cc,
    bcc,
    subject,
    body,
    files: await openFiles(session, input.files),
    ...(input.answers && { answers: await account.read(input.answers) }),
    ...(input.forwards && { forwards: await account.read(input.forwards) }),
  });
}

/** What Gmail and most others take at most. Files are in memory while a mail is written. */
const mostBytes = 25_000_000;

async function openFiles(session: Session, paths: string[]): Promise<File[]> {
  if (paths.length === 0) return [];
  const box = await openBox(session.user_id, session.box);
  const full = paths.map((path) => posix.resolve(session.folder, path));
  let size = 0;
  for (const path of full) size += (await fileStats(box, path)).size;
  if (size > mostBytes) throw new Error(`These files are ${prettyBytes(size)}. Mail takes up to 25 MB.`);
  const files: File[] = [];
  for (const path of full)
    files.push({
      name: posix.basename(path),
      content: Buffer.concat(await (await readFile(box, path)).toArray()),
    });
  return files;
}

/** In a folder of the mail's own, so that files of the same name do not replace each other. */
async function saveFiles(session: Session, id: string, files: File[]) {
  const box = await openBox(session.user_id, session.box);
  const folder = posix.join(session.folder, "mail", id.replaceAll("/", "-"));
  const saved: string[] = [];
  for (const [index, { name, content }] of files.entries()) {
    const plain =
      name
        .normalize("NFC")
        .replace(/[/\0\s]+/g, "-")
        .replace(/^\.+/, "") || `file-${index + 1}`;
    const path = posix.join(
      folder,
      saved.some((one) => one.endsWith(`/${plain}`)) ? `${index + 1}-${plain}` : plain,
    );
    await writeFile(box, path, content);
    saved.push(path);
  }
  return saved;
}

/** A subject with a line break must not look like another mail in the list. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
