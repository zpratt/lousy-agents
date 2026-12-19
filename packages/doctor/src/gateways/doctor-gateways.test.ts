import {
    chmod,
    mkdir,
    mkdtemp,
    realpath,
    rm,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import Chance from "chance";
import { createConsola } from "consola";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeclaredIntentArtifact } from "../entities/declared-intent.js";
import { createDoctorGateways } from "./doctor-gateways.js";
import { writeIntentArtifact } from "./intent-artifact.js";

const chance = new Chance();

function buildGateways() {
    const warned: string[] = [];
    const logger = createConsola({
        level: 4,
        reporters: [
            {
                log: (entry) => {
                    if (entry.type === "warn") {
                        warned.push(entry.args.join(" "));
                    }
                },
            },
        ],
    });
    return {
        gateways: createDoctorGateways(logger),
        warned,
    };
}

describe("createDoctorGateways", () => {
    let repoPath: string;

    beforeEach(async () => {
        repoPath = await realpath(
            await mkdtemp(join(tmpdir(), "doctor-gateways-")),
        );
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await rm(repoPath, { recursive: true, force: true });
    });

    describe("scanRepository", () => {
        describe("when Git cannot be read for a reason other than a missing repository", () => {
            const gitRefusal =
                "fatal: detected dubious ownership in repository";

            beforeEach(async () => {
                const binDirectory = join(repoPath, ".bin");
                await mkdir(join(repoPath, ".git"));
                await writeFile(join(repoPath, ".git", "HEAD"), "ref: x\n");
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
            });

            it("should warn once on the logger that git-ignored paths were scanned like any other", async () => {
                const { gateways, warned } = buildGateways();

                await gateways.scanRepository(repoPath);

                expect(warned).toHaveLength(1);
                expect(warned[0]).toContain(gitRefusal);
            });
        });

        describe("when the scan covers the whole repository", () => {
            it("should return the inventory records and no directory limit", async () => {
                await writeFile(join(repoPath, "CLAUDE.md"), "# Claude\n");
                const { gateways } = buildGateways();

                const scan = await gateways.scanRepository(repoPath);

                expect(scan.records.map((record) => record.path)).toEqual([
                    "CLAUDE.md",
                ]);
                expect(scan).not.toHaveProperty("directoryLimit");
            });
        });
    });

    describe("readIntent", () => {
        describe("when the repository declares intent", () => {
            it("should return the artifact with a loaded report", async () => {
                const artifact: DeclaredIntentArtifact = {
                    targetHarnesses: ["claude", "copilot"],
                    desiredCapabilities: [chance.word()],
                    confirmedAnswers: {},
                    intentSource: "pre-committed",
                };
                const artifactPath = await writeIntentArtifact(
                    repoPath,
                    artifact,
                );
                const { gateways } = buildGateways();

                const result = await gateways.readIntent(repoPath);

                expect(result).toEqual({
                    intent: artifact,
                    report: { status: "loaded", checkedPath: artifactPath },
                });
            });
        });

        describe("when the repository declares no intent", () => {
            it("should return no artifact with an absent report", async () => {
                const { gateways } = buildGateways();

                const result = await gateways.readIntent(repoPath);

                expect(result.intent).toBeNull();
                expect(result.report.status).toBe("absent");
            });
        });
    });
});
