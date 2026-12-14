import { chmod, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import Chance from "chance";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DISCOVERY_LIMIT_REACHED_RULE_ID } from "../entities/lint-rules.js";
import { agentDirectoryRoots } from "../lib/agentic-location-matchers.js";
import { FileSystemAgentLintGateway } from "./agent-lint-gateway.js";

const chance = new Chance();

describe("FileSystemAgentLintGateway", () => {
    let testDir: string;
    let gateway: FileSystemAgentLintGateway;

    beforeEach(async () => {
        testDir = join(tmpdir(), `test-agent-lint-gw-${chance.guid()}`);
        await mkdir(testDir, { recursive: true });
        gateway = new FileSystemAgentLintGateway();
    });

    afterEach(async () => {
        await rm(testDir, { recursive: true, force: true });
    });

    describe("discoverAgents", () => {
        it("should not spend its directory budget on a linked tree, so a later directory is still discovered", async () => {
            const rootDir = join(testDir, ".github", "agents");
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
            const capped = new FileSystemAgentLintGateway({
                maxDirectories: 3,
            });

            const found = await capped.discoverAgents(testDir, (diagnostic) =>
                diagnostics.push(diagnostic),
            );

            expect(found.map((file) => file.agentName)).toEqual(["reviewer"]);
            expect(diagnostics).toEqual([]);
        });

        it("should skip a file whose name contains two dots", async () => {
            const rootDir = join(testDir, ".github", "agents");
            await mkdir(rootDir, { recursive: true });
            await writeFile(join(rootDir, "review..strict.md"), "# a\n");
            await writeFile(join(rootDir, "plain.md"), "# a\n");

            const found = await gateway.discoverAgents(testDir);

            expect(found.map((file) => file.agentName)).toEqual(["plain"]);
        });

        it.skipIf(process.getuid?.() === 0)(
            "should surface a directory it is not permitted to list",
            async () => {
                const locked = join(testDir, ".github", "agents", "team");
                await mkdir(locked, { recursive: true });
                await writeFile(join(locked, "reviewer.md"), "# a\n");
                await chmod(locked, 0o000);

                try {
                    await expect(
                        gateway.discoverAgents(testDir),
                    ).rejects.toMatchObject({
                        code: "EACCES",
                    });
                } finally {
                    await chmod(locked, 0o755);
                }
            },
        );
        it("should report a directory cap hit instead of dropping it", async () => {
            const agentsDir = join(testDir, ".github", "agents");
            await mkdir(join(agentsDir, "one"), { recursive: true });
            await mkdir(join(agentsDir, "two"), { recursive: true });
            await writeFile(join(agentsDir, "one", "a.md"), "# a\n");
            await writeFile(join(agentsDir, "two", "b.md"), "# b\n");
            const diagnostics: { ruleId: string; message: string }[] = [];
            const capped = new FileSystemAgentLintGateway({
                maxDirectories: 1,
            });

            await capped.discoverAgents(testDir, (diagnostic) =>
                diagnostics.push(diagnostic),
            );

            expect(diagnostics).toEqual([
                expect.objectContaining({
                    ruleId: DISCOVERY_LIMIT_REACHED_RULE_ID,
                    message: expect.stringContaining("1 directories"),
                }),
            ]);
        });

        describe("when .github/agents/ does not exist", () => {
            it("should return an empty array", async () => {
                // Act
                const agents = await gateway.discoverAgents(testDir);

                // Assert
                expect(agents).toEqual([]);
            });
        });

        describe("when .github/agents/ contains markdown files", () => {
            it("should discover agent files with correct names", async () => {
                // Arrange
                const agentsDir = join(testDir, ".github", "agents");
                await mkdir(agentsDir, { recursive: true });
                await writeFile(
                    join(agentsDir, "security.md"),
                    "---\nname: security\ndescription: test\n---\n",
                );
                await writeFile(
                    join(agentsDir, "reviewer.md"),
                    "---\nname: reviewer\ndescription: test\n---\n",
                );

                // Act
                const agents = await gateway.discoverAgents(testDir);

                // Assert
                expect(agents).toHaveLength(2);
                const names = agents.map((a) => a.agentName).sort();
                expect(names).toEqual(["reviewer", "security"]);
            });
        });

        describe("when .github/agents/ contains .agent.md files", () => {
            it("should strip the .agent.md compound extension from the agent name", async () => {
                // Arrange
                const agentsDir = join(testDir, ".github", "agents");
                await mkdir(agentsDir, { recursive: true });
                await writeFile(
                    join(agentsDir, "agent-reviewer.agent.md"),
                    "---\nname: agent-reviewer\ndescription: test\n---\n",
                );
                await writeFile(
                    join(agentsDir, "feature-planner.agent.md"),
                    "---\nname: feature-planner\ndescription: test\n---\n",
                );

                // Act
                const agents = await gateway.discoverAgents(testDir);

                // Assert
                expect(agents).toHaveLength(2);
                const names = agents.map((a) => a.agentName).sort();
                expect(names).toEqual(["agent-reviewer", "feature-planner"]);
            });
        });

        describe("when .github/agents/ contains a mix of .md and .agent.md files", () => {
            it("should extract correct agent names for both extensions", async () => {
                // Arrange
                const agentsDir = join(testDir, ".github", "agents");
                await mkdir(agentsDir, { recursive: true });
                await writeFile(
                    join(agentsDir, "reviewer.md"),
                    "---\nname: reviewer\ndescription: test\n---\n",
                );
                await writeFile(
                    join(agentsDir, "feature-planner.agent.md"),
                    "---\nname: feature-planner\ndescription: test\n---\n",
                );

                // Act
                const agents = await gateway.discoverAgents(testDir);

                // Assert
                expect(agents).toHaveLength(2);
                const names = agents.map((a) => a.agentName).sort();
                expect(names).toEqual(["feature-planner", "reviewer"]);
            });
        });

        describe("when .github/agents/ contains subdirectories with markdown files", () => {
            it("should discover agent files in nested directories", async () => {
                // Arrange
                const agentsDir = join(testDir, ".github", "agents");
                const teamDir = join(agentsDir, "team");
                await mkdir(teamDir, { recursive: true });
                await writeFile(
                    join(agentsDir, "security.md"),
                    "---\nname: security\ndescription: test\n---\n",
                );
                await writeFile(
                    join(teamDir, "reviewer.md"),
                    "---\nname: reviewer\ndescription: test\n---\n",
                );

                // Act
                const agents = await gateway.discoverAgents(testDir);

                // Assert
                expect(agents).toHaveLength(2);
                const names = agents.map((a) => a.agentName).sort();
                expect(names).toEqual(["reviewer", "security"]);
            });
        });

        describe("when a subdirectory of .github/agents/ holds Claude memory or rules files", () => {
            const agentProfile = "team/reviewer.agent.md";
            const claudeFiles = [
                "team/CLAUDE.md",
                "team/CLAUDE.local.md",
                "team/.claude/rules/style.md",
            ];

            async function writeAgentsTree(
                relativePaths: readonly string[],
            ): Promise<void> {
                for (const relativePath of relativePaths) {
                    const filePath = join(
                        testDir,
                        ".github",
                        "agents",
                        ...relativePath.split("/"),
                    );
                    await mkdir(dirname(filePath), { recursive: true });
                    await writeFile(filePath, "# Notes\n");
                }
            }

            it("should leave them to instruction lint and discover only the agent profile", async () => {
                await writeAgentsTree([agentProfile, ...claudeFiles]);

                const agents = await gateway.discoverAgents(testDir);

                expect(agents.map((agent) => agent.agentName)).toEqual([
                    "reviewer",
                ]);
            });

            it("should still discover a top-level CLAUDE.md as a Copilot agent profile", async () => {
                await writeAgentsTree(["CLAUDE.md"]);

                const agents = await gateway.discoverAgents(testDir);

                expect(agents.map((agent) => agent.agentName)).toEqual([
                    "CLAUDE",
                ]);
            });
        });

        describe("when .github/agents/ contains non-markdown files", () => {
            it("should skip non-markdown files", async () => {
                // Arrange
                const agentsDir = join(testDir, ".github", "agents");
                await mkdir(agentsDir, { recursive: true });
                await writeFile(
                    join(agentsDir, "security.md"),
                    "---\nname: security\n---\n",
                );
                await writeFile(
                    join(agentsDir, "config.json"),
                    '{ "key": "value" }',
                );

                // Act
                const agents = await gateway.discoverAgents(testDir);

                // Assert
                expect(agents).toHaveLength(1);
                expect(agents[0].agentName).toBe("security");
            });
        });

        describe("when agents exist under every catalog agent root", () => {
            it("should discover markdown from all agentDirectoryRoots()", async () => {
                // Arrange
                const expectedNames: string[] = [];
                for (const [index, root] of agentDirectoryRoots().entries()) {
                    const agentName = `catalog-agent-${index}`;
                    expectedNames.push(agentName);
                    const agentsDir = join(testDir, ...root.split("/"));
                    await mkdir(agentsDir, { recursive: true });
                    await writeFile(
                        join(agentsDir, `${agentName}.md`),
                        `---\nname: ${agentName}\ndescription: test\n---\n`,
                    );
                }

                // Act
                const agents = await gateway.discoverAgents(testDir);

                // Assert
                expect(agents).toHaveLength(expectedNames.length);
                const names = agents.map((a) => a.agentName).sort();
                expect(names).toEqual([...expectedNames].sort());
            });
        });
    });

    describe("parseFrontmatter", () => {
        describe("when content has valid YAML frontmatter", () => {
            it("should return parsed data with field line numbers", () => {
                // Arrange
                const content =
                    "---\nname: security\ndescription: A security agent\n---\n# Content\n";

                // Act
                const result = gateway.parseFrontmatter(content);

                // Assert
                expect(result).not.toBeNull();
                expect(result?.data).toEqual({
                    name: "security",
                    description: "A security agent",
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

        describe("when content has invalid YAML", () => {
            it("should return null", () => {
                // Arrange
                const content = "---\n- :\n  - : [\n---\n";

                // Act
                const result = gateway.parseFrontmatter(content);

                // Assert
                expect(result).toBeNull();
            });
        });
    });

    describe("readAgentFileContent", () => {
        it("should read file content as UTF-8", async () => {
            // Arrange
            const agentsDir = join(testDir, ".github", "agents");
            await mkdir(agentsDir, { recursive: true });
            const expectedContent = "---\nname: test\ndescription: test\n---\n";
            const filePath = join(agentsDir, "test.md");
            await writeFile(filePath, expectedContent);

            // Act
            const content = await gateway.readAgentFileContent(filePath);

            // Assert
            expect(content).toBe(expectedContent);
        });

        describe("given a symbolic link file", () => {
            it.skipIf(process.platform === "win32")(
                "should reject with an error identifying the symlink",
                async () => {
                    // Arrange
                    const agentsDir = join(testDir, ".github", "agents");
                    await mkdir(agentsDir, { recursive: true });
                    const realFile = join(agentsDir, "real-agent.md");
                    const linkFile = join(agentsDir, "link-agent.md");
                    await writeFile(
                        realFile,
                        "---\nname: test\ndescription: test\n---\n",
                    );
                    await symlink(realFile, linkFile);

                    // Act & Assert
                    await expect(
                        gateway.readAgentFileContent(linkFile),
                    ).rejects.toThrow("Symlinks are not allowed");
                },
            );
        });

        describe("given a file exceeding the size limit", () => {
            it("should reject with a size limit error", async () => {
                // Arrange — write a file just over 1 MB
                const agentsDir = join(testDir, ".github", "agents");
                await mkdir(agentsDir, { recursive: true });
                const filePath = join(agentsDir, "huge-agent.md");
                const oversizeContent = "x".repeat(1_048_576 + 1);
                await writeFile(filePath, oversizeContent);

                // Act & Assert
                await expect(
                    gateway.readAgentFileContent(filePath),
                ).rejects.toThrow("exceeds size limit");
            });
        });
    });
});
