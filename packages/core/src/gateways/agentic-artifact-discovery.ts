/**
 * Instruction discovery shared by lint and doctor.
 *
 * Each directory-prefix instruction location is walked from that location, so
 * depth 10 is counted from the catalog root. The walk keeps every logical
 * path (`refuse-ancestors`). Lint collapses those paths to one per real file.
 */

import { lstat, realpath } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { AgenticLocationEntry } from "../entities/agentic-location-catalog.js";
import {
    isNestedClaudeRulesPath,
    isNestedInstructionFilename,
} from "../entities/agentic-location-catalog.js";
import { compareCodeUnits } from "../entities/code-unit-order.js";
import {
    type DiscoveryLimitWording,
    describeDiscoveryLimits,
} from "../entities/discovery-limit-message.js";
import type {
    InstructionDiscoveryDiagnosticSink,
    InstructionFileFormat,
} from "../entities/instruction-quality.js";
import { DISCOVERY_LIMIT_REACHED_RULE_ID } from "../entities/lint-rules.js";
import {
    BUILD_OUTPUT_DIRECTORY_NAMES,
    isFixtureDirectory,
} from "../lib/agentic-discovery-skips.js";
import {
    agentDirectoryRoots,
    formatForAdditionalInstructionFile,
    instructionDiscoveryEntries,
    skillDirectoryRoots,
    subagentDirectoryRoots,
} from "../lib/agentic-location-matchers.js";
import { listDirectoryWithinRoot } from "./file-system-utils.js";
import {
    type GitIgnoreOptions,
    isGitIgnoredPath,
    loadNoGitIgnoredPaths,
} from "./git-ignored-paths.js";
import {
    DEFAULT_MAX_WALK_DEPTH,
    DEFAULT_MAX_WALK_DIRECTORIES,
    DEFAULT_MAX_WALK_ENTRIES,
    DEFAULT_SKIPPED_DIRECTORY_NAMES,
    type DirectoryLister,
    type RepositoryWalkOptions,
    type RepositoryWalkResult,
    type WalkedFile,
    walkRepository,
} from "./repository-walk.js";

/** Directories below an agent or subagent catalog root that are still listed. */
export const AGENT_CATALOG_DEPTH = 32;

/** One skill directory below a skill root. `root/<name>/SKILL.md` is depth 1. */
export const SKILL_CATALOG_DEPTH = 1;

/** One catalog walk's files plus the limits and skipped links it actually hit. */
export interface CatalogConstructWalk {
    readonly files: readonly WalkedFile[];
    readonly directoryLimitReached: boolean;
    readonly entryLimitReached: boolean;
    readonly depthLimitReached: boolean;
    readonly skippedOutsideRoot: readonly string[];
    readonly limits: RepositoryWalkResult["limits"];
}

export interface InstructionLocationWalk {
    readonly role: "catalog" | "nested";
    readonly format: InstructionFileFormat | null;
    readonly walked: RepositoryWalkResult;
}

export async function discoverInstructionLocations(
    targetDir: string,
    options: {
        readonly rootDirectoryName: string;
        readonly maxDirectories?: number;
        readonly maxEntries?: number;
        /** When false, the repository-root filename walk is not run. */
        readonly includeNestedWalk?: boolean;
    } & GitIgnoreOptions,
): Promise<InstructionLocationWalk[]> {
    const walks: InstructionLocationWalk[] = [];
    for (const entry of instructionDiscoveryEntries()) {
        if (
            entry.instructionFormat == null ||
            entry.matchKind !== "directory-prefix"
        ) {
            continue;
        }
        walks.push({
            role: "catalog",
            format: entry.instructionFormat,
            walked: await walkRepository(
                targetDir,
                instructionWalkOptions(entry, options),
            ),
        });
    }
    if (options.includeNestedWalk !== false) {
        walks.push({
            role: "nested",
            format: null,
            walked: await walkRepository(targetDir, {
                ...instructionWalkOptions(
                    {
                        path: "",
                        matchKind: "directory-prefix",
                        includeSubdirectories: true,
                        fileSuffix: undefined,
                    },
                    options,
                ),
                startRelativePath: "",
                includeFile: (name, relativePath) =>
                    isNestedInstructionFilename(name) ||
                    isNestedClaudeRulesPath(relativePath),
                includeSubdirectories: true,
            }),
        });
    }
    return walks;
}

/**
 * One logical path per real file. Paths are the same file when their
 * symlink-free real paths match, so symbolic-link aliases collapse while two
 * hard links to one inode stay separate files. The path kept is the full
 * relative path that sorts first by UTF-16 code unit. That is not the directory a
 * name-ordered walk meets first: `b-extra/file` sorts before `b/file`
 * because `-` comes before `/`.
 *
 * When `preferred` is given, a path it accepts wins over one it rejects, and
 * code-unit order only breaks a tie between equals. The result is in
 * code-unit order of the kept paths either way.
 */
export function collapseToFirstRealFile(
    files: readonly WalkedFile[],
    preferred: (file: WalkedFile) => boolean = () => false,
): WalkedFile[] {
    const sorted = [...files].sort(
        (left, right) =>
            Number(preferred(right)) - Number(preferred(left)) ||
            compareCodeUnits(left.relativePath, right.relativePath),
    );
    const seen = new Set<string>();
    const kept: WalkedFile[] = [];
    for (const file of sorted) {
        if (seen.has(file.real)) {
            continue;
        }
        seen.add(file.real);
        kept.push(file);
    }
    return kept.sort((left, right) =>
        compareCodeUnits(left.relativePath, right.relativePath),
    );
}

/**
 * Markdown files under the agent catalog roots, to {@link AGENT_CATALOG_DEPTH}
 * from each root. Symlinks are followed when they stay inside the repository;
 * lint drops those paths afterwards.
 */
export async function discoverAgentFiles(
    targetDir: string,
    options: CatalogWalkLimits,
): Promise<CatalogConstructWalk> {
    return discoverMarkdownUnderRoots(
        targetDir,
        agentDirectoryRoots(),
        AGENT_CATALOG_DEPTH,
        options,
    );
}

/** Markdown files under the subagent catalog roots, to the agent depth. */
export async function discoverSubagentFiles(
    targetDir: string,
    options: CatalogWalkLimits,
): Promise<CatalogConstructWalk> {
    return discoverMarkdownUnderRoots(
        targetDir,
        subagentDirectoryRoots(),
        AGENT_CATALOG_DEPTH,
        options,
    );
}

/**
 * `SKILL.md` files one directory below a skill root. A `SKILL.md` in the root
 * itself, or nested further, is not a skill file. The walk stops at that
 * depth by definition, so meeting a skill's own subdirectory, such as
 * `references/` or `scripts/`, is not a depth limit: nothing below it could
 * be a skill file.
 */
export async function discoverSkillFiles(
    targetDir: string,
    options: CatalogWalkLimits,
): Promise<CatalogConstructWalk> {
    const walked = await discoverMarkdownUnderRoots(
        targetDir,
        skillDirectoryRoots(),
        SKILL_CATALOG_DEPTH,
        options,
        (name) => name === "SKILL.md",
    );
    return {
        ...walked,
        depthLimitReached: false,
        files: walked.files.filter((file) =>
            skillDirectoryRoots().some((root) =>
                isSkillFileUnderRoot(root, file.relativePath),
            ),
        ),
    };
}

/**
 * Reports a directory, entry, or depth cap from a construct walk. The depth
 * number is that walk's own cap, not the repository root's depth of 10.
 */
export function reportConstructLimits(
    walk: CatalogConstructWalk,
    onDiagnostic: InstructionDiscoveryDiagnosticSink | undefined,
    wording: DiscoveryLimitWording,
): void {
    if (onDiagnostic === undefined) {
        return;
    }
    const sentences = describeDiscoveryLimits(
        {
            ...(walk.directoryLimitReached
                ? { maxDirectories: walk.limits.maxDirectories }
                : {}),
            ...(walk.depthLimitReached
                ? { maxDepth: walk.limits.maxDepth }
                : {}),
            ...(walk.entryLimitReached
                ? { maxEntries: walk.limits.maxEntries }
                : {}),
        },
        wording,
    );
    if (sentences.length > 0) {
        onDiagnostic({
            ruleId: DISCOVERY_LIMIT_REACHED_RULE_ID,
            message: sentences.join(" "),
        });
    }
}

function isSkillFileUnderRoot(root: string, relativePath: string): boolean {
    const rootSegments = root.split("/").filter((segment) => segment !== "");
    const segments = relativePath
        .split("/")
        .filter((segment) => segment !== "");
    return (
        segments.length === rootSegments.length + 2 &&
        segments.at(-1) === "SKILL.md" &&
        rootSegments.every((segment, index) => segments[index] === segment)
    );
}

/**
 * Drops the Claude memory and rules files that instruction lint already
 * analyzes as `claude-md`, such as `.github/agents/team/CLAUDE.md` or
 * `.claude/agents/CLAUDE.md`. Claude Code loads them as memory, Copilot does
 * not document loading agent profiles from subdirectories, and Claude Code
 * skips a file under `.claude/agents` with no `name` as documentation kept
 * beside the agents, so linting one as an agent or subagent reports errors
 * for a file that is not one. A top-level `.github/agents/CLAUDE.md` is not
 * dropped: the agent catalog entry owns it.
 */
export function omitClaudeInstructionFiles(
    files: readonly WalkedFile[],
): WalkedFile[] {
    return files.filter(
        (file) =>
            formatForAdditionalInstructionFile(file.relativePath) !==
            "claude-md",
    );
}

/**
 * Drops a path that is a symbolic link or sits under one. Skills, agents,
 * subagents, and hooks keep this filter; the shared walk itself follows
 * in-repo links so doctor can inventory them.
 */
export async function omitSymlinkedPaths(
    targetDir: string,
    files: readonly WalkedFile[],
): Promise<WalkedFile[]> {
    const kept: WalkedFile[] = [];
    for (const file of files) {
        if (!(await containsSymbolicLink(targetDir, file.relativePath))) {
            kept.push(file);
        }
    }
    return kept;
}

/**
 * Catalog paths that exist as regular files and are not symbolic links.
 * Hooks and MCP configs use this, then apply their own content checks.
 */
export async function discoverExactRegularFiles(
    targetDir: string,
    relativePaths: readonly string[],
    options: GitIgnoreOptions = {},
): Promise<string[]> {
    const rootReal = await realpath(resolve(targetDir)).catch(() => null);
    if (rootReal === null) {
        return [];
    }
    const present: string[] = [];
    for (const relativePath of relativePaths) {
        if (relativePath.split("/").some((segment) => segment === "..")) {
            continue;
        }
        if (await isRegularFileInsideRoot(targetDir, rootReal, relativePath)) {
            present.push(relativePath);
        }
    }
    if (present.length === 0) {
        return [];
    }
    const ignored = await (
        options.loadGitIgnoredPaths ?? loadNoGitIgnoredPaths
    )(rootReal);
    return present.filter((path) => !isGitIgnoredPath(ignored, path));
}

async function isRegularFileInsideRoot(
    targetDir: string,
    rootReal: string,
    relativePath: string,
): Promise<boolean> {
    if (await containsSymbolicLink(targetDir, relativePath)) {
        return false;
    }
    try {
        const real = await realpath(
            join(targetDir, ...relativePath.split("/")),
        );
        const fromRoot = relative(rootReal, real);
        if (
            fromRoot.startsWith("..") ||
            fromRoot.startsWith("/") ||
            fromRoot === ""
        ) {
            return false;
        }
        const stat = await lstat(real);
        return stat.isFile();
    } catch {
        return false;
    }
}

/**
 * Why a construct catalog is walked.
 *
 * - `inventory` (default, doctor): follow in-repo links, so each location a
 *   harness can load is listed, and pass over a directory that cannot be read.
 * - `lint`: never list or enter a symbolic link, leave out names holding two
 *   dots, and surface a directory that cannot be read, since lint would
 *   otherwise report a clean result for files it never saw.
 */
export type CatalogWalkPurpose = "inventory" | "lint";

interface CatalogWalkLimits extends GitIgnoreOptions {
    readonly rootDirectoryName: string;
    readonly maxDirectories?: number;
    readonly maxEntries?: number;
    readonly purpose?: CatalogWalkPurpose;
    /** Replaces the directory lister, so a failing directory can be simulated */
    readonly listDirectory?: DirectoryLister;
}

function isMissingDirectoryError(error: unknown): boolean {
    return (
        error instanceof Error &&
        "code" in error &&
        (error.code === "ENOENT" || error.code === "ENOTDIR")
    );
}

/** Lists a directory, treating only one that is gone as empty. */
function emptyWhenMissing(list: DirectoryLister): DirectoryLister {
    return async (rootReal, path) => {
        try {
            return await list(rootReal, path);
        } catch (error: unknown) {
            if (isMissingDirectoryError(error)) {
                return [];
            }
            throw error;
        }
    };
}

function hasDoubleDot(name: string): boolean {
    return name.includes("..");
}

function lintWalkOptions(
    includeFile: (name: string) => boolean,
    skipDirectory: (relativePath: string) => boolean,
    list: DirectoryLister,
): Pick<
    RepositoryWalkOptions,
    "includeFile" | "skipDirectory" | "symbolicLinks" | "listDirectory"
> {
    return {
        includeFile: (name) => !hasDoubleDot(name) && includeFile(name),
        skipDirectory: (relativePath) =>
            hasDoubleDot(relativePath.split("/").at(-1) ?? "") ||
            skipDirectory(relativePath),
        symbolicLinks: "skip",
        listDirectory: emptyWhenMissing(list),
    };
}

async function discoverMarkdownUnderRoots(
    targetDir: string,
    roots: readonly string[],
    maxDepth: number,
    options: CatalogWalkLimits,
    includeFile: (name: string) => boolean = (name) => name.endsWith(".md"),
): Promise<CatalogConstructWalk> {
    const files: WalkedFile[] = [];
    const skippedOutsideRoot: string[] = [];
    let directoryLimitReached = false;
    let entryLimitReached = false;
    let depthLimitReached = false;
    let limits: RepositoryWalkResult["limits"] = {
        maxDirectories: options.maxDirectories ?? DEFAULT_MAX_WALK_DIRECTORIES,
        maxDepth,
        maxEntries: options.maxEntries ?? DEFAULT_MAX_WALK_ENTRIES,
    };
    for (const root of roots) {
        if (await isLintSkippedRoot(targetDir, root, options)) {
            continue;
        }
        const walked = await walkRepository(
            targetDir,
            constructWalkOptions(root, maxDepth, options, includeFile),
        );
        files.push(...walked.files);
        directoryLimitReached =
            directoryLimitReached || walked.directoryLimitReached;
        entryLimitReached = entryLimitReached || walked.entryLimitReached;
        depthLimitReached = depthLimitReached || walked.depthLimitReached;
        limits = walked.limits;
        for (const path of walked.skippedOutsideRoot) {
            if (!skippedOutsideRoot.includes(path)) {
                skippedOutsideRoot.push(path);
            }
        }
    }
    return {
        files,
        directoryLimitReached,
        entryLimitReached,
        depthLimitReached,
        skippedOutsideRoot,
        limits,
    };
}

/** A lint walk lists nothing below a catalog root that is itself a link. */
async function isLintSkippedRoot(
    targetDir: string,
    root: string,
    options: CatalogWalkLimits,
): Promise<boolean> {
    return (
        options.purpose === "lint" &&
        (await containsSymbolicLink(targetDir, root))
    );
}

function constructWalkOptions(
    root: string,
    maxDepth: number,
    options: CatalogWalkLimits,
    includeFile: (name: string) => boolean,
): RepositoryWalkOptions {
    const base = instructionWalkOptions(
        {
            path: root,
            matchKind: "directory-prefix",
            includeSubdirectories: true,
            fileSuffix: undefined,
        },
        { ...options, maxDepth },
    );
    const purposeOptions =
        options.purpose === "lint"
            ? lintWalkOptions(
                  includeFile,
                  base.skipDirectory ?? (() => false),
                  options.listDirectory ?? listDirectoryWithinRoot,
              )
            : {
                  includeFile,
                  ...(options.listDirectory === undefined
                      ? {}
                      : { listDirectory: options.listDirectory }),
              };
    return {
        ...base,
        includeSubdirectories: true,
        maxDepth,
        ...purposeOptions,
    };
}

async function containsSymbolicLink(
    targetDir: string,
    relativePath: string,
): Promise<boolean> {
    const segments = relativePath
        .split("/")
        .filter((segment) => segment !== "");
    const walked: string[] = [];
    for (const segment of segments) {
        walked.push(segment);
        try {
            const stat = await lstat(join(targetDir, ...walked));
            if (stat.isSymbolicLink()) {
                return true;
            }
        } catch {
            return false;
        }
    }
    return false;
}

function instructionWalkOptions(
    entry: Pick<
        AgenticLocationEntry,
        "path" | "matchKind" | "includeSubdirectories" | "fileSuffix"
    >,
    options: {
        readonly rootDirectoryName: string;
        readonly maxDirectories?: number;
        readonly maxEntries?: number;
        readonly maxDepth?: number;
    } & GitIgnoreOptions,
): RepositoryWalkOptions {
    return {
        startRelativePath: entry.path,
        loadGitIgnoredPaths: options.loadGitIgnoredPaths,
        includeFile: (name) => name.endsWith(entry.fileSuffix ?? ".md"),
        includeSubdirectories: entry.includeSubdirectories === true,
        revisit: "refuse-ancestors",
        maxDepth: options.maxDepth ?? DEFAULT_MAX_WALK_DEPTH,
        maxDirectories: options.maxDirectories ?? DEFAULT_MAX_WALK_DIRECTORIES,
        skipDirectoryNames: [
            ...DEFAULT_SKIPPED_DIRECTORY_NAMES,
            ...BUILD_OUTPUT_DIRECTORY_NAMES,
        ],
        skipDirectory: (relativePath) =>
            isFixtureDirectory(relativePath, options.rootDirectoryName),
        ...(options.maxEntries === undefined
            ? {}
            : { maxEntries: options.maxEntries }),
    };
}
