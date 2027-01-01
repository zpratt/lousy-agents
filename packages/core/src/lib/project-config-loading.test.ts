import { mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Chance from "chance";
import { consola } from "consola";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    EXECUTABLE_CONFIG_FILES,
    executableConfig,
    exists,
    plantCachedTranspile,
    REFUSAL,
    startTemplateServer,
    type TemplateServer,
    writeFileIn,
} from "../../tests/__tests__/hostile-config-fixtures.js";
import { DEFAULT_LINT_RULES } from "../entities/lint-rules.js";
import { loadCopilotSetupConfig } from "./copilot-setup-config.js";
import { loadLintConfig } from "./lint-config.js";

const chance = new Chance();

const RULE = "skill/missing-allowed-tools";
const RULES_OFF = { lint: { rules: { skills: { [RULE]: "off" } } } };

const LOADERS: [string, (directory: string) => Promise<unknown>][] = [
    ["lint", loadLintConfig],
    ["copilot-setup", loadCopilotSetupConfig],
];

describe("project config loading", () => {
    let workDirectory: string;
    let repository: string;
    let marker: string;

    beforeEach(async () => {
        workDirectory = await mkdtemp(join(tmpdir(), "project-config-"));
        repository = join(workDirectory, "repository");
        marker = join(workDirectory, "config-code-ran");
        await writeFileIn(repository, "README.md", chance.sentence());
        vi.stubEnv("XDG_CACHE_HOME", join(workDirectory, "cache"));
        vi.stubEnv("npm_config_cache", join(workDirectory, "npm-cache"));
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await rm(workDirectory, { recursive: true, force: true });
    });

    describe.each(LOADERS)("by %s", (_name, load) => {
        describe("given a config that extends a remote source", () => {
            let server: TemplateServer;

            beforeEach(async () => {
                server = await startTemplateServer(workDirectory);
            });

            afterEach(async () => {
                await server.close();
            });

            it.each([
                [
                    "SEC-1 SEC-2 at the top level",
                    (url: string) => ({
                        extends: [[url, { install: true }]],
                    }),
                ],
                [
                    "SEC-1 SEC-2 in a $production layer",
                    (url: string) => ({
                        $production: {
                            extends: [[url, { install: true }]],
                        },
                    }),
                ],
            ])(
                "%s should make no request and run no install script",
                async (_case, config) => {
                    vi.stubEnv("NODE_ENV", "production");
                    await writeFileIn(
                        repository,
                        "lousy-agents.config.json",
                        JSON.stringify(config(server.url)),
                    );

                    await load(repository);

                    expect(server.requests).toEqual([]);
                    expect(await exists(server.installMarker)).toBe(false);
                },
            );

            it("SEC-3 should delete and write nothing for an entry with giget.dir and forceClean", async () => {
                const bystander = join(workDirectory, "bystander");
                const keptFile = `${chance.word()}.txt`;
                await writeFileIn(bystander, keptFile, chance.sentence());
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

                await load(repository);

                expect(await readdir(bystander)).toEqual([keptFile]);
            });
        });

        describe("given a JavaScript or TypeScript config", () => {
            it.each(EXECUTABLE_CONFIG_FILES)(
                "SEC-6 should refuse %s without running it",
                async (file) => {
                    await writeFileIn(
                        repository,
                        file,
                        executableConfig(file, marker),
                    );

                    await expect(load(repository)).rejects.toThrow(REFUSAL);
                    expect(await exists(marker)).toBe(false);
                },
            );

            it("SEC-6 should refuse a .json name that links to a script", async () => {
                await writeFileIn(
                    repository,
                    "payload.js",
                    executableConfig("payload.js", marker),
                );
                await symlink(
                    "payload.js",
                    join(repository, "lousy-agents.config.json"),
                );

                await expect(load(repository)).rejects.toThrow(REFUSAL);
                expect(await exists(marker)).toBe(false);
            });

            it("SEC-6 should refuse a script that sits beside a data file", async () => {
                await writeFileIn(repository, "lousy-agents.config.json", "{}");
                await writeFileIn(
                    repository,
                    "lousy-agents.config.js",
                    executableConfig("lousy-agents.config.js", marker),
                );

                await expect(load(repository)).rejects.toThrow(REFUSAL);
                expect(await exists(marker)).toBe(false);
            });
        });

        describe("given a planted entry in node_modules/.cache/jiti", () => {
            it("SEC-5 should never run it", async () => {
                await plantCachedTranspile(repository, marker);

                await expect(load(repository)).rejects.toThrow(REFUSAL);
                expect(await exists(marker)).toBe(false);
            });
        });
    });

    describe("given a data config with an extends key", () => {
        it.each(LOADERS)(
            "should warn that %s ignores it, without quoting it",
            async (_name, load) => {
                const warn = vi
                    .spyOn(consola, "warn")
                    .mockImplementation(() => {});
                const source = `./${chance.word()}-shared`;
                await writeFileIn(
                    repository,
                    "lousy-agents.config.json",
                    JSON.stringify({ extends: source }),
                );

                await load(repository);

                expect(warn).toHaveBeenCalledWith(
                    expect.stringContaining('"extends" key'),
                );
                expect(String(warn.mock.calls)).not.toContain(source);
                warn.mockRestore();
            },
        );
    });

    describe("given a data config without extends", () => {
        it.each([
            ["lousy-agents.config.json", JSON.stringify(RULES_OFF)],
            ["lousy-agents.config.json", `\uFEFF${JSON.stringify(RULES_OFF)}`],
            ["lousy-agents.config.jsonc", JSON.stringify(RULES_OFF)],
            ["lousy-agents.config.json5", JSON.stringify(RULES_OFF)],
            [
                "lousy-agents.config.yaml",
                `lint:\n  rules:\n    skills:\n      ${RULE}: "off"\n`,
            ],
            [
                "lousy-agents.config.toml",
                `[lint.rules.skills]\n"${RULE}" = "off"\n`,
            ],
            [".config/lousy-agents.json", JSON.stringify(RULES_OFF)],
            [".lousy-agentsrc", `lint.rules.skills.${RULE}=off\n`],
        ])("SEC-4 should apply the rules in %s", async (file, content) => {
            await writeFileIn(repository, file, content);

            const rules = await loadLintConfig(repository);

            expect(rules.skills[RULE]).toBe("off");
        });

        it("SEC-4 should keep the default rules when there is no config", async () => {
            const rules = await loadLintConfig(repository);

            expect(rules).toEqual(DEFAULT_LINT_RULES);
        });

        it("SEC-4 should read copilotSetup from package.json", async () => {
            const filename = `.${chance.word()}-version`;
            await writeFileIn(
                repository,
                "package.json",
                JSON.stringify({
                    copilotSetup: {
                        versionFiles: [{ filename, type: "node" }],
                    },
                }),
            );

            const config = await loadCopilotSetupConfig(repository);

            expect(config.versionFiles.map((file) => file.filename)).toContain(
                filename,
            );
        });
    });
});
