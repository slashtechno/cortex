// Every test file gets a data folder of its own, so none can touch a real one.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.CORTEX_DATA = mkdtempSync(join(tmpdir(), "cortex-"));
