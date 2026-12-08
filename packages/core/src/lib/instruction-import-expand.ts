/**
 * Claude `@` import expander that builds an ordered EffectiveDocument.
 *
 * It reads the file system through an injectable port (real paths, bounded
 * reads of regular files, no symlink followed at the final component), so it
 * is deterministic for a given tree but not pure.
 */

import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, sep } from "node:path";
import { externalImportMessage } from "../entities/external-import-message.js";
import { MAX_INSTRUCTION_FILE_BYTES } from "../entities/file-limits.js";
import { resolvePathWithinRoot } from "../gateways/file-system-utils.js";
import {
    type BoundedReadOutcome,
    type FileIdentity,
    readRegularFileNoFollow,
} from "../gateways/read-regular-file-no-follow.js";
import {
    inspectPathWithinRoot,
    type PathInspection,
} from "../gateways/real-path-within-root.js";
import {
    type LocatedFile,
    relativeToAnyRoot,
    statusForReadFailure,
    toLocatedFile,
} from "./import-file-location.js";
import { findImportTokens, type ImportToken } from "./import-tokens.js";

export { findImportTokens, type ImportToken };

export const DEFAULT_MAX_IMPORT_DEPTH = 4;
export const DEFAULT_MAX_UNIQUE_FILES = 64;
export const DEFAULT_MAX_EDGES = 256;
/**
 * Lookups for `@` tokens that are not clearly paths, such as `ping
 * @reviewer` in prose. They have their own, larger budget so that prose
 * mentions cannot use up the import limit before a real import, and the
 * work stays bounded however many a file has.
 */
export const DEFAULT_MAX_SPECULATIVE_LOOKUPS = 4_096;
export const DEFAULT_MAX_EMITTED_BYTES = 512_000;
export const DEFAULT_MAX_FILE_BYTES = MAX_INSTRUCTION_FILE_BYTES;

export type ImportEdgeStatus =
    | "resolved"
    | "unresolved"
    | "escape"
    | "symlink"
    | "cycle"
    | "depth-exceeded"
    | "size-exceeded"
    | "not-regular"
    | "hard-linked"
    | "unreadable"
    | "absolute"
    | "home";

export interface TextRange {
    readonly start: number;
    readonly end: number;
}

export interface ImportEdge {
    readonly importer: string;
    readonly tokenRange: TextRange;
    readonly rawTarget: string;
    readonly target?: string;
    readonly status: ImportEdgeStatus;
    readonly ruleId?: string;
}

export interface EffectiveSegment {
    readonly effectiveRange: TextRange;
    readonly sourcePath: string;
    readonly sourceRange: TextRange;
    readonly importChain: readonly string[];
}

export interface ExpansionDiagnostic {
    readonly ruleId: string;
    readonly message: string;
    readonly filePath: string;
    readonly range?: TextRange;
}

export interface EffectiveDocument {
    readonly root: string;
    readonly content: string;
    readonly orderedSegments: readonly EffectiveSegment[];
    readonly edges: readonly ImportEdge[];
    readonly expansionDiagnostics: readonly ExpansionDiagnostic[];
}

export interface ExpansionLimits {
    readonly maxDepth: number;
    readonly maxUniqueFiles: number;
    readonly maxEdges: number;
    readonly maxSpeculativeLookups: number;
    readonly maxEmittedBytes: number;
    readonly maxFileBytes: number;
}

/**
 * The file system operations import expansion depends on. Injectable so the
 * window between checking a target and reading it can be tested.
 */
export interface ImportFileSystem {
    /** Follows a path to its real location, reporting why it is unusable */
    inspect(rootReal: string, absolutePath: string): Promise<PathInspection>;
    /** Reads a real path, which must still be the file identified at check time */
    read(
        realPath: string,
        maxBytes: number,
        expectedIdentity: FileIdentity,
    ): Promise<BoundedReadOutcome>;
}

const nodeImportFileSystem: ImportFileSystem = {
    inspect: inspectPathWithinRoot,
    read: (realPath, maxBytes, expectedIdentity) =>
        readRegularFileNoFollow(realPath, maxBytes, { expectedIdentity }),
};

export interface BuildEffectiveDocumentInput {
    readonly repoRoot: string;
    readonly rootRelativePath: string;
    readonly limits?: Partial<ExpansionLimits>;
    /** Overrides any part of the real file system; the rest stays real */
    readonly fileSystem?: Partial<ImportFileSystem>;
}

interface ExpandResult {
    readonly content: string;
    readonly segments: readonly EffectiveSegment[];
}

type TokenExpansion =
    | {
          kind: "expanded";
          content: string;
          segments: readonly EffectiveSegment[];
      }
    | { kind: "unexpanded" };

function resolveLimits(
    overrides: Partial<ExpansionLimits> | undefined,
): ExpansionLimits {
    return {
        maxDepth: overrides?.maxDepth ?? DEFAULT_MAX_IMPORT_DEPTH,
        maxUniqueFiles: overrides?.maxUniqueFiles ?? DEFAULT_MAX_UNIQUE_FILES,
        maxEdges: overrides?.maxEdges ?? DEFAULT_MAX_EDGES,
        maxSpeculativeLookups:
            overrides?.maxSpeculativeLookups ?? DEFAULT_MAX_SPECULATIVE_LOOKUPS,
        maxEmittedBytes:
            overrides?.maxEmittedBytes ?? DEFAULT_MAX_EMITTED_BYTES,
        maxFileBytes: overrides?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
    };
}

function toPosixRelative(pathValue: string): string {
    return pathValue.split(sep).join("/");
}

function rebaseSegments(
    segments: readonly EffectiveSegment[],
    offset: number,
): EffectiveSegment[] {
    return segments.map((segment) => ({
        ...segment,
        effectiveRange: {
            start: segment.effectiveRange.start + offset,
            end: segment.effectiveRange.end + offset,
        },
    }));
}

function createLiteralSegment(
    contentOffset: number,
    sourcePath: string,
    sourceStart: number,
    text: string,
    importChain: readonly string[],
): EffectiveSegment | undefined {
    if (text.length === 0) {
        return undefined;
    }
    return {
        effectiveRange: {
            start: contentOffset,
            end: contentOffset + text.length,
        },
        sourcePath,
        sourceRange: {
            start: sourceStart,
            end: sourceStart + text.length,
        },
        importChain: [...importChain],
    };
}

const RULE_ID_BY_STATUS = {
    unresolved: "instruction/import-unresolved",
    "not-regular": "instruction/import-unresolved",
    "hard-linked": "instruction/import-unresolved",
    unreadable: "instruction/import-unresolved",
    escape: "instruction/import-escape",
    absolute: "instruction/import-escape",
    home: "instruction/import-escape",
    symlink: "instruction/import-symlink",
    cycle: "instruction/import-cycle",
    "depth-exceeded": "instruction/import-depth-exceeded",
    "size-exceeded": "instruction/import-size-exceeded",
    resolved: undefined,
} as const satisfies Record<ImportEdgeStatus, string | undefined>;

const FAILURE_MESSAGE_BY_STATUS = {
    unresolved: (rawTarget: string) =>
        `Import target could not be resolved: ${rawTarget}`,
    escape: (rawTarget: string) =>
        externalImportMessage(rawTarget, "outside-working-directory"),
    absolute: (rawTarget: string) =>
        externalImportMessage(rawTarget, "outside-working-directory"),
    home: (rawTarget: string) => externalImportMessage(rawTarget, "home"),
    symlink: (rawTarget: string) =>
        `Import target path contains a symbolic link: ${rawTarget}`,
    cycle: (rawTarget: string) =>
        `Import cycle detected while resolving: ${rawTarget}`,
    "depth-exceeded": (rawTarget: string) =>
        `Import depth limit exceeded while resolving: ${rawTarget}`,
    "size-exceeded": (rawTarget: string) =>
        `Import expansion size or graph limit exceeded while resolving: ${rawTarget}`,
    "not-regular": (rawTarget: string) =>
        `Import target is not a regular file: ${rawTarget}`,
    "hard-linked": (rawTarget: string) =>
        `Import target has more than one hard link and is not read: ${rawTarget}`,
    unreadable: (rawTarget: string) =>
        `Import target could not be read, for example because access was denied or too many files were open: ${rawTarget}`,
    resolved: () => "",
} as const satisfies Record<ImportEdgeStatus, (rawTarget: string) => string>;

function ruleIdForStatus(status: ImportEdgeStatus): string | undefined {
    return RULE_ID_BY_STATUS[status];
}

function messageForFailure(
    status: ImportEdgeStatus,
    rawTarget: string,
): string {
    return FAILURE_MESSAGE_BY_STATUS[status](rawTarget);
}

function classifyPathError(error: unknown): ImportEdgeStatus {
    if (!(error instanceof Error)) {
        return "unresolved";
    }
    const message = error.message;
    if (
        message.includes("outside target directory") ||
        message.includes("invalid-path") ||
        message.includes("outside-workspace")
    ) {
        return "escape";
    }
    if (
        message.includes("Symlinks are not allowed") ||
        message.includes("symbolic link") ||
        message.includes("path-alias")
    ) {
        return "symlink";
    }
    if (
        message.includes("exceeds size limit") ||
        message.includes("too-large")
    ) {
        return "size-exceeded";
    }
    return "unresolved";
}

/**
 * Classifies an import target relative to its importer without touching the
 * file system: home-directory targets, absolute targets outside every given
 * root, and repository-escaping targets are rejected as external; anything
 * else yields a repository-relative POSIX path.
 *
 * An absolute target inside one of `repoRoots` is valid, because Claude Code
 * loads absolute paths inside the working directory (observed on Claude Code
 * 2.1.316). Pass every spelling of the root (its path and its real path). With
 * no roots, every absolute target is rejected.
 */
export function normalizeRelativeWithinRoot(
    importerRelativePath: string,
    rawTarget: string,
    repoRoots: readonly string[] = [],
):
    | { ok: true; relativePath: string }
    | { ok: false; status: ImportEdgeStatus } {
    if (
        rawTarget === "~" ||
        rawTarget.startsWith("~/") ||
        rawTarget.startsWith("~\\")
    ) {
        return { ok: false, status: "home" };
    }
    if (isAbsolute(rawTarget)) {
        return relativeToAnyRoot(rawTarget, repoRoots);
    }

    const importerDir = dirname(importerRelativePath);
    const joined = normalize(join(importerDir, rawTarget));
    const normalized = joined === "." ? "" : joined;

    if (
        normalized === ".." ||
        normalized.startsWith(`..${sep}`) ||
        normalized.startsWith("../") ||
        normalized.startsWith("..\\")
    ) {
        return { ok: false, status: "escape" };
    }

    if (!normalized) {
        return { ok: false, status: "unresolved" };
    }

    return { ok: true, relativePath: toPosixRelative(normalized) };
}

function isUnsafeRootPath(rootRelativePath: string): boolean {
    return (
        !rootRelativePath ||
        rootRelativePath === ".." ||
        rootRelativePath.startsWith(`..${sep}`) ||
        rootRelativePath.startsWith("../") ||
        isAbsolute(rootRelativePath)
    );
}

type ReadFileResult =
    | { ok: true; content: string; real: string }
    | { ok: false; status: ImportEdgeStatus };

/**
 * Owns expansion bookkeeping for a single buildEffectiveDocument call.
 * Mutations stay on the session instance rather than shared parameter bags.
 */
class ExpansionSession {
    readonly limits: ExpansionLimits;
    private readonly rootReal: string;
    private readonly fileSystem: ImportFileSystem;
    /** File content keyed by real repository-relative path */
    private readonly contentByReal = new Map<string, string>();
    /** Real path of every logical path already resolved */
    private readonly realByLogical = new Map<string, string>();
    private readonly uniqueFiles = new Set<string>();
    private readonly edges: ImportEdge[] = [];
    private readonly diagnostics: ExpansionDiagnostic[] = [];
    private readonly importersAtTheLimit = new Set<string>();
    private tokensAttempted = 0;
    private speculativeLookups = 0;
    private emittedBytes = 0;

    constructor(
        limits: ExpansionLimits,
        rootReal: string,
        fileSystem: ImportFileSystem,
    ) {
        this.limits = limits;
        this.rootReal = rootReal;
        this.fileSystem = fileSystem;
    }

    /** Every spelling of the repository root an absolute import may use. */
    rootSpellings(repoRoot: string): readonly string[] {
        return [repoRoot, this.rootReal];
    }

    get edgeCount(): number {
        return this.edges.length;
    }

    /**
     * Counts the lookup of a token that is not clearly a path against its own
     * limit, so the work a file of prose mentions can cost is bounded by that
     * limit and not by its size. Such a token that resolves is then counted
     * against the edge limit too.
     */
    hasSpeculativeLookupBudgetLeft(): boolean {
        if (this.speculativeLookups >= this.limits.maxSpeculativeLookups) {
            return false;
        }
        this.speculativeLookups += 1;
        return true;
    }

    /**
     * Counts a token against the edge limit: every token that looks like a
     * path, and every other token that resolves to a file.
     */
    hasEdgeBudgetLeft(): boolean {
        if (this.tokensAttempted >= this.limits.maxEdges) {
            return false;
        }
        this.tokensAttempted += 1;
        return true;
    }

    /**
     * Reports that a size limit stopped an importer, once per importer: the
     * first token it could not expand carries the diagnostic, and the tokens
     * after it are left alone without one each.
     */
    recordLimitAtToken(
        importer: string,
        token: ImportToken,
        message?: string,
    ): void {
        if (this.importersAtTheLimit.has(importer)) {
            return;
        }
        this.importersAtTheLimit.add(importer);
        this.recordFailure(
            importer,
            token,
            "size-exceeded",
            undefined,
            message,
        );
    }

    /**
     * Reports that the importer has more `@` tokens than the limit, the cause
     * of a stop that is neither a file size nor a graph size.
     */
    recordTokenLimitAtToken(
        importer: string,
        token: ImportToken,
        limit: number = this.limits.maxEdges,
    ): void {
        this.recordLimitAtToken(
            importer,
            token,
            `Too many @ tokens (the limit is ${limit}), so this import and the ones after it in ${importer} were not expanded: ${token.rawTarget}`,
        );
    }

    /**
     * Reports that the emit budget cut the text of an importer short, from the
     * offset where the text stopped to its end. An importer already reported
     * for hitting a size limit is not reported again. The budget is spent once
     * it has cut text, so no importer is expanded again after this.
     */
    recordClippedContent(
        importer: string,
        stoppedAt: number,
        contentLength: number,
    ): void {
        if (this.importersAtTheLimit.has(importer)) {
            return;
        }
        this.diagnostics.push({
            ruleId: RULE_ID_BY_STATUS["size-exceeded"],
            message: `Effective instruction content stopped at ${this.limits.maxEmittedBytes} characters, so the rest of this file was not analyzed.`,
            filePath: importer,
            range: { start: stoppedAt, end: contentLength },
        });
    }

    get remainingEmitBudget(): number {
        return this.limits.maxEmittedBytes - this.emittedBytes;
    }

    isEmitBudgetExhausted(): boolean {
        return this.emittedBytes >= this.limits.maxEmittedBytes;
    }

    snapshot(): {
        edges: readonly ImportEdge[];
        diagnostics: readonly ExpansionDiagnostic[];
    } {
        return {
            edges: [...this.edges],
            diagnostics: [...this.diagnostics],
        };
    }

    recordEdge(edge: ImportEdge, message?: string): void {
        this.edges.push(edge);
        // Failures always carry ruleId; resolved edges do not.
        if (!edge.ruleId) {
            return;
        }
        this.diagnostics.push({
            ruleId: edge.ruleId,
            message: message ?? messageForFailure(edge.status, edge.rawTarget),
            filePath: edge.importer,
            range: edge.tokenRange,
        });
    }

    recordFailure(
        importer: string,
        token: ImportToken,
        status: ImportEdgeStatus,
        target?: string,
        message?: string,
    ): void {
        this.recordEdge(
            {
                importer,
                tokenRange: { start: token.start, end: token.end },
                rawTarget: token.rawTarget,
                target,
                status,
                ruleId: ruleIdForStatus(status),
            },
            message,
        );
    }

    recordResolved(importer: string, token: ImportToken, target: string): void {
        this.recordEdge({
            importer,
            tokenRange: { start: token.start, end: token.end },
            rawTarget: token.rawTarget,
            target,
            status: "resolved",
        });
    }

    /**
     * Emit up to `text` against the remaining byte budget.
     * Returns emitted text (possibly clipped) and whether the full text fit.
     */
    takeEmitBudget(text: string): { emitted: string; complete: boolean } {
        if (text.length === 0) {
            return { emitted: "", complete: true };
        }
        const room = this.remainingEmitBudget;
        if (room <= 0) {
            return { emitted: "", complete: false };
        }
        if (text.length <= room) {
            this.emittedBytes += text.length;
            return { emitted: text, complete: true };
        }
        this.emittedBytes += room;
        return { emitted: text.slice(0, room), complete: false };
    }

    /**
     * Resolves a logical repository-relative path to a real file inside the
     * repository (following symlinks that stay inside it) and reads it. A
     * file is identified by its real path everywhere: content, the unique-file
     * budget, cycle detection and the base for the imports it contains.
     */
    async readFile(
        repoRoot: string,
        relativePath: string,
    ): Promise<ReadFileResult> {
        const known = this.realByLogical.get(relativePath);
        const knownContent =
            known === undefined ? undefined : this.contentByReal.get(known);
        if (known !== undefined && knownContent !== undefined) {
            return { ok: true, content: knownContent, real: known };
        }

        const located = await this.locate(repoRoot, relativePath);
        if (!located.ok) {
            return located;
        }

        const isNewUnique = !this.uniqueFiles.has(located.real);
        if (
            isNewUnique &&
            this.uniqueFiles.size >= this.limits.maxUniqueFiles
        ) {
            return { ok: false, status: "size-exceeded" };
        }

        const cached = this.contentByReal.get(located.real);
        const content = cached ?? (await this.readLocated(located));
        if (typeof content !== "string") {
            return content;
        }

        this.contentByReal.set(located.real, content);
        this.uniqueFiles.add(located.real);
        this.realByLogical.set(relativePath, located.real);
        return { ok: true, content, real: located.real };
    }

    private async locate(
        repoRoot: string,
        relativePath: string,
    ): Promise<LocatedFile | { ok: false; status: ImportEdgeStatus }> {
        let absolutePath: string;
        try {
            absolutePath = await resolvePathWithinRoot(repoRoot, relativePath);
        } catch (error: unknown) {
            return { ok: false, status: classifyPathError(error) };
        }

        const inspection = await this.fileSystem.inspect(
            this.rootReal,
            absolutePath,
        );
        return toLocatedFile(this.rootReal, inspection);
    }

    private async readLocated(
        located: LocatedFile,
    ): Promise<string | { ok: false; status: ImportEdgeStatus }> {
        const outcome = await this.fileSystem.read(
            located.realAbsolute,
            this.limits.maxFileBytes,
            located.identity,
        );
        return outcome.ok
            ? outcome.content
            : { ok: false, status: statusForReadFailure(outcome.reason) };
    }
}

class ContentBuilder {
    private outputText = "";
    private readonly builtSegments: EffectiveSegment[] = [];

    get output(): string {
        return this.outputText;
    }

    get length(): number {
        return this.outputText.length;
    }

    get segments(): readonly EffectiveSegment[] {
        return this.builtSegments;
    }

    appendLiteral(
        sourcePath: string,
        sourceStart: number,
        text: string,
        importChain: readonly string[],
    ): void {
        const segment = createLiteralSegment(
            this.outputText.length,
            sourcePath,
            sourceStart,
            text,
            importChain,
        );
        if (!segment) {
            return;
        }
        this.builtSegments.push(segment);
        this.outputText += text;
    }

    appendExpanded(
        content: string,
        segments: readonly EffectiveSegment[],
    ): void {
        this.outputText += content;
        this.builtSegments.push(...segments);
    }

    toResult(): ExpandResult {
        return {
            content: this.outputText,
            segments: [...this.builtSegments],
        };
    }
}

interface EmitOutcome {
    readonly complete: boolean;
    /** Source offset the emitted text reaches */
    readonly stoppedAt: number;
}

function emitSourceSlice(
    session: ExpansionSession,
    builder: ContentBuilder,
    sourcePath: string,
    content: string,
    from: number,
    to: number,
    importChain: readonly string[],
): EmitOutcome {
    if (to <= from) {
        return { complete: true, stoppedAt: from };
    }
    const { emitted, complete } = session.takeEmitBudget(
        content.slice(from, to),
    );
    builder.appendLiteral(sourcePath, from, emitted, importChain);
    return { complete, stoppedAt: from + emitted.length };
}

const NON_BLANK = /\S/;

/**
 * Reports text the emit budget cut off, unless nothing but whitespace was
 * lost, which no reader of the file would miss.
 */
function recordIfClipped(
    session: ExpansionSession,
    sourcePath: string,
    content: string,
    outcome: EmitOutcome,
): void {
    if (!outcome.complete && NON_BLANK.test(content.slice(outcome.stoppedAt))) {
        session.recordClippedContent(
            sourcePath,
            outcome.stoppedAt,
            content.length,
        );
    }
}

/**
 * Statuses of a token that is not clearly a path which mean it is prose and
 * not an import: nothing by that name, or, in the middle of a line, a
 * directory such as `see @docs`. A line-start `@docs` that names a directory
 * is still reported, since a line of its own reads as an import.
 */
function isSilentSpeculativeStatus(
    status: ImportEdgeStatus,
    midLine: boolean,
): boolean {
    return status === "unresolved" || (midLine && status === "not-regular");
}

async function expandToken(
    session: ExpansionSession,
    repoRoot: string,
    importerPath: string,
    token: ImportToken,
    hop: number,
    stack: readonly string[],
    importChain: readonly string[],
    outputOffset: number,
): Promise<TokenExpansion> {
    if (token.looksLikePath && !session.hasEdgeBudgetLeft()) {
        session.recordTokenLimitAtToken(importerPath, token);
        return { kind: "unexpanded" };
    }
    if (!token.looksLikePath && !session.hasSpeculativeLookupBudgetLeft()) {
        session.recordTokenLimitAtToken(
            importerPath,
            token,
            session.limits.maxSpeculativeLookups,
        );
        return { kind: "unexpanded" };
    }

    const nextHop = hop + 1;
    if (nextHop > session.limits.maxDepth) {
        session.recordFailure(importerPath, token, "depth-exceeded");
        return { kind: "unexpanded" };
    }

    const normalized = normalizeRelativeWithinRoot(
        importerPath,
        token.rawTarget,
        session.rootSpellings(repoRoot),
    );
    if (!normalized.ok) {
        // A token that is not clearly a path and points outside the
        // repository, such as the bundler alias `@/components` in prose,
        // could never be an import lint reads, so it is left alone.
        if (!token.looksLikePath) {
            return { kind: "unexpanded" };
        }
        session.recordFailure(importerPath, token, normalized.status);
        return { kind: "unexpanded" };
    }

    const targetPath = normalized.relativePath;
    const readResult = await session.readFile(repoRoot, targetPath);
    if (!readResult.ok) {
        // `@types/node` or `@no-such-thing` at the start of a line, and
        // `ping @reviewer` or `see @docs` in the middle of one, are prose as
        // often as an import: when it names nothing or names a directory and
        // does not look like a path, leave it alone instead of warning.
        if (
            !token.looksLikePath &&
            isSilentSpeculativeStatus(readResult.status, token.midLine)
        ) {
            return { kind: "unexpanded" };
        }
        session.recordFailure(
            importerPath,
            token,
            readResult.status,
            targetPath,
        );
        return { kind: "unexpanded" };
    }

    if (!token.looksLikePath && !session.hasEdgeBudgetLeft()) {
        session.recordTokenLimitAtToken(importerPath, token);
        return { kind: "unexpanded" };
    }

    // From here the target is identified by its real path, so two symlinks to
    // one file are one node of the import graph and a symlink that leads back
    // to an importer is a cycle.
    const targetReal = readResult.real;
    if (stack.includes(targetReal)) {
        session.recordFailure(importerPath, token, "cycle", targetReal);
        return { kind: "unexpanded" };
    }

    if (session.isEmitBudgetExhausted()) {
        session.recordFailure(importerPath, token, "size-exceeded", targetReal);
        return { kind: "unexpanded" };
    }

    const child = await expandContent(
        session,
        repoRoot,
        targetReal,
        readResult.content,
        nextHop,
        [...stack, targetReal],
        [...importChain, targetReal],
    );

    session.recordResolved(importerPath, token, targetReal);
    return {
        kind: "expanded",
        content: child.content,
        segments: rebaseSegments(child.segments, outputOffset),
    };
}

async function expandContent(
    session: ExpansionSession,
    repoRoot: string,
    sourcePath: string,
    content: string,
    hop: number,
    stack: readonly string[],
    importChain: readonly string[],
): Promise<ExpandResult> {
    const tokens = findImportTokens(content);
    const builder = new ContentBuilder();
    let cursor = 0;

    for (const token of tokens) {
        const literal = emitSourceSlice(
            session,
            builder,
            sourcePath,
            content,
            cursor,
            token.start,
            importChain,
        );
        if (!literal.complete) {
            session.recordLimitAtToken(sourcePath, token);
            emitSourceSlice(
                session,
                builder,
                sourcePath,
                content,
                token.start,
                content.length,
                importChain,
            );
            return builder.toResult();
        }

        const expansion = await expandToken(
            session,
            repoRoot,
            sourcePath,
            token,
            hop,
            stack,
            importChain,
            builder.length,
        );

        if (expansion.kind === "expanded") {
            builder.appendExpanded(expansion.content, expansion.segments);
        } else {
            const emittedToken = emitSourceSlice(
                session,
                builder,
                sourcePath,
                content,
                token.start,
                token.end,
                importChain,
            );
            if (!emittedToken.complete) {
                recordIfClipped(session, sourcePath, content, emittedToken);
                return builder.toResult();
            }
        }

        cursor = token.end;
    }

    recordIfClipped(
        session,
        sourcePath,
        content,
        emitSourceSlice(
            session,
            builder,
            sourcePath,
            content,
            cursor,
            content.length,
            importChain,
        ),
    );
    return builder.toResult();
}

/**
 * Build an ordered effective document by expanding verified Claude `@` imports.
 */
export async function buildEffectiveDocument(
    input: BuildEffectiveDocumentInput,
): Promise<EffectiveDocument> {
    const limits = resolveLimits(input.limits);
    const rootRelativePath = toPosixRelative(normalize(input.rootRelativePath));

    if (isUnsafeRootPath(rootRelativePath)) {
        throw new Error(
            `Root path is outside repository root: ${input.rootRelativePath}`,
        );
    }

    const rootReal = await realpath(input.repoRoot).catch(() => null);
    if (rootReal === null) {
        throw new Error(
            `Unable to read root instruction file ${rootRelativePath}: unresolved`,
        );
    }

    const session = new ExpansionSession(limits, rootReal, {
        ...nodeImportFileSystem,
        ...input.fileSystem,
    });
    const rootRead = await session.readFile(input.repoRoot, rootRelativePath);
    if (!rootRead.ok) {
        throw new Error(
            `Unable to read root instruction file ${rootRelativePath}: ${rootRead.status}`,
        );
    }

    const expanded = await expandContent(
        session,
        input.repoRoot,
        rootRead.real,
        rootRead.content,
        0,
        [rootRead.real],
        [rootRead.real],
    );
    const snapshot = session.snapshot();

    return {
        root: rootRelativePath,
        content: expanded.content,
        orderedSegments: expanded.segments,
        edges: snapshot.edges,
        expansionDiagnostics: snapshot.diagnostics,
    };
}
