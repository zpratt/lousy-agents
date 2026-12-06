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
import {
    createDoctorGateways,
    type DoctorGatewayDependencies,
} from "./doctor-gateways.js";
import { writeIntentArtifact } from "./intent-artifact.js";
import { WisdomUnavailableError } from "./wisdom-client.js";

const chance = new Chance();

const WISDOM_UNAVAILABLE_DEBUG_MESSAGE =
    "Wisdom graph unavailable — snapshotRef will be omitted";

function rejectingWisdomClient(error: Error): DoctorGatewayDependencies {
    return {
        createWisdomClient: () => ({
            getGraph: () => Promise.reject(error),
        }),
    };
}

function buildGateways(dependencies?: DoctorGatewayDependencies) {
    const debugged: string[] = [];
    const warned: string[] = [];
    const logger = createConsola({
        level: 4,
        reporters: [
            {
                log: (entry) => {
                    if (entry.type === "debug") {
                        debugged.push(entry.args.join(" "));
                    }
                    if (entry.type === "warn") {
                        warned.push(entry.args.join(" "));
                    }
                },
            },
        ],
    });
    return {
        gateways: createDoctorGateways(logger, dependencies),
        debugged,
        warned,
    };
}

async function writeWisdomGraph(
    repoPath: string,
    graph: unknown,
): Promise<void> {
    const graphDirectory = join(repoPath, "wisdom", "graphify-out");
    await mkdir(graphDirectory, { recursive: true });
    await writeFile(join(graphDirectory, "graph.json"), JSON.stringify(graph));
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
    });

    describe("loadSnapshotRef", () => {
        describe("when the repository has a wisdom graph", () => {
            it("should return the snapshot reference of the graph", async () => {
                const snapshotRef = chance.hash();
                await writeWisdomGraph(repoPath, { nodes: [], snapshotRef });
                const { gateways, debugged } = buildGateways();

                const result = await gateways.loadSnapshotRef(repoPath);

                expect(result).toBe(snapshotRef);
                expect(debugged).toEqual([]);
            });
        });

        describe("when the repository has a wisdom graph without a snapshot reference", () => {
            it("should return undefined", async () => {
                await writeWisdomGraph(repoPath, { nodes: [] });
                const { gateways } = buildGateways();

                const result = await gateways.loadSnapshotRef(repoPath);

                expect(result).toBeUndefined();
            });
        });

        describe("when the repository has no wisdom graph", () => {
            it("should return undefined and log why at debug level", async () => {
                const { gateways, debugged } = buildGateways();

                const result = await gateways.loadSnapshotRef(repoPath);

                expect(result).toBeUndefined();
                expect(debugged).toEqual([WISDOM_UNAVAILABLE_DEBUG_MESSAGE]);
            });
        });

        describe("when the wisdom graph exists only under a different directory name", () => {
            it("should not read it", async () => {
                const snapshotRef = chance.hash();
                const graphDirectory = join(
                    repoPath,
                    "wisdom-x",
                    "graphify-out",
                );
                await mkdir(graphDirectory, { recursive: true });
                await writeFile(
                    join(graphDirectory, "graph.json"),
                    JSON.stringify({ nodes: [], snapshotRef }),
                );
                const { gateways } = buildGateways();

                const result = await gateways.loadSnapshotRef(repoPath);

                expect(result).toBeUndefined();
            });
        });

        describe("when something other than an unavailable graph goes wrong", () => {
            it("should rethrow that same error instead of treating it as a missing graph", async () => {
                const failure = new Error(chance.sentence());
                const { gateways, debugged } = buildGateways(
                    rejectingWisdomClient(failure),
                );

                await expect(gateways.loadSnapshotRef(repoPath)).rejects.toBe(
                    failure,
                );
                expect(debugged).toEqual([]);
            });
        });

        describe("when the wisdom client reports the graph unavailable", () => {
            it("should return undefined and log why exactly once at debug level", async () => {
                const { gateways, debugged } = buildGateways(
                    rejectingWisdomClient(
                        new WisdomUnavailableError(chance.sentence()),
                    ),
                );

                const result = await gateways.loadSnapshotRef(repoPath);

                expect(result).toBeUndefined();
                expect(debugged).toEqual([WISDOM_UNAVAILABLE_DEBUG_MESSAGE]);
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
