/** Doctor's walk of a repository, with noshow finding the files. */

import { realpath } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { escapeControlCharacters } from "@lousy-agents/core/entities/terminal-escape.js";
import {
    type GitIgnoredPathsLoader,
    isGitIgnoredPath,
} from "@lousy-agents/core/gateways/git-ignored-paths.js";
import { inspectPathWithinRoot } from "@lousy-agents/core/gateways/real-path-within-root.js";
import {
    DEFAULT_MAX_WALK_DEPTH,
    DEFAULT_MAX_WALK_DIRECTORIES,
    DEFAULT_MAX_WALK_ENTRIES,
    type WalkedFile,
} from "@lousy-agents/core/gateways/repository-walk.js";
import { limitConcurrency } from "../../lib/limit-concurrency.js";
import type { DoctorWalk } from "../scanner.js";
import { discoverWithNoshow } from "./discover.js";
import { composeSkippedLinks, type SkippedLink } from "./file-list.js";
import { importVerdicts, outsideImports } from "./imports.js";
import { PRESENCE_RULE_IDS, presenceVerdicts } from "./presence.js";

const CONCURRENT_LOOKUPS = 64;

/** The scan could not be finished, so there is nothing to report. */
export class NoshowScanError extends Error {
    constructor(cause: string, nextStep: string) {
        super(
            `doctor could not finish: ${escapeControlCharacters(cause)}. Next: ${escapeControlCharacters(nextStep)}.`,
        );
        this.name = "NoshowScanError";
    }
}

/**
 * The link as doctor's walk sees it. A link noshow did not follow may still
 * end inside the repository, which `comesBackTo` holds. Only the type of what
 * it leads to is read.
 */
async function inspectLink(rootReal: string, path: string) {
    const target = await inspectPathWithinRoot(rootReal, join(rootReal, path));
    if (target.status === "ok") {
        return { path, comesBackTo: relative(rootReal, target.real) || "." };
    }
    if (target.status !== "outside-root") {
        return { path, kind: "unknown" as const };
    }
    return target.kind === "other" ? { path } : { path, kind: target.kind };
}

function refuseLinksThatComeBack(
    links: readonly { path: string; comesBackTo?: string }[],
): void {
    const named = links.flatMap(({ path, comesBackTo }) =>
        comesBackTo === undefined ? [] : [`${path} -> ${comesBackTo}`],
    );
    if (named.length > 0) {
        throw new NoshowScanError(
            `${named.length} symbolic link(s) reach the repository only by way of a path outside it: ${named.join(", ")}`,
            "replace each with a relative link that stays inside the repository",
        );
    }
}

export async function walkWithNoshow(
    repoRoot: string,
    options: {
        readonly binaryPath: string;
        readonly loadGitIgnoredPaths: GitIgnoredPathsLoader;
    },
): Promise<DoctorWalk> {
    const absRoot = resolve(repoRoot);
    const discovery = await discoverWithNoshow(absRoot, options);
    if (discovery.status === "failed") {
        throw new NoshowScanError(discovery.cause, discovery.nextStep);
    }
    const linkPaths: string[] = [];
    let depthLimitReached = false;
    for (const notice of discovery.notices) {
        if (notice.action === "exit") {
            if (
                notice.affects === "files" ||
                PRESENCE_RULE_IDS.has(notice.rule ?? "")
            ) {
                throw new NoshowScanError(
                    `${notice.cause} at ${notice.path}`,
                    notice.nextStep,
                );
            }
        } else if (notice.advisory === "discovery-symlink-skipped") {
            linkPaths.push(notice.path);
        } else if (notice.advisory === "discovery-limit-reached") {
            depthLimitReached = true;
        }
    }

    const rootReal = await realpath(absRoot);
    const limited = limitConcurrency(CONCURRENT_LOOKUPS);
    const links = await Promise.all(
        [...new Set(linkPaths)]
            .filter((path) => !isGitIgnoredPath(discovery.ignored, path))
            .map((path) => limited(() => inspectLink(rootReal, path))),
    );
    refuseLinksThatComeBack(links);

    // A file the engine names is read only if it is inside the root.
    const files = await Promise.all(
        discovery.files.map((path) =>
            limited(async (): Promise<WalkedFile[]> => {
                const found = await inspectPathWithinRoot(
                    rootReal,
                    join(absRoot, path),
                );
                return found.status === "ok" && found.kind === "file"
                    ? [
                          {
                              relativePath: path,
                              real: found.real,
                              identity: found.identity,
                          },
                      ]
                    : [];
            }),
        ),
    );

    return {
        files: files.flat(),
        limits: {
            maxDirectories: DEFAULT_MAX_WALK_DIRECTORIES,
            maxDepth: DEFAULT_MAX_WALK_DEPTH,
            maxEntries: DEFAULT_MAX_WALK_ENTRIES,
        },
        depthLimitReached,
        presence: presenceVerdicts({
            files: discovery.files,
            everyFile: discovery.everyFile,
            brokenRules: discovery.brokenRules,
            notices: discovery.deepNotices,
        }),
        directoryLimitReached: false,
        imports: {
            loaded: new Set(discovery.importFiles),
            judged: [
                ...(await importVerdicts(discovery.findings, {
                    absRoot,
                    rootReal,
                    ignored: discovery.ignored,
                })),
                ...(await outsideImports(discovery.deepNotices, {
                    rootReal,
                    ignored: discovery.ignored,
                })),
            ],
        },
        excludedFiles: [
            ...new Set([
                ...discovery.deepNotices
                    .filter((notice) => notice.code === "excluded-agent-file")
                    .map((notice) => notice.path),
                ...discovery.excludedImports,
            ]),
        ],
        entryLimitReached: false,
        skippedOutsideRoot: composeSkippedLinks(
            links.filter((link): link is SkippedLink => "kind" in link),
            basename(absRoot),
        ),
    };
}
