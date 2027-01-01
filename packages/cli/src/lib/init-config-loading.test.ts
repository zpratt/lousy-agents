import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
} from "../../../core/src/lib/__tests__/hostile-config-fixtures.js";
import { loadInitConfig } from "./config.js";

describe("init config loading", () => {
    let workDirectory: string;
    let repository: string;
    let marker: string;

    beforeEach(async () => {
        workDirectory = await mkdtemp(join(tmpdir(), "init-config-"));
        repository = join(workDirectory, "repository");
        marker = join(workDirectory, "config-code-ran");
        await writeFileIn(repository, "README.md", "");
        vi.stubEnv("XDG_CACHE_HOME", join(workDirectory, "cache"));
        vi.spyOn(process, "cwd").mockReturnValue(repository);
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        await rm(workDirectory, { recursive: true, force: true });
    });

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

            await loadInitConfig();

            expect(server.requests).toEqual([]);
            expect(await exists(server.installMarker)).toBe(false);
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

                await expect(loadInitConfig()).rejects.toThrow(REFUSAL);
                expect(await exists(marker)).toBe(false);
            },
        );

        it("SEC-5 should never run a planted jiti cache entry", async () => {
            await plantCachedTranspile(repository, marker);

            await expect(loadInitConfig()).rejects.toThrow(REFUSAL);
            expect(await exists(marker)).toBe(false);
        });
    });
});
