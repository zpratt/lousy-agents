import { realpath } from "node:fs/promises";
import { basename, resolve } from "node:path";
import type { GitIgnoredPathsLoader } from "@lousy-agents/core/gateways/git-ignored-paths.js";
import {
    DEFAULT_ENGINE_LIMITS,
    type EngineLimits,
    runNoshowScan,
    type ScanOutcome,
} from "./engine.js";
import { composeFileList } from "./file-list.js";
import { decideNotice, type NoticeDecision } from "./notices.js";
import type { Notice } from "./report.js";
import { buildScanRequest, type NoshowRun } from "./request.js";

export type NoshowDiscovery =
    | {
          readonly status: "ok";
          /** Repository-relative paths, in the order of doctor's walk */
          readonly files: readonly string[];
          readonly codes: readonly string[];
          readonly notices: readonly Exclude<
              NoticeDecision,
              { action: "ignore" }
          >[];
      }
    | Extract<ScanOutcome, { status: "failed" }>;

/** The first run only says how far doctor's own walk reaches. */
const WALK_LIMITS: ReadonlySet<string> = new Set(["max_depth", "max_entries"]);

function walkLimitAdvisories(notices: readonly Notice[]): Notice[] {
    return notices.filter(
        (notice) =>
            notice.code === "limit-reached" &&
            WALK_LIMITS.has(notice.detail?.limit ?? ""),
    );
}

export async function discoverWithNoshow(
    repoRoot: string,
    options: {
        readonly binaryPath: string;
        readonly loadGitIgnoredPaths: GitIgnoredPathsLoader;
        readonly engineLimits?: Partial<EngineLimits>;
    },
): Promise<NoshowDiscovery> {
    const absRoot = resolve(repoRoot);
    const rootReal = await realpath(absRoot);
    // The scan root's own list only: doctor reads what a submodule ignores.
    const ignored = await options.loadGitIgnoredPaths(rootReal);
    const limits = { ...DEFAULT_ENGINE_LIMITS, ...options.engineLimits };
    const scan = (run: NoshowRun) =>
        runNoshowScan(
            options.binaryPath,
            buildScanRequest({
                root: rootReal,
                ignored,
                run,
                deadline: new Date(Date.now() + limits.timeoutMs),
            }),
            limits,
        );

    const listed = await scan("file-list");
    if (listed.status === "failed") {
        return listed;
    }
    const checked = await scan("checks");
    if (checked.status === "failed") {
        return checked;
    }

    const cuts = walkLimitAdvisories(listed.report.notices);
    return {
        status: "ok",
        files: composeFileList({
            listed: listed.report.facts.files,
            deep: checked.report.facts.files,
            ignored,
            rootDirectoryName: basename(absRoot),
        }),
        codes: checked.report.notices.map((notice) => notice.code),
        notices: [
            ...cuts.map((notice) => ({
                action: "advisory" as const,
                advisory: "discovery-limit-reached" as const,
                limit: notice.detail?.limit,
                presenceFallback: false,
            })),
            ...checked.report.notices
                .map(decideNotice)
                .filter((decision) => decision.action !== "ignore"),
        ],
    };
}
