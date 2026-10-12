// Where the box daemon is. Read per call so tests can point it elsewhere.
export const boxUrl = () => process.env.BOX_URL ?? "http://box:8104";
export const boxAuthHeader = () => ({ Authorization: `Bearer ${process.env.EXEC_TOKEN ?? ""}` });
export const boxHost = () => new URL(boxUrl()).hostname;
