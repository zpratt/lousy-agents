import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { requireRecordable, type Transcript } from "./transcript.js";

const execFileAsync = promisify(execFile);

export async function record(
    path: string,
    transcript: Transcript,
): Promise<void> {
    requireRecordable(transcript);
    await writeFile(path, `${JSON.stringify(transcript, null, 4)}\n`);
    await execFileAsync("npx", [
        "--no-install",
        "biome",
        "format",
        "--write",
        path,
    ]);
}
