// Unit-level, no network: constructs the AI SDK's own error shapes directly rather than driving
// a real streamText failure (run-loop.test.ts is deliberately live-call-only, see its header).
import { expect, test } from "bun:test";
import { APICallError, RetryError } from "ai";

const { classifyRetryable, isModelNotFoundError } = await import("../../src/run/retryClassify.ts");

test("a RetryError from exhausted retries classifies as retryable", () => {
  const cause = new APICallError({ message: "connect failed", url: "https://x", requestBodyValues: {}, isRetryable: true });
  const err = new RetryError({ message: "Failed after 3 attempts", reason: "maxRetriesExceeded", errors: [cause] });
  expect(classifyRetryable(err)).toBe(true);
});

test("a RetryError from a non-retryable error classifies as not retryable", () => {
  const cause = new APICallError({ message: "bad api key", url: "https://x", requestBodyValues: {}, statusCode: 401, isRetryable: false });
  const err = new RetryError({ message: "Failed with non-retryable error", reason: "errorNotRetryable", errors: [cause] });
  expect(classifyRetryable(err)).toBe(false);
});

test("a bare non-retryable APICallError (no retry attempted) classifies as not retryable", () => {
  const err = new APICallError({ message: "bad request", url: "https://x", requestBodyValues: {}, statusCode: 400, isRetryable: false });
  expect(classifyRetryable(err)).toBe(false);
});

test("an unrelated error classifies as unknown (undefined)", () => {
  expect(classifyRetryable(new Error("something else"))).toBeUndefined();
});

test("a 404 APICallError classifies as model-not-found", () => {
  const err = new APICallError({
    message: "model 'gpt-retired' not found",
    url: "https://x",
    requestBodyValues: {},
    statusCode: 404,
    isRetryable: false,
  });
  expect(isModelNotFoundError(err)).toBe(true);
});

test("a non-404 APICallError does not classify as model-not-found", () => {
  const err = new APICallError({ message: "bad api key", url: "https://x", requestBodyValues: {}, statusCode: 401, isRetryable: false });
  expect(isModelNotFoundError(err)).toBe(false);
});

test("an unrelated error does not classify as model-not-found", () => {
  expect(isModelNotFoundError(new Error("something else"))).toBe(false);
});
