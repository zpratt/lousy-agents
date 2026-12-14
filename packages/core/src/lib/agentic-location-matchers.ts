/**
 * Pure path→construct matching helpers over the agentic location catalog.
 * No filesystem I/O.
 */

import {
    AGENTIC_LOCATION_CATALOG,
    type AgenticConstructType,
    type AgenticLocationEntry,
    isClaudeMemoryFilename,
    isNestedClaudeRulesPath,
    isNestedInstructionFilename,
    type LintDiscoveryTarget,
    nestedInstructionFormat,
} from "../entities/agentic-location-catalog.js";
import type { InstructionFileFormat } from "../entities/instruction-quality.js";

/**
 * Normalizes a repo-relative path for catalog matching.
 * Collapses `.` / `..` segments. Returns "" when the path is absolute or
 * escapes the repository root — callers treat "" as non-matching.
 */
function isAbsoluteRepoPath(normalized: string): boolean {
    // POSIX absolute, UNC-style leading slash after backslash conversion,
    // and Windows drive-letter absolute (C:/..., d:\...).
    return normalized.startsWith("/") || /^[A-Za-z]:(\/|$)/.test(normalized);
}

export function normalizeRepoRelativePath(path: string): string {
    const normalized = path.replaceAll("\\", "/");
    if (isAbsoluteRepoPath(normalized)) {
        return "";
    }

    const resolved: string[] = [];
    for (const segment of normalized.split("/")) {
        if (segment === "" || segment === ".") {
            continue;
        }
        if (segment === ".." && resolved.length === 0) {
            return "";
        }
        if (segment === "..") {
            resolved.pop();
            continue;
        }
        resolved.push(segment);
    }
    return resolved.join("/");
}

export function matchesLocationEntry(
    path: string,
    entry: AgenticLocationEntry,
): boolean {
    const normalized = normalizeRepoRelativePath(path);
    if (entry.matchKind === "exact") {
        return normalized === entry.path;
    }
    return (
        normalized === entry.path ||
        (normalized.startsWith(`${entry.path}/`) &&
            (entry.fileSuffix === undefined ||
                normalized.endsWith(entry.fileSuffix)))
    );
}

export function entriesMatchingPath(
    path: string,
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): AgenticLocationEntry[] {
    return catalog.filter((entry) => matchesLocationEntry(path, entry));
}

/**
 * True when the path sits under a catalog location that only accepts files
 * with a given suffix, the path lacks that suffix, and no other entry claims
 * it. The harness that owns that location does not load such a file (Copilot
 * loads only `*.instructions.md` from `.github/instructions`), so a consumer
 * that finds the file by directory prefix alone should leave it out.
 */
export function isExcludedBySuffix(
    path: string,
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): boolean {
    const normalized = normalizeRepoRelativePath(path);
    const slash = normalized.lastIndexOf("/");
    const fileName = slash === -1 ? normalized : normalized.slice(slash + 1);
    if (isNestedInstructionFilename(fileName)) {
        return false;
    }
    return (
        entriesMatchingPath(path, catalog).length === 0 &&
        catalog.some(
            (entry) =>
                entry.matchKind === "directory-prefix" &&
                entry.fileSuffix !== undefined &&
                normalized.startsWith(`${entry.path}/`),
        )
    );
}

function specificityScore(entry: AgenticLocationEntry): number {
    // Exact matches outrank any prefix; longer prefixes outrank shorter ones.
    const kindBonus = entry.matchKind === "exact" ? 1_000_000 : 0;
    return kindBonus + entry.path.length;
}

function bestMatchingEntry(
    path: string,
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): AgenticLocationEntry | null {
    const matches = entriesMatchingPath(path, catalog);
    if (matches.length === 0) {
        return null;
    }
    let best = matches[0] as AgenticLocationEntry;
    let bestScore = specificityScore(best);
    for (let i = 1; i < matches.length; i++) {
        const candidate = matches[i] as AgenticLocationEntry;
        const score = specificityScore(candidate);
        if (score > bestScore) {
            best = candidate;
            bestScore = score;
        }
    }
    return best;
}

export function primaryConstructTypeForPath(
    path: string,
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): AgenticConstructType | null {
    return bestMatchingEntry(path, catalog)?.primaryConstruct ?? null;
}

export function constructTypesForPath(
    path: string,
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): readonly AgenticConstructType[] {
    const best = bestMatchingEntry(path, catalog);
    if (!best) {
        return [];
    }
    const secondary = best.secondaryConstructs ?? [];
    if (secondary.length === 0) {
        return [best.primaryConstruct];
    }
    return [best.primaryConstruct, ...secondary];
}

export function lintTargetEntries(
    target: Exclude<LintDiscoveryTarget, "none">,
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): AgenticLocationEntry[] {
    return catalog.filter((entry) => entry.lintTarget === target);
}

export function skillDirectoryRoots(
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): readonly string[] {
    return lintTargetEntries("skills", catalog)
        .filter((entry) => entry.matchKind === "directory-prefix")
        .map((entry) => entry.path);
}

export function agentDirectoryRoots(
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): readonly string[] {
    return lintTargetEntries("agents", catalog)
        .filter((entry) => entry.matchKind === "directory-prefix")
        .map((entry) => entry.path);
}

export function subagentDirectoryRoots(
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): readonly string[] {
    return lintTargetEntries("subagents", catalog)
        .filter((entry) => entry.matchKind === "directory-prefix")
        .map((entry) => entry.path);
}

function isHookConfigEntry(
    entry: AgenticLocationEntry,
): entry is AgenticLocationEntry & {
    hookPlatform: "copilot" | "claude";
} {
    return entry.matchKind === "exact" && entry.hookPlatform != null;
}

export function hookConfigPaths(
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): ReadonlyArray<{ relativePath: string; platform: "copilot" | "claude" }> {
    return lintTargetEntries("hooks", catalog)
        .filter(isHookConfigEntry)
        .map((entry) => ({
            relativePath: entry.path,
            platform: entry.hookPlatform,
        }));
}

export function instructionDiscoveryEntries(
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): AgenticLocationEntry[] {
    return catalog.filter((entry) => entry.instructionFormat != null);
}

/**
 * True when an instruction catalog entry's own stat or walk discovers the
 * path: the exact path, or a `.md` file (or one with the entry's suffix)
 * directly in a directory-prefix entry, or anywhere below it when the entry
 * includes subdirectories. This mirrors the discovery walks, which take
 * `fileSuffix` and `includeSubdirectories` from the same entry.
 */
export function isDiscoveredByInstructionEntry(
    path: string,
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): boolean {
    const normalized = normalizeRepoRelativePath(path);
    if (normalized === "") {
        return false;
    }
    return instructionDiscoveryEntries(catalog).some((entry) =>
        entryDiscoversPath(entry, normalized),
    );
}

function entryDiscoversPath(
    entry: AgenticLocationEntry,
    normalized: string,
): boolean {
    if (entry.matchKind === "exact") {
        return normalized === entry.path;
    }
    if (!normalized.startsWith(`${entry.path}/`)) {
        return false;
    }
    if (!normalized.endsWith(entry.fileSuffix ?? ".md")) {
        return false;
    }
    const below = normalized.slice(entry.path.length + 1);
    return entry.includeSubdirectories === true || !below.includes("/");
}

/**
 * Format for a nested instruction filename (`CLAUDE.md`, `CLAUDE.local.md`,
 * `AGENTS.md`, `AGENTS.MD`, `agents.md`, `AGENTS.override.md`) that the
 * catalog's exact paths and directory walks do not already load.
 *
 * A Claude memory file is kept wherever no instruction walk discovers it,
 * even in a skill, command, hook, or agent directory, because Claude Code
 * loads it on demand there. An agents file in a directory that loads every
 * markdown file stays with that directory's construct (`null` here). A
 * suffix-restricted directory such as `.github/instructions` does not load
 * these names, so they stay Claude or shared instructions.
 *
 * A `.md` file in a subdirectory's `.claude/rules/` is a Claude rules file,
 * whatever its name, kept on the same terms as a Claude memory file.
 */
export function formatForAdditionalInstructionFile(
    path: string,
    catalog: readonly AgenticLocationEntry[] = AGENTIC_LOCATION_CATALOG,
): InstructionFileFormat | null {
    const normalized = normalizeRepoRelativePath(path);
    if (normalized === "") {
        return null;
    }
    if (isNestedClaudeRulesPath(normalized)) {
        return isDiscoveredByInstructionEntry(normalized, catalog)
            ? null
            : "claude-md";
    }
    const slash = normalized.lastIndexOf("/");
    const fileName = slash === -1 ? normalized : normalized.slice(slash + 1);
    const format = nestedInstructionFormat(fileName);
    if (format === null) {
        return null;
    }
    if (isClaudeMemoryFilename(fileName)) {
        return isDiscoveredByInstructionEntry(normalized, catalog)
            ? null
            : format;
    }
    const best = bestMatchingEntry(normalized, catalog);
    if (best?.matchKind === "exact") {
        return null;
    }
    if (
        best?.matchKind === "directory-prefix" &&
        best.fileSuffix === undefined
    ) {
        return null;
    }
    return format;
}
