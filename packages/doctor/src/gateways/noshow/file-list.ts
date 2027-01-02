/** Puts noshow's file list into the terms of doctor's walk. */

import { compareCodeUnits } from "@lousy-agents/core/entities/code-unit-order.js";
import { AGENT_CATALOG_DEPTH } from "@lousy-agents/core/gateways/agentic-artifact-discovery.js";
import {
    type GitIgnoredPaths,
    isGitIgnoredPath,
} from "@lousy-agents/core/gateways/git-ignored-paths.js";
import { DEFAULT_MAX_WALK_DEPTH } from "@lousy-agents/core/gateways/repository-walk.js";
import { isFixtureDirectory } from "@lousy-agents/core/lib/agentic-discovery-skips.js";
import {
    agentDirectoryRoots,
    instructionDiscoveryEntries,
    subagentDirectoryRoots,
} from "@lousy-agents/core/lib/agentic-location-matchers.js";
import {
    DOCTOR_SKIPPED_DIRECTORY_NAMES,
    isScannableFile,
    parentSegmentCount,
} from "../scanner.js";

interface Catalog {
    readonly root: string;
    readonly suffix: string;
    /** Folders below the root that its walk enters */
    readonly maxDepth: number;
}

/** In the order doctor walks them, which is the order it appends their files. */
function catalogs(): Catalog[] {
    const instructions = instructionDiscoveryEntries()
        .filter((entry) => entry.matchKind === "directory-prefix")
        .map((entry) => ({
            root: entry.path,
            suffix: entry.fileSuffix ?? ".md",
            maxDepth:
                entry.includeSubdirectories === true
                    ? DEFAULT_MAX_WALK_DEPTH
                    : 0,
        }));
    const constructs = [
        ...agentDirectoryRoots(),
        ...subagentDirectoryRoots(),
    ].map((root) => ({ root, suffix: ".md", maxDepth: AGENT_CATALOG_DEPTH }));
    return [...instructions, ...constructs];
}

export function inSkippedDirectory(
    path: string,
    rootDirectoryName: string,
): boolean {
    const directories = path.split("/").slice(0, -1);
    return directories.some(
        (name, index) =>
            DOCTOR_SKIPPED_DIRECTORY_NAMES.includes(name) ||
            isFixtureDirectory(
                directories.slice(0, index + 1).join("/"),
                rootDirectoryName,
            ),
    );
}

/** Folder by folder in name order, as a depth-first walk meets the files. */
function compareWalkOrder(left: string, right: string): number {
    const leftNames = left.split("/");
    const rightNames = right.split("/");
    const differing = leftNames.findIndex(
        (name, index) => name !== rightNames[index],
    );
    return differing === -1
        ? leftNames.length - rightNames.length
        : compareCodeUnits(
              leftNames[differing] ?? "",
              rightNames[differing] ?? "",
          );
}

function isInCatalog(path: string, catalog: Catalog): boolean {
    return (
        path.startsWith(`${catalog.root}/`) &&
        path.endsWith(catalog.suffix) &&
        parentSegmentCount(path) - catalog.root.split("/").length <=
            catalog.maxDepth
    );
}

/** The files doctor would read at any depth, in the order of its walk. */
export function readableFiles(
    paths: readonly string[],
    input: {
        readonly ignored: GitIgnoredPaths;
        readonly rootDirectoryName: string;
    },
): string[] {
    return paths
        .filter(
            (path) =>
                // Doctor's walk refuses a name that holds a backslash.
                !path.includes("\\") &&
                isScannableFile(path.slice(path.lastIndexOf("/") + 1)) &&
                !inSkippedDirectory(path, input.rootDirectoryName) &&
                !isGitIgnoredPath(input.ignored, path),
        )
        .sort(compareWalkOrder);
}

export function composeFileList(input: {
    /** Files of the run that walks as deep as doctor does */
    readonly listed: readonly string[];
    /** Files of the run that walks the whole tree */
    readonly deep: readonly string[];
    readonly ignored: GitIgnoredPaths;
    readonly rootDirectoryName: string;
}): string[] {
    const read = (paths: readonly string[]) => readableFiles(paths, input);
    const nearRoot = read(input.listed).filter(
        (path) => parentSegmentCount(path) <= DEFAULT_MAX_WALK_DEPTH,
    );
    const known = new Set(nearRoot);
    const beyondRootDepth = read(input.deep).filter(
        (path) =>
            !known.has(path) &&
            parentSegmentCount(path) > DEFAULT_MAX_WALK_DEPTH,
    );
    return [
        ...nearRoot,
        ...catalogs().flatMap((catalog) =>
            beyondRootDepth.filter((path) => isInCatalog(path, catalog)),
        ),
    ];
}

export interface SkippedLink {
    readonly path: string;
    /** What the link leads to, when that can be told */
    readonly kind: "file" | "directory" | "unknown";
}

/**
 * The skipped links doctor's own walks would name, in their order: a link to a
 * file it reads, or to a folder it enters.
 */
export function composeSkippedLinks(
    links: readonly SkippedLink[],
    rootDirectoryName: string,
): string[] {
    const kinds = new Map(links.map((link) => [link.path, link.kind]));
    const named = [...kinds.keys()]
        .filter((path) => !inSkippedDirectory(path, rootDirectoryName))
        .sort(compareWalkOrder);
    const collects = (path: string, suffixed: boolean, depthLeft: number) => {
        const kind = kinds.get(path);
        if (kind === "directory") {
            return (
                depthLeft > 0 &&
                !inSkippedDirectory(`${path}/`, rootDirectoryName)
            );
        }
        return kind === "unknown" || (depthLeft >= 0 && suffixed);
    };
    const nearRoot = named.filter((path) =>
        collects(
            path,
            isScannableFile(path.slice(path.lastIndexOf("/") + 1)),
            DEFAULT_MAX_WALK_DEPTH - parentSegmentCount(path),
        ),
    );
    const beyond = catalogs().flatMap((catalog) =>
        named.filter(
            (path) =>
                !nearRoot.includes(path) &&
                path.startsWith(`${catalog.root}/`) &&
                collects(
                    path,
                    path.endsWith(catalog.suffix),
                    catalog.maxDepth -
                        (parentSegmentCount(path) -
                            catalog.root.split("/").length),
                ),
        ),
    );
    return [...new Set([...nearRoot, ...beyond])];
}
