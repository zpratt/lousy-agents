// biome-ignore-all lint/style/useNamingConvention: noshow's wire names
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

let stubs: Promise<string> | undefined;

export function stubDirectory(): Promise<string> {
    stubs ??= mkdtemp(join(tmpdir(), "noshow-stub-"));
    return stubs;
}

afterAll(async () => {
    if (stubs !== undefined) {
        await rm(await stubs, { recursive: true, force: true });
        stubs = undefined;
    }
});

/** A program that stands where the engine does and runs `body` in Node. */
export async function stubEngine(name: string, body: string): Promise<string> {
    const path = join(await stubDirectory(), name);
    await writeFile(path, `#!${process.execPath}\n${body}\n`);
    await chmod(path, 0o755);
    return path;
}

export function answerWith(files: readonly string[], notices: unknown[] = []) {
    const answer = {
        schema_version: "1",
        report: {
            spec_version: "0.19.0",
            notices,
            findings: [],
            facts: { files },
        },
    };
    return `process.stdout.write(${JSON.stringify(JSON.stringify(answer))});`;
}
