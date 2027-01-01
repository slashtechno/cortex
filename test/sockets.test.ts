import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocket } from "ws";
import { accept, onJson } from "../server/sockets.ts";

test("a socket that sends nonsense is hung up on, and Cortex goes on", async () => {
  const server = createServer().on("upgrade", (request, socket, head) =>
    accept(request, socket, head, (opened) => onJson(opened, () => {})),
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  const open = async () => {
    const page = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
    await once(page, "open");
    return page;
  };
  const text = await open();
  text.send("not json");
  await once(text, "close");
  const broken = await open();
  broken.on("error", () => {});
  (broken as unknown as { _socket: NodeJS.WritableStream })._socket.write(Buffer.from([0xff, 0x05, 1, 2, 3]));
  await once(broken, "close");
  const last = await open(); // still answers
  last.terminate();
  server.close();
});
