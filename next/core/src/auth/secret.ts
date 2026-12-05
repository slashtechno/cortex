// Random secrets for the generated password and internal tokens.
import { randomBytes } from "node:crypto";

export const generateSecret = (bytes = 18) => randomBytes(bytes).toString("base64url");
