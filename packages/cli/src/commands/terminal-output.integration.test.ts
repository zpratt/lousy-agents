import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const CLI = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../dist/index.js",
);

const ESC = "\u001b";
const CSI = "\u009b";
const OVERRIDE = "\u202e";
const NAME = `a${ESC}b${CSI}c${OVERRIDE}d`;
const ESCAPED_NAME = "a\\u001bb\\u009bc\\u202ed";
const FORGED_LINE = "::error::forged";
const UNSAFE = /[^\P{Cc}\n\t]|\p{Cf}|\u2028|\u2029/u;

interface Output {
    readonly stdout: string;
    readonly stderr: string;
}

async function runCli(cwd: string, args: readonly string[]): Promise<Output> {
    const {
        NODE_ENV: _environmentName,
        TEST: _testMarker,
        ...inherited
    } = process.env;
    const options = {
        cwd,
        env: {
            ...inherited,
            // biome-ignore lint/style/useNamingConvention: env var
            NO_COLOR: "1",
            // biome-ignore lint/style/useNamingConvention: env var
            FORCE_COLOR: "0",
        },
    };
    try {
        return await execFileAsync("node", [CLI, ...args], options);
    } catch (error: unknown) {
        const failed = error as Output;
        return { stdout: failed.stdout, stderr: failed.stderr };
    }
}

async function stage(files: Readonly<Record<string, string>>): Promise<string> {
    const root = await realpath(await mkdtemp(join(tmpdir(), "terminal-")));
    for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), content);
    }
    return root;
}

function linesOf(output: Output): string[] {
    return `${output.stdout}\n${output.stderr}`.split("\n");
}

describe("terminal output of lint and doctor", () => {
    const repositories: string[] = [];

    async function repository(
        files: Readonly<Record<string, string>>,
    ): Promise<string> {
        const root = await stage(files);
        repositories.push(root);
        return root;
    }

    afterAll(async () => {
        await Promise.all(
            repositories.map((root) =>
                rm(root, { recursive: true, force: true }),
            ),
        );
    });

    describe("given file names and imports that hold control characters", () => {
        let root: string;

        beforeAll(async () => {
            root = await repository({
                "CLAUDE.md": `@docs/${NAME}.md\n@../${NAME}.md\n`,
                [`.github/agents/${NAME}.md`]: "x\n",
                [`.claude/agents/${NAME}.md`]: "x\n",
                [`${NAME}/CLAUDE.md`]: "x".repeat(1_048_577),
                [`.lousy-agents/lessons/${NAME}.md`]: "---\nid: 1\n---\n",
            });
        });

        it.each([
            "lint",
            "lint --subagents",
            "lint lessons",
            "lint --format json",
            "lint --format rdjsonl",
            "doctor",
            "doctor --summary",
            "doctor --format json",
            "doctor --summary --format json",
        ])("should write no raw control character for %s", async (command) => {
            const output = await runCli(root, command.split(" "));

            expect(`${output.stdout}${output.stderr}`).not.toMatch(UNSAFE);
        });

        it.each([["lint"], ["doctor"]])(
            "should show the name in escaped form when %s reports it",
            async (command) => {
                const output = await runCli(root, [command]);

                expect(`${output.stdout}${output.stderr}`).toContain(
                    ESCAPED_NAME,
                );
            },
        );

        it("should keep the exact name as the value in lint JSON output", async () => {
            const output = await runCli(root, ["lint", "--format", "json"]);

            const paths = (
                JSON.parse(output.stdout) as { filePath: string }[]
            ).map((diagnostic) => diagnostic.filePath);

            expect(paths).toContain(join(root, `.github/agents/${NAME}.md`));
        });

        it("should keep the exact name as the value in doctor JSON output", async () => {
            const output = await runCli(root, ["doctor", "--format", "json"]);

            const report = JSON.parse(output.stdout) as {
                inventory: { path: string }[];
            };

            expect(report.inventory.map((record) => record.path)).toContain(
                `${NAME}/CLAUDE.md`,
            );
        });
    });

    describe("given a file name that holds a line break", () => {
        let root: string;

        beforeAll(async () => {
            const name = `a\n${FORGED_LINE}`;
            root = await repository({
                [`.github/agents/${name}.md`]: "x\n",
                [`${name}/CLAUDE.md`]: "x".repeat(1_048_577),
            });
        });

        it.each([["lint"], ["doctor"]])(
            "should not let %s start a line with text from the name",
            async (command) => {
                const output = await runCli(root, [command]);

                expect(
                    linesOf(output).filter((line) =>
                        line.trimStart().startsWith(FORGED_LINE),
                    ),
                ).toEqual([]);
            },
        );
    });

    describe("given frontmatter that the YAML parser warns about", () => {
        it.each([["lint"], ["doctor"]])(
            "should write no raw control character when %s parses it",
            async (command) => {
                const skill = `---\nname: x\ndescription: d\nmetadata: !unknown "${ESC}[31m"\n---\n`;
                const root = await repository({
                    ".github/skills/x/SKILL.md": skill,
                    "CLAUDE.md": skill,
                });

                const output = await runCli(root, [command]);

                expect(`${output.stdout}${output.stderr}`).not.toMatch(UNSAFE);
            },
        );
    });

    describe("given a lint configuration that cannot be loaded", () => {
        it("should write no raw control character when lint fails", async () => {
            const root = await repository({
                "lousy-agents.config.json": `{"lint": ${ESC}[31m}`,
            });

            const output = await runCli(root, ["lint"]);

            expect(`${output.stdout}${output.stderr}`).not.toMatch(UNSAFE);
        });
    });

    describe("given a lint configuration with an extends key, which is not resolved", () => {
        it.each([
            ["a path", `./x\n${FORGED_LINE}${ESC}[31m`],
            ["not a string", [{ source: 5, name: `${OVERRIDE}${CSI}` }]],
        ])(
            "should print nothing from the configuration when the source is %s",
            async (_kind, source) => {
                const root = await repository({
                    "lousy-agents.config.json": JSON.stringify({
                        extends: source,
                    }),
                });

                const output = await runCli(root, ["lint"]);

                expect(`${output.stdout}${output.stderr}`).not.toMatch(UNSAFE);
                expect(
                    linesOf(output).filter((line) =>
                        line.trimStart().startsWith(FORGED_LINE),
                    ),
                ).toEqual([]);
                expect(output.stderr).not.toContain("Cannot extend config");
            },
        );
    });
});
