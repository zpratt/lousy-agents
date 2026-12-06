import { execFileSync } from "node:child_process";
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import Chance from "chance";
import { createConsola } from "consola";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDoctorGateways } from "./doctor-gateways.js";
import { scanRepository } from "./scanner.js";

const chance = new Chance();

const IGNORED_DIRECTORY = "generated-output";
const TRACKED_DIRECTORY = "docs";
const IGNORED_FILE_DIRECTORY = "notes";
const NESTED_IGNORED_NAME = "scratch";
const INSTRUCTION_FILE = "AGENTS.md";
const INSTRUCTION_CONTENT = "# Agents\n";

async function writeRepoFile(
    repoRoot: string,
    relativePath: string,
    content: string,
): Promise<void> {
    await mkdir(dirname(join(repoRoot, relativePath)), { recursive: true });
    await writeFile(join(repoRoot, relativePath), content);
}

async function scannedPaths(repoRoot: string): Promise<string[]> {
    const records = await scanRepository(repoRoot);
    return records.map((record) => record.path);
}

describe("doctor scanRepository in a repository with git-ignored paths", () => {
    let repoRoot: string;

    beforeEach(async () => {
        repoRoot = join(
            await realpath(tmpdir()),
            `doctor-gitignore-${chance.guid()}`,
        );
        await mkdir(repoRoot, { recursive: true });
        vi.stubEnv("HOME", repoRoot);
        vi.stubEnv("XDG_CONFIG_HOME", join(repoRoot, ".config"));
        execFileSync("git", ["init", "--quiet"], {
            cwd: repoRoot,
            env: Object.fromEntries(
                Object.entries(process.env).filter(
                    ([name]) => !name.startsWith("GIT_"),
                ),
            ),
        });
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await rm(repoRoot, { recursive: true, force: true });
    });

    describe("when a directory is git-ignored", () => {
        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                ".gitignore",
                `${IGNORED_DIRECTORY}/\n`,
            );
            await writeRepoFile(
                repoRoot,
                join(IGNORED_DIRECTORY, INSTRUCTION_FILE),
                INSTRUCTION_CONTENT,
            );
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, INSTRUCTION_FILE),
                INSTRUCTION_CONTENT,
            );
        });

        it("should not inventory files inside the ignored directory", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).not.toContain(
                `${IGNORED_DIRECTORY}/${INSTRUCTION_FILE}`,
            );
        });

        it("should still inventory files in directories that are not ignored", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).toContain(`${TRACKED_DIRECTORY}/${INSTRUCTION_FILE}`);
        });
    });

    describe("when a nested .gitignore ignores a directory beneath it", () => {
        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, ".gitignore"),
                `${NESTED_IGNORED_NAME}/\n`,
            );
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, NESTED_IGNORED_NAME, INSTRUCTION_FILE),
                INSTRUCTION_CONTENT,
            );
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, INSTRUCTION_FILE),
                INSTRUCTION_CONTENT,
            );
        });

        it("should not inventory files inside the directory the nested .gitignore ignores", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).not.toContain(
                `${TRACKED_DIRECTORY}/${NESTED_IGNORED_NAME}/${INSTRUCTION_FILE}`,
            );
        });

        it("should still inventory the sibling file", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).toContain(`${TRACKED_DIRECTORY}/${INSTRUCTION_FILE}`);
        });
    });

    describe("when a single file is git-ignored", () => {
        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                ".gitignore",
                `${IGNORED_FILE_DIRECTORY}/${INSTRUCTION_FILE}\n`,
            );
            await writeRepoFile(
                repoRoot,
                join(IGNORED_FILE_DIRECTORY, INSTRUCTION_FILE),
                INSTRUCTION_CONTENT,
            );
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, INSTRUCTION_FILE),
                INSTRUCTION_CONTENT,
            );
        });

        it("should not inventory the ignored file", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).not.toContain(
                `${IGNORED_FILE_DIRECTORY}/${INSTRUCTION_FILE}`,
            );
        });

        it("should still inventory other files", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).toContain(`${TRACKED_DIRECTORY}/${INSTRUCTION_FILE}`);
        });
    });

    describe("when a skill and an agent catalog entry are git-ignored", () => {
        const ignoredSkill = ".claude/skills/hidden-skill/SKILL.md";
        const ignoredAgent = ".claude/agents/hidden.md";
        const keptSkill = ".claude/skills/kept-skill/SKILL.md";
        const keptAgent = ".claude/agents/kept.md";
        const definition = "---\nname: placeholder\n---\n";

        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                ".gitignore",
                [".claude/skills/hidden-skill/", ignoredAgent].join("\n"),
            );
            for (const file of [
                ignoredSkill,
                ignoredAgent,
                keptSkill,
                keptAgent,
            ]) {
                await writeRepoFile(repoRoot, file, definition);
            }
        });

        it("should not inventory the ignored skill or agent", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).not.toContain(ignoredSkill);
            expect(paths).not.toContain(ignoredAgent);
        });

        it("should still inventory the kept skill and agent", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).toContain(keptSkill);
            expect(paths).toContain(keptAgent);
        });
    });

    describe("when an agent below the root walk's depth limit is git-ignored", () => {
        const deepSegments = Array.from({ length: 12 }, (_, i) => `d${i}`);
        const ignoredDeepAgent = join(
            ".claude/agents/hidden",
            ...deepSegments,
            "deep.md",
        );
        const keptDeepAgent = join(
            ".claude/agents/kept",
            ...deepSegments,
            "deep.md",
        );

        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                ".gitignore",
                ".claude/agents/hidden/\n",
            );
            await writeRepoFile(
                repoRoot,
                ignoredDeepAgent,
                "---\nname: x\n---\n",
            );
            await writeRepoFile(repoRoot, keptDeepAgent, "---\nname: x\n---\n");
        });

        it("should inventory the kept deep agent and not the ignored one", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).toContain(keptDeepAgent);
            expect(paths).not.toContain(ignoredDeepAgent);
        });
    });

    describe("when the MCP config is git-ignored", () => {
        const serverName = chance.word();

        beforeEach(async () => {
            await writeRepoFile(repoRoot, ".gitignore", ".mcp.json\n");
            await writeRepoFile(
                repoRoot,
                ".mcp.json",
                JSON.stringify({
                    mcpServers: { [serverName]: { command: "node" } },
                }),
            );
        });

        it("should not inventory its servers", async () => {
            const records = await scanRepository(repoRoot);

            expect(records.map((record) => record.serverName)).not.toContain(
                serverName,
            );
        });
    });

    describe("when git-ignored paths are explicitly included", () => {
        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                ".gitignore",
                `${IGNORED_DIRECTORY}/\n`,
            );
            await writeRepoFile(
                repoRoot,
                join(IGNORED_DIRECTORY, INSTRUCTION_FILE),
                INSTRUCTION_CONTENT,
            );
        });

        it("should inventory files inside the ignored directory", async () => {
            const gateways = createDoctorGateways(
                createConsola({ level: 0 }),
                undefined,
                { respectGitIgnore: false },
            );

            const scan = await gateways.scanRepository(repoRoot);

            expect(scan.records.map((record) => record.path)).toContain(
                `${IGNORED_DIRECTORY}/${INSTRUCTION_FILE}`,
            );
        });
    });

    describe("when the directory is not a git repository", () => {
        beforeEach(async () => {
            await rm(join(repoRoot, ".git"), { recursive: true, force: true });
            await writeRepoFile(
                repoRoot,
                join(IGNORED_DIRECTORY, INSTRUCTION_FILE),
                INSTRUCTION_CONTENT,
            );
        });

        it("should keep inventorying every file", async () => {
            const paths = await scannedPaths(repoRoot);

            expect(paths).toContain(`${IGNORED_DIRECTORY}/${INSTRUCTION_FILE}`);
        });
    });
});
