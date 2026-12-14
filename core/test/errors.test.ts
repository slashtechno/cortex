// A failed request reads as one plain sentence, however deep a library wrapped its network code.
import { expect, test } from "bun:test";
import { APICallError, RetryError } from "ai";
import { plainError } from "../src/net/errors.ts";

test("a refused connection behind the SDK's retry and call errors names the host; an unknown error keeps its message", async () => {
  const refused = await fetch("http://127.0.0.1:9/").catch((e: unknown) => e);
  const call = new APICallError({ message: "Cannot connect to API", url: "http://127.0.0.1:9/v1/chat/completions", requestBodyValues: {}, cause: refused });
  const retried = new RetryError({ message: "Failed after 3 attempts.", reason: "maxRetriesExceeded", errors: [call, call, call] });
  expect(plainError(retried)).toBe("Can't connect to 127.0.0.1:9: the connection was refused. Is the server running?");
  // As a model adapter rethrows it.
  expect(plainError(new Error(retried.message, { cause: retried }))).toBe("Can't connect to 127.0.0.1:9: the connection was refused. Is the server running?");
  expect(plainError(refused, "http://localhost:11434")).toBe("Can't connect to localhost:11434: the connection was refused. Is the server running?");
  expect(plainError(new Error("The model is not loaded."))).toBe("The model is not loaded.");
});
