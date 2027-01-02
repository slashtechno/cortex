/** Where Cortex listens, and where the user's browser finds it. */
export const port = Number(process.env.CORTEX_PORT ?? 8792);
export const address = process.env.CORTEX_URL ?? `http://localhost:${port}`;
