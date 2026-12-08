import { link, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Chance from "chance";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
    DiscoveredScript,
    DiscoveredTool,
} from "../entities/feedback-loop.js";
import { FileSystemInstructionAnalysisGateway } from "./instruction-analysis-gateway.js";
import { FileSystemInstructionFileDiscoveryGateway } from "./instruction-file-discovery-gateway.js";

const chance = new Chance();

describe("FileSystemInstructionAnalysisGateway", () => {
    let gateway: FileSystemInstructionAnalysisGateway;
    let testDir: string;
    let instructionsDir: string;

    beforeEach(async () => {
        gateway = new FileSystemInstructionAnalysisGateway();
        testDir = join("/tmp", `test-instruction-analysis-${chance.guid()}`);
        instructionsDir = join(testDir, ".github", "instructions");
        await mkdir(instructionsDir, { recursive: true });
    });

    afterEach(async () => {
        await rm(testDir, { recursive: true, force: true });
    });

    describe("when no instruction files exist", () => {
        it("should return zero coverage for mandatory items", async () => {
            await rm(instructionsDir, { recursive: true, force: true });

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.summary.totalMandatory).toBe(1);
            expect(result.summary.totalDocumented).toBe(0);
            expect(result.summary.coveragePercentage).toBe(0);
            expect(result.missingInInstructions).toHaveLength(1);
        });
    });

    describe("when instructions document all mandatory items", () => {
        it("should return 100% coverage", async () => {
            const instructionContent = `
# Testing Instructions

Run tests using:
\`\`\`bash
npm test
\`\`\`

Build the project:
\`\`\`bash
npm run build
\`\`\`
`;

            await writeFile(
                join(instructionsDir, "test.instructions.md"),
                instructionContent,
            );

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
                {
                    name: "build",
                    command: "rspack build",
                    phase: "build",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.summary.totalMandatory).toBe(2);
            expect(result.summary.totalDocumented).toBe(2);
            expect(result.summary.coveragePercentage).toBe(100);
            expect(result.missingInInstructions).toHaveLength(0);
            expect(result.documentedInInstructions).toHaveLength(2);
        });
    });

    describe("when instructions document some mandatory items", () => {
        it("should return partial coverage", async () => {
            const instructionContent = `
# Testing Instructions

Run tests using:
\`\`\`bash
npm test
\`\`\`
`;

            await writeFile(
                join(instructionsDir, "test.instructions.md"),
                instructionContent,
            );

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
                {
                    name: "build",
                    command: "rspack build",
                    phase: "build",
                    isMandatory: true,
                },
                {
                    name: "lint",
                    command: "biome check",
                    phase: "lint",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.summary.totalMandatory).toBe(3);
            expect(result.summary.totalDocumented).toBe(1);
            expect(result.summary.coveragePercentage).toBe(33.33);
            expect(result.missingInInstructions).toHaveLength(2);
            expect(result.missingInInstructions.map((s) => s.name)).toEqual([
                "build",
                "lint",
            ]);
        });
    });

    describe("when checking .github/copilot-instructions.md", () => {
        it("should find references in copilot instructions file", async () => {
            const copilotInstructions = `
# Commands

\`\`\`bash
mise run test            # Run tests (vitest)
npm run build            # Production build
mise run lint            # Lint check
\`\`\`
`;

            await writeFile(
                join(testDir, ".github", "copilot-instructions.md"),
                copilotInstructions,
            );

            const tools: DiscoveredTool[] = [
                {
                    name: "mise run test",
                    fullCommand: "mise run test",
                    phase: "test",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, [], tools);

            expect(result.summary.totalDocumented).toBe(1);
            expect(result.documentedInInstructions).toHaveLength(1);
        });
    });

    describe("when finding references", () => {
        it("should capture line numbers and context", async () => {
            const instructionContent = `Line 1: Introduction
Line 2: Run tests with npm test
Line 3: More details`;

            await writeFile(
                join(instructionsDir, "test.instructions.md"),
                instructionContent,
            );

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.references).toHaveLength(1);
            expect(result.references[0]).toMatchObject({
                target: "test",
                line: 2,
                file: expect.stringContaining("test.instructions.md"),
            });
            expect(result.references[0].context).toContain("npm test");
        });

        it("should be case-insensitive when finding references", async () => {
            const instructionContent = `
Run tests using: NPM TEST
`;

            await writeFile(
                join(instructionsDir, "test.instructions.md"),
                instructionContent,
            );

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.summary.totalDocumented).toBe(1);
        });
    });

    describe("when analyzing mixed scripts and tools", () => {
        it("should check coverage for both scripts and tools", async () => {
            const instructionContent = `
# Commands

\`\`\`bash
npm test
mise run lint
\`\`\`
`;

            await writeFile(
                join(instructionsDir, "commands.instructions.md"),
                instructionContent,
            );

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
                {
                    name: "build",
                    command: "rspack build",
                    phase: "build",
                    isMandatory: true,
                },
            ];

            const tools: DiscoveredTool[] = [
                {
                    name: "mise run lint",
                    fullCommand: "mise run lint",
                    phase: "lint",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(
                testDir,
                scripts,
                tools,
            );

            expect(result.summary.totalMandatory).toBe(3);
            expect(result.summary.totalDocumented).toBe(2);
            expect(result.missingInInstructions.map((i) => i.name)).toEqual([
                "build",
            ]);
        });
    });

    describe("when non-mandatory items are not documented", () => {
        it("should not affect coverage percentage", async () => {
            const instructionContent = `
# Commands

\`\`\`bash
npm test
\`\`\`
`;

            await writeFile(
                join(instructionsDir, "test.instructions.md"),
                instructionContent,
            );

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
                {
                    name: "dev",
                    command: "tsx src/index.ts",
                    phase: "dev",
                    isMandatory: false,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            // dev is not mandatory, so it shouldn't affect coverage
            expect(result.summary.totalMandatory).toBe(1);
            expect(result.summary.totalDocumented).toBe(1);
            expect(result.summary.coveragePercentage).toBe(100);
        });
    });

    describe("when .github/copilot-instructions.md is a symlink to a file inside the repository", () => {
        it("should count scripts documented in the symlink target", async () => {
            const scriptName = chance.word({ length: 10 });
            const canonicalTarget = join(testDir, "canonical.md");
            await writeFile(canonicalTarget, `Run npm run ${scriptName}`);
            await symlink(
                canonicalTarget,
                join(testDir, ".github", "copilot-instructions.md"),
            );
            const scripts: DiscoveredScript[] = [
                {
                    name: scriptName,
                    command: chance.word(),
                    phase: "test",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.documentedInInstructions.map((s) => s.name)).toEqual([
                scriptName,
            ]);
            expect(result.references[0]?.file).toBe(
                join(".github", "copilot-instructions.md"),
            );
        });
    });

    describe("when .github/copilot-instructions.md is a symlink to a file outside the repository", () => {
        it("should return zero coverage instead of throwing", async () => {
            const scriptName = chance.word({ length: 10 });
            const outsideDir = join(tmpdir(), `outside-${chance.guid()}`);
            await mkdir(outsideDir, { recursive: true });
            const outsideTarget = join(outsideDir, "outside.md");
            await writeFile(outsideTarget, `Run npm run ${scriptName}`);
            await symlink(
                outsideTarget,
                join(testDir, ".github", "copilot-instructions.md"),
            );
            const scripts: DiscoveredScript[] = [
                {
                    name: scriptName,
                    command: chance.word(),
                    phase: "test",
                    isMandatory: true,
                },
            ];

            try {
                const result = await gateway.analyzeCoverage(
                    testDir,
                    scripts,
                    [],
                );

                expect(result.summary.totalDocumented).toBe(0);
                expect(result.missingInInstructions).toHaveLength(1);
            } finally {
                await rm(outsideDir, { recursive: true, force: true });
            }
        });
    });

    describe("when .github/instructions directory is a symlink to a directory inside the repository", () => {
        it("should count scripts documented in files of the symlink target", async () => {
            const scriptName = chance.word({ length: 10 });
            await rm(instructionsDir, { recursive: true, force: true });
            const realDir = join(testDir, "real-instructions");
            await mkdir(realDir, { recursive: true });
            await writeFile(
                join(realDir, "test.instructions.md"),
                `Run npm run ${scriptName}`,
            );
            await symlink(realDir, join(testDir, ".github", "instructions"));
            const scripts: DiscoveredScript[] = [
                {
                    name: scriptName,
                    command: chance.word(),
                    phase: "test",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.summary.totalDocumented).toBe(1);
            expect(result.missingInInstructions).toEqual([]);
        });
    });

    describe("when matching with word boundaries", () => {
        it("should not match substrings within words (e.g., test in testing)", async () => {
            const instructionContent = `
# Testing Guide

We use comprehensive testing strategies.
The latest version includes new features.
`;

            await writeFile(
                join(instructionsDir, "test.instructions.md"),
                instructionContent,
            );

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            // "test" should NOT match "testing" or "latest"
            expect(result.summary.totalDocumented).toBe(0);
            expect(result.missingInInstructions).toHaveLength(1);
        });

        it("should match script names with word boundaries", async () => {
            const instructionContent = `
Run the test suite:
\`\`\`bash
npm test
\`\`\`
`;

            await writeFile(
                join(instructionsDir, "test.instructions.md"),
                instructionContent,
            );

            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            // "test" SHOULD match when it appears as a word (will find it in multiple lines)
            expect(result.summary.totalDocumented).toBe(1);
            expect(result.references.length).toBeGreaterThan(0);
        });
    });

    describe("when ordering references", () => {
        it("should list each script's references before the tool references, each in line order", async () => {
            const instructionContent = [
                "mise run lint before commit",
                "build the package",
                "mise run lint again",
            ].join("\n");
            await writeFile(
                join(instructionsDir, "order.instructions.md"),
                instructionContent,
            );
            const scripts: DiscoveredScript[] = [
                {
                    name: "build",
                    command: "rspack build",
                    phase: "build",
                    isMandatory: true,
                },
            ];
            const tools: DiscoveredTool[] = [
                {
                    name: "mise run lint",
                    fullCommand: "mise run lint",
                    phase: "lint",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(
                testDir,
                scripts,
                tools,
            );

            expect(
                result.references.map((r) => ({
                    target: r.target,
                    line: r.line,
                })),
            ).toEqual([
                { target: "build", line: 2 },
                { target: "mise run lint", line: 1 },
                { target: "mise run lint", line: 3 },
            ]);
        });

        it("should follow the order the scripts are given rather than the line order", async () => {
            const instructionContent = ["build first", "test second"].join(
                "\n",
            );
            await writeFile(
                join(instructionsDir, "order.instructions.md"),
                instructionContent,
            );
            const scripts: DiscoveredScript[] = [
                {
                    name: "test",
                    command: "vitest run",
                    phase: "test",
                    isMandatory: true,
                },
                {
                    name: "build",
                    command: "rspack build",
                    phase: "build",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.references.map((r) => r.target)).toEqual([
                "test",
                "build",
            ]);
        });
    });

    describe("when mandatory items are documented in different instruction files", () => {
        it("should aggregate references and documented items across all files", async () => {
            await writeFile(
                join(instructionsDir, "first.instructions.md"),
                "build the package",
            );
            await writeFile(
                join(instructionsDir, "second.instructions.md"),
                "lint the package",
            );
            const scripts: DiscoveredScript[] = [
                {
                    name: "build",
                    command: "rspack build",
                    phase: "build",
                    isMandatory: true,
                },
                {
                    name: "lint",
                    command: "biome check",
                    phase: "lint",
                    isMandatory: true,
                },
                {
                    name: "deploy",
                    command: "npm publish",
                    phase: "build",
                    isMandatory: true,
                },
            ];

            const result = await gateway.analyzeCoverage(testDir, scripts, []);

            expect(result.references.map((r) => r.target).sort()).toEqual([
                "build",
                "lint",
            ]);
            expect(result.documentedInInstructions.map((i) => i.name)).toEqual([
                "build",
                "lint",
            ]);
            expect(result.missingInInstructions.map((i) => i.name)).toEqual([
                "deploy",
            ]);
        });
    });

    describe("when a mandatory script is documented only in a nested or newly discovered instruction file", () => {
        it.each([
            "packages/a/CLAUDE.md",
            "packages/a/CLAUDE.local.md",
            "services/p/AGENTS.override.md",
            "CLAUDE.local.md",
            "GEMINI.md",
            ".claude/rules/testing.md",
        ])(
            "should count the script as documented in %s",
            async (relativePath) => {
                const scriptName = chance.word({ length: 10 });
                const absolutePath = join(testDir, ...relativePath.split("/"));
                await mkdir(join(absolutePath, ".."), { recursive: true });
                await writeFile(
                    absolutePath,
                    `# Commands\n\nRun npm run ${scriptName} before you commit.\n`,
                );
                const scripts: DiscoveredScript[] = [
                    {
                        name: scriptName,
                        command: chance.word(),
                        phase: "test",
                        isMandatory: true,
                    },
                ];

                const result = await gateway.analyzeCoverage(
                    testDir,
                    scripts,
                    [],
                );

                expect(result.summary.totalDocumented).toBe(1);
            },
        );
    });

    describe("when discovery stops at its directory limit", () => {
        const DiscoveryLimitRuleId = "instruction/discovery-limit-reached";

        beforeEach(async () => {
            for (const name of ["s1", "s2"]) {
                const directory = join(instructionsDir, name);
                await mkdir(directory, { recursive: true });
                await writeFile(
                    join(directory, "a.instructions.md"),
                    chance.sentence(),
                );
            }
        });

        it("should report the limit in the coverage result instead of dropping it", async () => {
            const capped = new FileSystemInstructionAnalysisGateway(
                new FileSystemInstructionFileDiscoveryGateway({
                    maxDirectories: 1,
                }),
            );

            const result = await capped.analyzeCoverage(testDir, [], []);

            expect(result.diagnostics).toEqual([
                {
                    ruleId: DiscoveryLimitRuleId,
                    message:
                        "Instruction file discovery stopped after listing 1 directories, so instruction files in the remaining directories were not analyzed.",
                },
            ]);
        });

        it("should report no diagnostics when the whole tree was listed", async () => {
            const result = await gateway.analyzeCoverage(testDir, [], []);

            expect(result.diagnostics).toEqual([]);
        });
    });

    describe("when some of the instruction files cannot be read", () => {
        const oversizeBytes = 1_048_577;
        const documentedScript = chance.word({ length: 12 });

        function mandatory(name: string): DiscoveredScript {
            return {
                name,
                command: chance.word(),
                phase: "test",
                isMandatory: true,
            };
        }

        async function writeUnreadableAndReadableFiles(): Promise<void> {
            await writeFile(join(testDir, "CLAUDE.md"), "# Claude\n");
            await link(join(testDir, "CLAUDE.md"), join(testDir, "AGENTS.md"));
            await writeFile(
                join(testDir, ".github", "copilot-instructions.md"),
                "a".repeat(oversizeBytes),
            );
            await writeFile(
                join(instructionsDir, "docs.instructions.md"),
                `Run npm run ${documentedScript} before you commit.\n`,
            );
        }

        it("should still measure coverage over the files it can read", async () => {
            await writeUnreadableAndReadableFiles();

            const result = await gateway.analyzeCoverage(
                testDir,
                [mandatory(documentedScript)],
                [],
            );

            expect(result.summary.totalDocumented).toBe(1);
            expect(result.references).toEqual([
                expect.objectContaining({ target: documentedScript }),
            ]);
        });

        it("should report each file it could not read, by path, with the reason", async () => {
            await writeUnreadableAndReadableFiles();

            const result = await gateway.analyzeCoverage(
                testDir,
                [mandatory(documentedScript)],
                [],
            );

            expect(result.diagnostics).toEqual([
                {
                    ruleId: "instruction/parse-error",
                    message: expect.stringMatching(
                        /^Could not read \.github\/copilot-instructions\.md \(.*size limit.*\), so it was not checked/,
                    ),
                },
                {
                    ruleId: "instruction/parse-error",
                    message: expect.stringMatching(
                        /^Could not read AGENTS\.md \(.*hard.*\), so it was not checked/,
                    ),
                },
                {
                    ruleId: "instruction/parse-error",
                    message: expect.stringMatching(
                        /^Could not read CLAUDE\.md \(.*hard.*\), so it was not checked/,
                    ),
                },
            ]);
        });
    });

    describe("when an instruction file is larger than a million bytes but within the size limit", () => {
        const scriptName = chance.word({ length: 12 });
        const sentence = `Run npm run ${scriptName} before you commit.\n`;
        const fileSizeJustOverOneMillion = 1_000_001;

        it("should read it, so lint and doctor agree on the size at which a file is too large", async () => {
            await writeFile(
                join(instructionsDir, "big.instructions.md"),
                sentence +
                    "a".repeat(fileSizeJustOverOneMillion - sentence.length),
            );

            const result = await gateway.analyzeCoverage(
                testDir,
                [
                    {
                        name: scriptName,
                        command: chance.word(),
                        phase: "test",
                        isMandatory: true,
                    },
                ],
                [],
            );

            expect(result.diagnostics).toEqual([]);
            expect(result.summary.totalDocumented).toBe(1);
        });
    });
});
