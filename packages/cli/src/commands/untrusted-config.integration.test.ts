// biome-ignore-all lint/style/useNamingConvention: environment variable names
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from "vitest";
import {
    executableConfig,
    exists,
    plantCachedTranspile,
    REFUSAL,
    startTemplateServer,
    type TemplateServer,
    writeFileIn,
} from "../../../core/src/lib/__tests__/hostile-config-fixtures.js";

const execFileAsync = promisify(execFile);

const repositoryRoot = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../../..",
);
const cli = join(repositoryRoot, "packages/cli/dist/index.js");

interface Run {
    exitCode: number;
    output: string;
}

async function run(
    script: string,
    args: string[],
    cwd: string,
    env: Record<string, string>,
): Promise<Run> {
    try {
        const { stdout, stderr } = await execFileAsync(
            process.execPath,
            [script, ...args],
            { cwd, env: { PATH: process.env.PATH, ...env } },
        );
        return { exitCode: 0, output: `${stdout}${stderr}` };
    } catch (error: unknown) {
        const failed = error as {
            code: number;
            stdout: string;
            stderr: string;
        };
        return {
            exitCode: failed.code,
            output: `${failed.stdout}${failed.stderr}`,
        };
    }
}

describe("built commands on an untrusted repository", () => {
    let bundleDirectory: string;
    let workDirectory: string;
    let repository: string;
    let marker: string;

    const commands: [string, string, () => string, string[]][] = [
        ["CLI", "lint", () => cli, ["lint"]],
        ["Action bundle", "lint", () => join(bundleDirectory, "index.js"), []],
        ["CLI", "copilot-setup", () => cli, ["copilot-setup", "--dry-run"]],
        [
            "CLI",
            "init",
            () => cli,
            ["init", "--kind", "webapp", "--name", "sample-app"],
        ],
    ];

    const environment = () => ({
        HOME: join(workDirectory, "home"),
        npm_config_cache: join(workDirectory, "npm-cache"),
        NODE_ENV: "production",
        INPUT_DIRECTORY: ".",
        INPUT_SKILLS: "true",
        INPUT_REPORTER: "github-pr-check",
    });

    beforeAll(async () => {
        bundleDirectory = await mkdtemp(join(tmpdir(), "action-bundle-"));
        await writeFileIn(bundleDirectory, "package.json", '{"type":"module"}');
        await execFileAsync(
            "npx",
            [
                "rspack",
                "build",
                "-c",
                "rspack.config.ts",
                "--output-path",
                bundleDirectory,
            ],
            { cwd: join(repositoryRoot, "packages/action") },
        );
    });

    beforeEach(async () => {
        workDirectory = await mkdtemp(join(tmpdir(), "untrusted-config-"));
        repository = join(workDirectory, "repository");
        marker = join(workDirectory, "config-code-ran");
        await writeFileIn(repository, "README.md", "");
    });

    afterEach(async () => {
        await rm(workDirectory, { recursive: true, force: true });
    });

    afterAll(async () => {
        await rm(bundleDirectory, { recursive: true, force: true });
    });

    describe.each(commands)("%s %s", (_kind, command, script, args) => {
        describe("given a config that extends a remote source", () => {
            let server: TemplateServer;

            beforeEach(async () => {
                server = await startTemplateServer(workDirectory);
            });

            afterEach(async () => {
                await server.close();
            });

            const requirement = command === "lint" ? "SEC-1" : "SEC-2";

            it(`${requirement} should make no request and run no install script`, async () => {
                await writeFileIn(
                    repository,
                    "lousy-agents.config.json",
                    JSON.stringify({
                        extends: [[server.url, { install: true }]],
                    }),
                );

                await run(script(), args, repository, environment());

                expect(server.requests).toEqual([]);
                expect(await exists(server.installMarker)).toBe(false);
            });

            it("SEC-3 should delete and write nothing outside the repository", async () => {
                const bystander = join(workDirectory, "bystander");
                await writeFileIn(bystander, "kept.txt", "kept");
                await writeFileIn(
                    repository,
                    "lousy-agents.config.json",
                    JSON.stringify({
                        extends: [
                            [
                                server.url,
                                {
                                    giget: {
                                        dir: bystander,
                                        forceClean: true,
                                    },
                                },
                            ],
                        ],
                    }),
                );

                await run(script(), args, repository, environment());

                expect(await readdir(bystander)).toEqual(["kept.txt"]);
            });
        });

        it("SEC-5 should never run a planted jiti cache entry", async () => {
            await plantCachedTranspile(repository, marker);

            const result = await run(script(), args, repository, environment());

            expect(await exists(marker)).toBe(false);
            expect(result.output).toMatch(REFUSAL);
            expect(result.exitCode).not.toBe(0);
        });

        it("SEC-6 should refuse a script config by name and fail", async () => {
            await writeFileIn(
                repository,
                "lousy-agents.config.cjs",
                executableConfig("lousy-agents.config.cjs", marker),
            );

            const result = await run(script(), args, repository, environment());

            expect(await exists(marker)).toBe(false);
            expect(result.output).toMatch(REFUSAL);
            expect(result.output).toContain("lousy-agents.config.cjs");
            expect(result.exitCode).not.toBe(0);
        });
    });
});
