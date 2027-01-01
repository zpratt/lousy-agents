import { createGitIgnoredPathsLoader } from "@lousy-agents/core/gateways/git-ignored-paths.js";
import type { ConsolaInstance } from "consola";
import type { DoctorRunPorts } from "../use-cases/run-doctor.js";
import { readIntentArtifact } from "./intent-artifact.js";
import { walkWithNoshow } from "./noshow/walk.js";
import { scanRepositoryWithReport } from "./scanner.js";

export interface DoctorGatewayOptions {
    /**
     * Leave out files and directories Git ignores. Default true. Ignore rules
     * come from the scanned directory itself, so turn this off to inventory a
     * tree you do not trust.
     */
    readonly respectGitIgnore?: boolean;
    /** Absolute path of a noshow-scan program that finds the files to read */
    readonly noshowEngine?: string | undefined;
}

export function createDoctorGateways(
    logger: ConsolaInstance,
    options: DoctorGatewayOptions = {},
): Omit<DoctorRunPorts, "elicitIntent"> {
    const binaryPath = options.noshowEngine;
    return {
        scanRepository: (repoPath) =>
            scanRepositoryWithReport(repoPath, {
                loadGitIgnoredPaths: createGitIgnoredPathsLoader({
                    respectGitIgnore: options.respectGitIgnore,
                    warn: (message) => logger.warn(message),
                }),
                ...(binaryPath === undefined
                    ? {}
                    : {
                          walk: (root, loadGitIgnoredPaths) =>
                              walkWithNoshow(root, {
                                  binaryPath,
                                  loadGitIgnoredPaths,
                              }),
                      }),
            }),
        async readIntent(repoPath) {
            const result = await readIntentArtifact(repoPath);
            return {
                intent: result.found ? result.artifact : null,
                report: result.report,
            };
        },
    };
}
