import { chmod, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import Chance from "chance";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DISCOVERY_LIMIT_REACHED_RULE_ID } from "../entities/lint-rules.js";
import { subagentDirectoryRoots } from "../lib/agentic-location-matchers.js";
import { FileSystemSubagentLintGateway } from "./subagent-lint-gateway.js";

const chance = new Chance();

describe("FileSystemSubagentLintGateway", () => {
    let testDir: string;
    let gateway: FileSystemSubagentLintGateway;

    beforeEach(async () => {
        testDir = join(tmpdir(), `test-subagent-lint-gw-${chance.guid()}`);
        await mkdir(testDir, { recursive: true });
        gateway = new FileSystemSubagentLintGateway();
    });

    afterEach(async () => {
        await rm(testDir, { recursive: true, force: true });
    });

    describe("discoverSubagents", () => {
        it("should not spend its directory budget on a linked tree, so a later directory is still discovered", async () => {
            const rootDir = join(testDir, ".claude", "agents");
            await mkdir(rootDir, { recursive: true });
            for (const name of ["1", "2", "3", "4"]) {
                await mkdir(join(testDir, "vendor", name), {
                    recursive: true,
                });
            }
            await symlink(join(testDir, "vendor"), join(rootDir, "a-vendor"));
            await mkdir(join(rootDir, "z-team"), { recursive: true });
            await writeFile(join(rootDir, "z-team", "reviewer.md"), "# a\n");
            const diagnostics: { ruleId: string; message: string }[] = [];
            const capped = new FileSystemSubagentLintGateway({
                maxDirectories: 3,
            });

            const found = await capped.discoverSubagents(
                testDir,
                (diagnostic) => diagnostics.push(diagnostic),
            );

            expect(found.map((file) => file.subagentName)).toEqual([
                "reviewer",
            ]);
            expect(diagnostics).toEqual([]);
        });

        it("should skip a file whose name contains two dots", async () => {
            const rootDir = join(testDir, ".claude", "agents");
            await mkdir(rootDir, { recursive: true });
            await writeFile(join(rootDir, "review..strict.md"), "# a\n");
            await writeFile(join(rootDir, "plain.md"), "# a\n");

            const found = await gateway.discoverSubagents(testDir);

            expect(found.map((file) => file.subagentName)).toEqual(["plain"]);
        });

        it.skipIf(process.getuid?.() === 0)(
            "should surface a directory it is not permitted to list",
            async () => {
                const locked = join(testDir, ".claude", "agents", "team");
                await mkdir(locked, { recursive: true });
                await writeFile(join(locked, "reviewer.md"), "# a\n");
                await chmod(locked, 0o000);

                try {
                    await expect(
                        gateway.discoverSubagents(testDir),
                    ).rejects.toMatchObject({
                        code: "EACCES",
                    });
                } finally {
                    await chmod(locked, 0o755);
                }
            },
        );
        it("should report a directory cap hit instead of dropping it", async () => {
            const agentsDir = join(testDir, ".claude", "agents");
            await mkdir(join(agentsDir, "one"), { recursive: true });
            await writeFile(join(agentsDir, "one", "helper.md"), "# helper\n");
            const diagnostics: { ruleId: string; message: string }[] = [];
            const capped = new FileSystemSubagentLintGateway({
                maxDirectories: 1,
            });

            await capped.discoverSubagents(testDir, (diagnostic) =>
                diagnostics.push(diagnostic),
            );

            expect(diagnostics).toEqual([
                expect.objectContaining({
                    ruleId: DISCOVERY_LIMIT_REACHED_RULE_ID,
                }),
            ]);
        });

        describe("when .claude/agents/ does not exist", () => {
            it("should return an empty array", async () => {
                // Act
                const subagents = await gateway.discoverSubagents(testDir);

                // Assert
                expect(subagents).toEqual([]);
            });
        });

        describe("when .claude/agents/ contains markdown files", () => {
            it("should discover subagent files with correct names", async () => {
                // Arrange
                const subagentsDir = join(testDir, ".claude", "agents");
                await mkdir(subagentsDir, { recursive: true });
                await writeFile(
                    join(subagentsDir, "reviewer.md"),
                    "---\nname: reviewer\ndescription: test\n---\n",
                );
                await writeFile(
                    join(subagentsDir, "planner.md"),
                    "---\nname: planner\ndescription: test\n---\n",
                );

                // Act
                const subagents = await gateway.discoverSubagents(testDir);

                // Assert
                expect(subagents).toHaveLength(2);
                const names = subagents.map((a) => a.subagentName).sort();
                expect(names).toEqual(["planner", "reviewer"]);
            });
        });

        describe("when .claude/agents/ contains subdirectories with markdown files", () => {
            it("should discover subagent files in nested directories", async () => {
                // Arrange
                const subagentsDir = join(testDir, ".claude", "agents");
                const teamDir = join(subagentsDir, "team");
                await mkdir(teamDir, { recursive: true });
                await writeFile(
                    join(subagentsDir, "reviewer.md"),
                    "---\nname: reviewer\ndescription: test\n---\n",
                );
                await writeFile(
                    join(teamDir, "planner.md"),
                    "---\nname: planner\ndescription: test\n---\n",
                );

                // Act
                const subagents = await gateway.discoverSubagents(testDir);

                // Assert
                expect(subagents).toHaveLength(2);
                const names = subagents.map((a) => a.subagentName).sort();
                expect(names).toEqual(["planner", "reviewer"]);
            });
        });

        describe("when .claude/agents/ holds Claude memory or rules files", () => {
            const subagentDefinition = "team/planner.md";
            const claudeFiles = [
                "CLAUDE.md",
                "team/CLAUDE.md",
                "team/CLAUDE.local.md",
                "team/.claude/rules/style.md",
            ];

            it("should leave them to instruction lint and discover only the subagent definition", async () => {
                for (const relativePath of [
                    subagentDefinition,
                    ...claudeFiles,
                ]) {
                    const filePath = join(
                        testDir,
                        ".claude",
                        "agents",
                        ...relativePath.split("/"),
                    );
                    await mkdir(dirname(filePath), { recursive: true });
                    await writeFile(filePath, "# Notes\n");
                }

                const subagents = await gateway.discoverSubagents(testDir);

                expect(
                    subagents.map((subagent) => subagent.subagentName),
                ).toEqual(["planner"]);
            });
        });

        describe("when .claude/agents/ contains non-markdown files", () => {
            it("should skip non-markdown files", async () => {
                // Arrange
                const subagentsDir = join(testDir, ".claude", "agents");
                await mkdir(subagentsDir, { recursive: true });
                await writeFile(
                    join(subagentsDir, "reviewer.md"),
                    "---\nname: reviewer\n---\n",
                );
                await writeFile(
                    join(subagentsDir, "config.json"),
                    '{ "key": "value" }',
                );

                // Act
                const subagents = await gateway.discoverSubagents(testDir);

                // Assert
                expect(subagents).toHaveLength(1);
                expect(subagents[0].subagentName).toBe("reviewer");
            });
        });

        describe("when subagents exist under every catalog subagent root", () => {
            it("should discover markdown from all subagentDirectoryRoots()", async () => {
                // Arrange
                const expectedNames: string[] = [];
                for (const [
                    index,
                    root,
                ] of subagentDirectoryRoots().entries()) {
                    const subagentName = `catalog-subagent-${index}`;
                    expectedNames.push(subagentName);
                    const subagentsDir = join(testDir, ...root.split("/"));
                    await mkdir(subagentsDir, { recursive: true });
                    await writeFile(
                        join(subagentsDir, `${subagentName}.md`),
                        `---\nname: ${subagentName}\ndescription: test\n---\n`,
                    );
                }

                // Act
                const subagents = await gateway.discoverSubagents(testDir);

                // Assert
                expect(subagents).toHaveLength(expectedNames.length);
                const names = subagents.map((a) => a.subagentName).sort();
                expect(names).toEqual([...expectedNames].sort());
            });
        });
    });

    describe("parseFrontmatter", () => {
        describe("when content has valid YAML frontmatter", () => {
            it("should return parsed data with field line numbers", () => {
                // Arrange
                const content =
                    "---\nname: reviewer\ndescription: A reviewer subagent\n---\n# Content\n";

                // Act
                const result = gateway.parseFrontmatter(content);

                // Assert
                expect(result).not.toBeNull();
                expect(result?.data).toEqual({
                    name: "reviewer",
                    description: "A reviewer subagent",
                });
                expect(result?.fieldLines.get("name")).toBe(2);
                expect(result?.fieldLines.get("description")).toBe(3);
            });
        });

        describe("when content has no frontmatter", () => {
            it("should return null", () => {
                // Arrange
                const content = "# No frontmatter\nJust content\n";

                // Act
                const result = gateway.parseFrontmatter(content);

                // Assert
                expect(result).toBeNull();
            });
        });
    });

    describe("readSubagentFileContent", () => {
        it("should read file content as UTF-8", async () => {
            // Arrange
            const subagentsDir = join(testDir, ".claude", "agents");
            await mkdir(subagentsDir, { recursive: true });
            const expectedContent = "---\nname: test\ndescription: test\n---\n";
            const filePath = join(subagentsDir, "test.md");
            await writeFile(filePath, expectedContent);

            // Act
            const content = await gateway.readSubagentFileContent(filePath);

            // Assert
            expect(content).toBe(expectedContent);
        });

        describe("given a symbolic link file", () => {
            it.skipIf(process.platform === "win32")(
                "should reject with an error identifying the symlink",
                async () => {
                    // Arrange
                    const subagentsDir = join(testDir, ".claude", "agents");
                    await mkdir(subagentsDir, { recursive: true });
                    const realFile = join(subagentsDir, "real-subagent.md");
                    const linkFile = join(subagentsDir, "link-subagent.md");
                    await writeFile(
                        realFile,
                        "---\nname: test\ndescription: test\n---\n",
                    );
                    await symlink(realFile, linkFile);

                    // Act & Assert
                    await expect(
                        gateway.readSubagentFileContent(linkFile),
                    ).rejects.toThrow("Symlinks are not allowed");
                },
            );
        });

        describe("given a file exceeding the size limit", () => {
            it("should reject with a size limit error", async () => {
                // Arrange — write a file just over 1 MB
                const subagentsDir = join(testDir, ".claude", "agents");
                await mkdir(subagentsDir, { recursive: true });
                const filePath = join(subagentsDir, "huge-subagent.md");
                const oversizeContent = "x".repeat(1_048_576 + 1);
                await writeFile(filePath, oversizeContent);

                // Act & Assert
                await expect(
                    gateway.readSubagentFileContent(filePath),
                ).rejects.toThrow("exceeds size limit");
            });
        });
    });
});
