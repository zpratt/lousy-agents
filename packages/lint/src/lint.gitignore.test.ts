import { execFileSync } from "node:child_process";
import { chmod, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import Chance from "chance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runLint } from "./lint.js";

const chance = new Chance();

const IGNORED_DIRECTORY = "generated-output";
const TRACKED_DIRECTORY = "docs";
const IGNORED_FILE_DIRECTORY = "notes";
const NESTED_IGNORED_NAME = "scratch";
const NESTED_INSTRUCTION = "AGENTS.md";
const INSTRUCTION_CONTENT = "# Agents\n";

async function writeRepoFile(
    repoRoot: string,
    relativePath: string,
    content: string,
): Promise<void> {
    await mkdir(dirname(join(repoRoot, relativePath)), { recursive: true });
    await writeFile(join(repoRoot, relativePath), content);
}

function initGitRepository(repoRoot: string): void {
    const environment = Object.fromEntries(
        Object.entries(process.env).filter(
            ([name]) => !name.startsWith("GIT_"),
        ),
    );
    execFileSync("git", ["init", "--quiet"], {
        cwd: repoRoot,
        env: environment,
    });
}

type LintedTarget =
    | "instruction"
    | "skill"
    | "agent"
    | "subagent"
    | "hook"
    | "mcp-server";

const TARGET_FLAG = {
    instruction: "instructions",
    skill: "skills",
    agent: "agents",
    subagent: "subagents",
    hook: "hooks",
    "mcp-server": "mcpServers",
} as const;

async function analyzedBy(
    repoRoot: string,
    target: LintedTarget,
): Promise<string[]> {
    const result = await runLint({
        directory: repoRoot,
        targets: { [TARGET_FLAG[target]]: true },
    });
    return (
        result.outputs.find((output) => output.target === target)
            ?.filesAnalyzed ?? []
    );
}

describe("lint --instructions in a repository with git-ignored paths", () => {
    let repoRoot: string;
    let realRoot: string;

    beforeEach(async () => {
        repoRoot = join(
            await realpath(tmpdir()),
            `lint-gitignore-${chance.guid()}`,
        );
        await mkdir(repoRoot, { recursive: true });
        realRoot = await realpath(repoRoot);
        vi.stubEnv("HOME", repoRoot);
        vi.stubEnv("XDG_CONFIG_HOME", join(repoRoot, ".config"));
        initGitRepository(repoRoot);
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
                join(IGNORED_DIRECTORY, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
        });

        it("should not analyze instruction files inside the ignored directory", async () => {
            const analyzed = await analyzedBy(repoRoot, "instruction");

            expect(analyzed).not.toContain(
                join(realRoot, IGNORED_DIRECTORY, NESTED_INSTRUCTION),
            );
        });

        it("should still analyze instruction files in directories that are not ignored", async () => {
            const analyzed = await analyzedBy(repoRoot, "instruction");

            expect(analyzed).toContain(
                join(realRoot, TRACKED_DIRECTORY, NESTED_INSTRUCTION),
            );
        });
    });

    describe("when a nested .gitignore ignores a directory beneath it", () => {
        const nestedIgnoredDirectory = join(
            TRACKED_DIRECTORY,
            NESTED_IGNORED_NAME,
        );

        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, ".gitignore"),
                `${NESTED_IGNORED_NAME}/\n`,
            );
            await writeRepoFile(
                repoRoot,
                join(nestedIgnoredDirectory, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
        });

        it("should not analyze instruction files inside the directory the nested .gitignore ignores", async () => {
            const analyzed = await analyzedBy(repoRoot, "instruction");

            expect(analyzed).not.toContain(
                join(realRoot, nestedIgnoredDirectory, NESTED_INSTRUCTION),
            );
        });

        it("should still analyze the sibling instruction file", async () => {
            const analyzed = await analyzedBy(repoRoot, "instruction");

            expect(analyzed).toContain(
                join(realRoot, TRACKED_DIRECTORY, NESTED_INSTRUCTION),
            );
        });
    });

    describe("when a single instruction file is git-ignored", () => {
        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                ".gitignore",
                `${IGNORED_FILE_DIRECTORY}/${NESTED_INSTRUCTION}\n`,
            );
            await writeRepoFile(
                repoRoot,
                join(IGNORED_FILE_DIRECTORY, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
            await writeRepoFile(
                repoRoot,
                join(TRACKED_DIRECTORY, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
        });

        it("should not analyze the ignored file", async () => {
            const analyzed = await analyzedBy(repoRoot, "instruction");

            expect(analyzed).not.toContain(
                join(realRoot, IGNORED_FILE_DIRECTORY, NESTED_INSTRUCTION),
            );
        });

        it("should still analyze other instruction files", async () => {
            const analyzed = await analyzedBy(repoRoot, "instruction");

            expect(analyzed).toContain(
                join(realRoot, TRACKED_DIRECTORY, NESTED_INSTRUCTION),
            );
        });
    });

    describe("when a skill, an agent and a subagent are git-ignored", () => {
        const skillFile = ".claude/skills/hidden-skill/SKILL.md";
        const agentFile = ".github/agents/hidden.agent.md";
        const subagentFile = ".claude/agents/hidden.md";
        const keptSkillFile = ".claude/skills/kept-skill/SKILL.md";
        const keptAgentFile = ".github/agents/kept.agent.md";
        const keptSubagentFile = ".claude/agents/kept.md";
        const definition = "---\nname: placeholder\n---\n";

        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                ".gitignore",
                [".claude/skills/hidden-skill/", agentFile, subagentFile].join(
                    "\n",
                ),
            );
            for (const file of [
                skillFile,
                agentFile,
                subagentFile,
                keptSkillFile,
                keptAgentFile,
                keptSubagentFile,
            ]) {
                await writeRepoFile(repoRoot, file, definition);
            }
        });

        it("should not analyze the ignored skill and should analyze the kept one", async () => {
            const analyzed = await analyzedBy(repoRoot, "skill");

            expect(analyzed).not.toContain(join(realRoot, skillFile));
            expect(analyzed).toContain(join(realRoot, keptSkillFile));
        });

        it("should not analyze the ignored agent and should analyze the kept one", async () => {
            const analyzed = await analyzedBy(repoRoot, "agent");

            expect(analyzed).not.toContain(join(realRoot, agentFile));
            expect(analyzed).toContain(join(realRoot, keptAgentFile));
        });

        it("should not analyze the ignored subagent and should analyze the kept one", async () => {
            const analyzed = await analyzedBy(repoRoot, "subagent");

            expect(analyzed).not.toContain(join(realRoot, subagentFile));
            expect(analyzed).toContain(join(realRoot, keptSubagentFile));
        });
    });

    describe("when exact-path artifacts are git-ignored", () => {
        const ignoredOverride = "AGENTS.override.md";
        const ignoredHookConfig = ".claude/settings.local.json";
        const ignoredMcpConfig = ".mcp.json";
        const keptHookConfig = ".claude/settings.json";
        const hookConfig = JSON.stringify({ hooks: {} });
        const mcpConfig = JSON.stringify({ mcpServers: {} });

        beforeEach(async () => {
            await writeRepoFile(
                repoRoot,
                ".gitignore",
                [ignoredOverride, ignoredHookConfig, ignoredMcpConfig].join(
                    "\n",
                ),
            );
            await writeRepoFile(repoRoot, ignoredOverride, INSTRUCTION_CONTENT);
            await writeRepoFile(repoRoot, ignoredHookConfig, hookConfig);
            await writeRepoFile(repoRoot, keptHookConfig, hookConfig);
            await writeRepoFile(repoRoot, ignoredMcpConfig, mcpConfig);
        });

        it("should not analyze the ignored local instruction override", async () => {
            const analyzed = await analyzedBy(repoRoot, "instruction");

            expect(analyzed).not.toContain(join(realRoot, ignoredOverride));
        });

        it("should not analyze the ignored hook config and should analyze the kept one", async () => {
            const analyzed = await analyzedBy(repoRoot, "hook");

            expect(analyzed).not.toContain(join(realRoot, ignoredHookConfig));
            expect(analyzed).toContain(join(realRoot, keptHookConfig));
        });

        it("should not analyze the ignored MCP config", async () => {
            const analyzed = await analyzedBy(repoRoot, "mcp-server");

            expect(analyzed).not.toContain(join(realRoot, ignoredMcpConfig));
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
                join(IGNORED_DIRECTORY, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
        });

        it("should analyze instruction files inside the ignored directory", async () => {
            const result = await runLint({
                directory: repoRoot,
                targets: { instructions: true },
                respectGitIgnore: false,
            });

            const analyzed =
                result.outputs.find((o) => o.target === "instruction")
                    ?.filesAnalyzed ?? [];
            expect(analyzed).toContain(
                join(realRoot, IGNORED_DIRECTORY, NESTED_INSTRUCTION),
            );
        });
    });

    describe("when the directory is not a git repository", () => {
        beforeEach(async () => {
            await rm(join(repoRoot, ".git"), { recursive: true, force: true });
            await writeRepoFile(
                repoRoot,
                join(IGNORED_DIRECTORY, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
        });

        it("should keep analyzing every instruction file", async () => {
            const analyzed = await analyzedBy(repoRoot, "instruction");

            expect(analyzed).toContain(
                join(realRoot, IGNORED_DIRECTORY, NESTED_INSTRUCTION),
            );
        });
    });

    describe("when Git cannot be read for a reason other than a missing repository", () => {
        const gitRefusal = "fatal: detected dubious ownership in repository";

        beforeEach(async () => {
            const binDirectory = join(repoRoot, ".bin");
            await mkdir(binDirectory, { recursive: true });
            await writeFile(
                join(binDirectory, "git"),
                `#!/bin/sh\necho "${gitRefusal}" >&2\nexit 128\n`,
            );
            await chmod(join(binDirectory, "git"), 0o755);
            vi.stubEnv(
                "PATH",
                `${binDirectory}${delimiter}${process.env.PATH ?? ""}`,
            );
            await writeRepoFile(
                repoRoot,
                join(IGNORED_DIRECTORY, NESTED_INSTRUCTION),
                INSTRUCTION_CONTENT,
            );
        });

        it("should tell the logger once that git-ignored paths were linted like any other", async () => {
            const warn = vi.fn();

            await runLint({
                directory: repoRoot,
                targets: { instructions: true },
                logger: { warn },
            });

            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining(gitRefusal),
            );
        });

        it("should still lint the files instead of failing the run", async () => {
            const result = await runLint({
                directory: repoRoot,
                targets: { instructions: true },
                logger: { warn: vi.fn() },
            });

            expect(result.outputs[0]?.filesAnalyzed).toContain(
                join(realRoot, IGNORED_DIRECTORY, NESTED_INSTRUCTION),
            );
        });
    });
});
