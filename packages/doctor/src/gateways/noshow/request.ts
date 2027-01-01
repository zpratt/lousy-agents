// biome-ignore-all lint/style/useNamingConvention: noshow's wire names
import type { GitIgnoredPaths } from "@lousy-agents/core/gateways/git-ignored-paths.js";

/**
 * `file-list` walks as deep as doctor's walk does. `checks` reads the whole
 * tree, so its limits are far past what doctor reads.
 */
export type NoshowRun = "file-list" | "checks";

const RUN_LIMITS = {
    "file-list": {
        max_depth: 10,
        max_entries: 200_000,
        max_link_copies: 200_000,
    },
    checks: {
        max_depth: 10_000,
        max_entries: 2_000_000,
        max_link_copies: 200_000,
        max_edges: 1_000_000,
        max_findings_per_rule: 1_000_000,
    },
} as const;

export interface ScanRequest {
    readonly schema_version: "1";
    readonly root: string;
    readonly ignored?: readonly string[];
    readonly disable_ignore?: true;
    readonly limits: (typeof RUN_LIMITS)[NoshowRun];
    readonly deadline: string;
}

/** noshow refuses `./`, which Git prints for a root it ignores whole. */
function ignoredEntries(ignored: GitIgnoredPaths): string[] {
    return [
        ...[...ignored.directories]
            .filter((path) => path !== ".")
            .map((path) => `${path}/`),
        ...ignored.files,
    ];
}

/**
 * With nothing to leave out, ignoring is turned off, which covers a root that
 * doctor asks Git nothing about.
 */
export function buildScanRequest(input: {
    readonly root: string;
    readonly ignored: GitIgnoredPaths;
    readonly run: NoshowRun;
    readonly deadline: Date;
}): ScanRequest {
    const entries = ignoredEntries(input.ignored);
    return {
        schema_version: "1",
        root: input.root,
        ...(entries.length === 0
            ? { disable_ignore: true }
            : { ignored: entries }),
        limits: RUN_LIMITS[input.run],
        deadline: input.deadline.toISOString(),
    };
}
