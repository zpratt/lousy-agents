import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    executableConfig,
    exists,
    plantCachedTranspile,
    REFUSAL,
    startTemplateServer,
    type TemplateServer,
    writeFileIn,
} from "../../core/src/lib/__tests__/hostile-config-fixtures.js";
import {
    createClaudeCodeWebSetupHandler,
    createCopilotSetupWorkflowHandler,
    resolveActionVersionsHandler,
} from "./server.js";

const HANDLERS = [
    ["create_claude_code_web_setup", createClaudeCodeWebSetupHandler],
    ["create_copilot_setup_workflow", createCopilotSetupWorkflowHandler],
    ["resolve_action_versions", resolveActionVersionsHandler],
] as const;

describe("MCP tools that load a project's config", () => {
    let workDirectory: string;
    let repository: string;
    let marker: string;

    beforeEach(async () => {
        workDirectory = await mkdtemp(join(tmpdir(), "mcp-config-"));
        repository = join(workDirectory, "repository");
        marker = join(workDirectory, "config-code-ran");
        await writeFileIn(repository, "README.md", "");
        vi.stubEnv("XDG_CACHE_HOME", join(workDirectory, "cache"));
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await rm(workDirectory, { recursive: true, force: true });
    });

    describe.each(HANDLERS)("%s", (_name, handler) => {
        describe("given a config that extends a remote source", () => {
            let server: TemplateServer;

            beforeEach(async () => {
                server = await startTemplateServer(workDirectory);
            });

            afterEach(async () => {
                await server.close();
            });

            it("SEC-2 should make no request and run no install script", async () => {
                await writeFileIn(
                    repository,
                    "lousy-agents.config.json",
                    JSON.stringify({
                        extends: [[server.url, { install: true }]],
                    }),
                );

                await handler({ targetDir: repository });

                expect(server.requests).toEqual([]);
                expect(await exists(server.installMarker)).toBe(false);
            });
        });

        it("SEC-6 should report the refusal of a script config without running it", async () => {
            await writeFileIn(
                repository,
                "lousy-agents.config.mjs",
                executableConfig("lousy-agents.config.mjs", marker),
            );

            const result = await handler({ targetDir: repository });

            expect(result.isError).toBe(true);
            expect(JSON.stringify(result.content)).toMatch(REFUSAL);
            expect(await exists(marker)).toBe(false);
        });

        it("SEC-5 should never run a planted jiti cache entry", async () => {
            await plantCachedTranspile(repository, marker);

            await handler({ targetDir: repository });

            expect(await exists(marker)).toBe(false);
        });
    });
});
