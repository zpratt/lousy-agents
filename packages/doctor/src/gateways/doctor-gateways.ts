import { resolve } from "node:path";
import { createGitIgnoredPathsLoader } from "@lousy-agents/core/gateways/git-ignored-paths.js";
import type { ConsolaInstance } from "consola";
import type { DoctorRunPorts } from "../use-cases/run-doctor.js";
import { readIntentArtifact } from "./intent-artifact.js";
import { scanRepositoryWithReport } from "./scanner.js";
import {
    createWisdomClient,
    type WisdomClient,
    WisdomUnavailableError,
} from "./wisdom-client.js";

/** The only part of a wisdom client the doctor gateways use. */
export type WisdomGraphReader = Pick<WisdomClient, "getGraph">;

export interface DoctorGatewayDependencies {
    createWisdomClient(wisdomDir: string): WisdomGraphReader;
}

const DEFAULT_DEPENDENCIES: DoctorGatewayDependencies = { createWisdomClient };

export interface DoctorGatewayOptions {
    /**
     * Leave out files and directories Git ignores. Default true. Ignore rules
     * come from the scanned directory itself, so turn this off to inventory a
     * tree you do not trust.
     */
    readonly respectGitIgnore?: boolean;
}

export function createDoctorGateways(
    logger: ConsolaInstance,
    dependencies: DoctorGatewayDependencies = DEFAULT_DEPENDENCIES,
    options: DoctorGatewayOptions = {},
): Omit<DoctorRunPorts, "elicitIntent"> {
    return {
        scanRepository: (repoPath) =>
            scanRepositoryWithReport(repoPath, {
                loadGitIgnoredPaths: createGitIgnoredPathsLoader({
                    respectGitIgnore: options.respectGitIgnore,
                    warn: (message) => logger.warn(message),
                }),
            }),
        async readIntent(repoPath) {
            const result = await readIntentArtifact(repoPath);
            return {
                intent: result.found ? result.artifact : null,
                report: result.report,
            };
        },
        async loadSnapshotRef(repoPath) {
            try {
                const graph = await dependencies
                    .createWisdomClient(resolve(repoPath, "wisdom"))
                    .getGraph();
                return graph.snapshotRef;
            } catch (error: unknown) {
                if (!(error instanceof WisdomUnavailableError)) throw error;
                logger.debug(
                    "Wisdom graph unavailable — snapshotRef will be omitted",
                );
                return undefined;
            }
        },
    };
}
