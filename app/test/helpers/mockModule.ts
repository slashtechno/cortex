// mock.module() overwrites the live module's exports and mock.restore() does not undo that.
// This copies the real exports first and re-registers them after the file's tests.
import { afterAll, mock } from "bun:test";

// `path` is relative to app/src, e.g. "run/startRun.ts". The overrides function receives the real exports.
export async function mockSrcModule<T extends Record<string, unknown>>(
  path: string,
  overrides: (real: T) => Partial<T>
): Promise<T> {
  const url = new URL(`../../src/${path}`, import.meta.url).pathname;
  const real = (await import(url)) as T;
  const original = { ...real };
  mock.module(url, () => ({ ...original, ...overrides(original) }));
  afterAll(() => {
    mock.module(url, () => original);
    mock.restore();
  });
  return original;
}
