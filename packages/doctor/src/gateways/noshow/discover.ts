import { realpath } from "node:fs/promises";
import { basename, resolve } from "node:path";
import type {
    GitIgnoredPaths,
    GitIgnoredPathsLoader,
} from "@lousy-agents/core/gateways/git-ignored-paths.js";
import {
    DEFAULT_ENGINE_LIMITS,
    type EngineLimits,
    runNoshowScan,
    type ScanOutcome,
} from "./engine.js";
import { composeFileList, readableFiles } from "./file-list.js";
import { decideNotice, type NoticeDecision } from "./notices.js";
import type { Notice, Report } from "./report.js";
import { buildScanRequest, type NoshowRun } from "./request.js";

export type NoshowDiscovery =
    | {
          readonly status: "ok";
          /** Repository-relative paths, in the order of doctor's walk */
          readonly files: readonly string[];
          readonly ignored: GitIgnoredPaths;
          /** The files doctor would read at any depth */
          readonly everyFile: readonly string[];
          readonly codes: readonly string[];
          /** The rules the second run found broken */
          readonly brokenRules: ReadonlySet<string>;
          /** The files an import of the second run leads from or to */
          readonly importFiles: readonly string[];
          /** Every finding of the second run */
          readonly findings: Report["findings"];
          /** Every notice of the second run, which read the whole tree */
          readonly deepNotices: readonly Notice[];
          /** Files an import names that claudeMdExcludes keeps from loading */
          readonly excludedImports: readonly string[];
          readonly notices: readonly Exclude<
              NoticeDecision,
              { action: "ignore" }
          >[];
      }
    | Extract<ScanOutcome, { status: "failed" }>;

/** The limits of the first run, which say how far doctor's own walk reaches. */
const WALK_LIMITS = ["max_depth", "max_entries"];

function hitsLimit(notice: Notice, limit: string): boolean {
    return notice.code === "limit-reached" && notice.detail?.limit === limit;
}

/** One advisory for each limit, at the first path it cut. */
function walkLimitAdvisories(
    notices: readonly Notice[],
    limits: readonly string[],
) {
    return limits.flatMap((limit) => {
        const first = notices.find((notice) => hitsLimit(notice, limit));
        return first === undefined
            ? []
            : [
                  {
                      action: "advisory" as const,
                      advisory: "discovery-limit-reached" as const,
                      path: first.path,
                      limit,
                      presenceFallback: false,
                  },
              ];
    });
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

    // A first run cut at its entry limit has lost paths behind links, which
    // the second run, whose limit is far higher, still holds.
    const cut = listed.report.notices.some((notice) =>
        hitsLimit(notice, "max_entries"),
    );
    const beyondWalkLimits = listed.report.notices.filter(
        (notice) => !WALK_LIMITS.some((limit) => hitsLimit(notice, limit)),
    );

    return {
        status: "ok",
        ignored,
        everyFile: readableFiles(checked.report.facts.files, {
            ignored,
            rootDirectoryName: basename(absRoot),
        }),
        files: composeFileList({
            listed: (cut ? checked : listed).report.facts.files,
            deep: checked.report.facts.files,
            ignored,
            rootDirectoryName: basename(absRoot),
        }),
        codes: checked.report.notices.map((notice) => notice.code),
        brokenRules: new Set(
            checked.report.findings.map((finding) => finding.rule_id),
        ),
        importFiles: (checked.report.facts.edges ?? []).flatMap((edge) =>
            // `to` is read only where the import is followed.
            [edge.from, edge.status === "ok" ? edge.to : undefined].filter(
                (path) => path !== undefined,
            ),
        ),
        findings: checked.report.findings,
        deepNotices: checked.report.notices,
        excludedImports: (checked.report.facts.edges ?? [])
            .filter((edge) => edge.status === "excluded")
            .map((edge) => edge.to || edge.target.text),
        notices: [
            ...walkLimitAdvisories(
                listed.report.notices,
                cut ? ["max_depth"] : WALK_LIMITS,
            ),
            ...beyondWalkLimits
                .map(decideNotice)
                .filter((decision) => decision.action === "exit"),
            ...checked.report.notices
                .map(decideNotice)
                .filter((decision) => decision.action !== "ignore"),
        ],
    };
}
