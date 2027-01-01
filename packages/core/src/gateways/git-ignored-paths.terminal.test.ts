import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { createGitIgnoredPathsLoader } from "./git-ignored-paths.js";

const execFileAsync = promisify(execFile);

describe("createGitIgnoredPathsLoader", () => {
    describe("when Git fails with control characters in its message", () => {
        it("should escape them in the warning", async () => {
            const directory = await mkdtemp(join(tmpdir(), "git-warning-"));
            await execFileAsync("git", ["init", "-q", directory]);
            await writeFile(
                join(directory, ".git", "config"),
                '[core]\n\trepositoryformatversion = 0\n[extensions]\n\tobjectformat = "\u001b[31m"\n',
            );
            const warnings: string[] = [];

            await createGitIgnoredPathsLoader({
                warn: (message) => warnings.push(message),
            })(directory);
            await rm(directory, { recursive: true, force: true });

            expect(warnings).toEqual([expect.stringContaining("\\u001b")]);
        });
    });
});
