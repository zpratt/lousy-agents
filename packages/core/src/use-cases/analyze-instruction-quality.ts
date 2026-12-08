/**
 * Use case for analyzing instruction quality across a repository.
 * Orchestrates discovery, AST parsing, and scoring of feedback loop documentation.
 */

import { z } from "zod";
import type {
    CommandQualityScores,
    DiscoveredInstructionFile,
    EffectiveInstructionDocumentProvenance,
    InstructionDiscoveryDiagnostic,
    InstructionDiscoveryDiagnosticSink,
    InstructionQualityResult,
    InstructionSuggestion,
    ParsingError,
} from "../entities/instruction-quality.js";
import {
    CONDITIONAL_KEYWORDS,
    DEFAULT_STRUCTURAL_HEADING_PATTERNS,
    HEADING_PATTERN_DESCRIPTIONS,
} from "../entities/instruction-quality.js";
import type { LintDiagnostic } from "../entities/lint.js";

/**
 * A heading node with its depth and text content.
 * Port type for markdown structure.
 */
export interface MarkdownHeading {
    readonly text: string;
    readonly depth: number;
    readonly position: { readonly line: number };
}

/**
 * A code block node.
 * Port type for markdown structure.
 */
export interface MarkdownCodeBlock {
    readonly value: string;
    readonly lang?: string;
    readonly position: { readonly line: number };
    readonly nodeIndex: number;
}

/**
 * An inline code node.
 * Port type for markdown structure.
 */
export interface MarkdownInlineCode {
    readonly value: string;
    readonly position: { readonly line: number };
}

/**
 * Extracted structural features from a Markdown file.
 * Port type for use case dependencies.
 */
export interface MarkdownStructure {
    readonly headings: readonly MarkdownHeading[];
    readonly codeBlocks: readonly MarkdownCodeBlock[];
    readonly inlineCodes: readonly MarkdownInlineCode[];
    readonly ast: { readonly children: readonly unknown[] };
}

/**
 * Shape of a generic AST node, narrowed from the `unknown` elements of
 * {@link MarkdownStructure.ast}'s children. Kept intentionally loose so
 * this port stays free of any concrete AST library's types.
 */
export interface AstNodeLike {
    readonly type: string;
    readonly children?: readonly unknown[];
    readonly value?: string;
}

/** Type guard narrowing an `unknown` AST child to {@link AstNodeLike}. */
export function isAstNodeLike(node: unknown): node is AstNodeLike {
    return (
        typeof node === "object" &&
        node !== null &&
        "type" in node &&
        typeof (node as { type: unknown }).type === "string"
    );
}

/**
 * Port for Markdown AST operations.
 */
export interface MarkdownAstGateway {
    parseFile(filePath: string): Promise<MarkdownStructure>;
    parseContent(content: string): MarkdownStructure;
    /**
     * Checks if text in sibling nodes within a proximity window contains conditional keywords.
     * Note: Performance is bounded by the CONDITIONAL_KEYWORDS constant size (~11 keywords)
     * and proximityWindow (default 3 nodes), not by document size.
     */
    findConditionalKeywordsInProximity(
        structure: MarkdownStructure,
        codeBlockNodeIndex: number,
        proximityWindow: number,
        keywords: readonly string[],
    ): boolean;
}

/**
 * Turns something discovery reported about itself into a lint diagnostic. It
 * concerns the whole run, not one file, so it points at the target directory.
 */
function toDiscoveryLintDiagnostic(
    targetDir: string,
    report: InstructionDiscoveryDiagnostic,
): LintDiagnostic {
    return {
        filePath: targetDir,
        line: 1,
        severity: "warning",
        message: report.message,
        ruleId: report.ruleId,
        target: "instruction",
    };
}

/**
 * Port for discovering instruction files.
 */
export interface InstructionFileDiscoveryGateway {
    /**
     * Finds the instruction files under targetDir. Conditions that affect the
     * whole run, such as stopping at a directory limit, are reported to
     * onDiagnostic instead of failing the discovery.
     */
    discoverInstructionFiles(
        targetDir: string,
        onDiagnostic?: InstructionDiscoveryDiagnosticSink,
    ): Promise<DiscoveredInstructionFile[]>;
}

/**
 * Port for discovering mandatory feedback loop commands.
 */
export interface FeedbackLoopCommandsGateway {
    getMandatoryCommands(targetDir: string): Promise<string[]>;
}

/**
 * A single import-expansion failure attributed to an importer token.
 * Port DTO — adapters convert expander byte ranges into 1-based line/column.
 */
export interface ClaudeImportExpansionDiagnostic {
    readonly ruleId: string;
    readonly message: string;
    /** Absolute path of the physical importer file */
    readonly filePath: string;
    readonly line: number;
    readonly column?: number;
    readonly endLine?: number;
    readonly endColumn?: number;
}

/**
 * Expanded Claude instruction content for one entrypoint after verified `@` imports.
 * Port type — concrete expansion lives behind an adapter.
 */
export interface EffectiveClaudeInstructionDocument {
    readonly content: string;
    /** Absolute path of the expanded Claude entrypoint */
    readonly effectiveRoot: string;
    /** Absolute paths of successfully resolved import targets (first-seen order) */
    readonly resolvedImports: readonly string[];
    /** Import-resolution failures with importer-token provenance */
    readonly expansionDiagnostics: readonly ClaudeImportExpansionDiagnostic[];
}

/**
 * Port for expanding Claude Code `@path` imports into an ordered effective document.
 * Only invoked for discovered `claude-md` entrypoints.
 */
export interface ClaudeInstructionImportExpander {
    expandClaudeEntrypoint(input: {
        readonly repoRoot: string;
        readonly absoluteFilePath: string;
    }): Promise<EffectiveClaudeInstructionDocument>;
}

/** Maximum number of raw heading pattern entries accepted before deduplication. */
const MAX_RAW_HEADING_PATTERNS = 1000;

/** Maximum number of heading patterns accepted in a single execute() call. */
const MAX_HEADING_PATTERNS = 50;

/** Maximum character length for a single heading pattern. */
const MAX_PATTERN_LENGTH = 200;

/**
 * Lowercase-keyed lookup built once from HEADING_PATTERN_DESCRIPTIONS.
 * Enables description lookup regardless of the casing callers supply for patterns.
 */
const HEADING_DESCRIPTIONS_BY_LOWER: ReadonlyMap<string, string> = new Map(
    Array.from(HEADING_PATTERN_DESCRIPTIONS, ([k, v]) => [k.toLowerCase(), v]),
);

/**
 * Input for the analyze instruction quality use case.
 */
const AnalyzeInstructionQualityInputSchema = z.object({
    targetDir: z.string().min(1, "Target directory is required"),
    headingPatterns: z
        .array(z.string().max(MAX_PATTERN_LENGTH * 2))
        .max(MAX_RAW_HEADING_PATTERNS)
        .optional(),
    proximityWindow: z.number().int().positive().optional(),
});

export type AnalyzeInstructionQualityInput = z.infer<
    typeof AnalyzeInstructionQualityInputSchema
>;

/**
 * Output from the analyze instruction quality use case.
 */
export interface AnalyzeInstructionQualityOutput {
    result: InstructionQualityResult;
    diagnostics: LintDiagnostic[];
}

/** Per-file analysis for a single command */
interface CommandFileAnalysis {
    structuralContext: number;
    executionClarity: number;
    loopCompleteness: number;
    sourceFile: string;
}

/**
 * Use case for analyzing instruction quality.
 */
export class AnalyzeInstructionQualityUseCase {
    constructor(
        private readonly discoveryGateway: InstructionFileDiscoveryGateway,
        private readonly astGateway: MarkdownAstGateway,
        private readonly commandsGateway: FeedbackLoopCommandsGateway,
        private readonly claudeImportExpander?: ClaudeInstructionImportExpander,
    ) {}

    /**
     * Returns true if the given heading-pattern string contains any characters
     * that could cause terminal injection or garbled output when the pattern
     * is embedded in a diagnostic message.
     *
     * Rejects: ASCII C0 (0x00–0x1F), DEL (0x7F), C1 (0x80–0x9F), **lone**
     * Unicode surrogates (U+D800–U+DFFF — but valid surrogate pairs like emoji
     * are accepted), line/paragraph separators (U+2028–U+2029), and bidi
     * override characters (U+202A–U+202E, U+2066–U+2069).
     */
    private static patternHasControlCharacters(value: string): boolean {
        for (let i = 0; i < value.length; i++) {
            const code = value.charCodeAt(i);
            if (code <= 0x1f) return true;
            if (code === 0x7f) return true;
            if (code >= 0x80 && code <= 0x9f) return true;
            // Detect lone surrogates only; valid surrogate pairs (e.g., emoji)
            // should be accepted. A high surrogate (0xD800–0xDBFF) is lone if
            // it is not immediately followed by a low surrogate (0xDC00–0xDFFF).
            if (code >= 0xd800 && code <= 0xdbff) {
                const next = value.charCodeAt(i + 1);
                if (next >= 0xdc00 && next <= 0xdfff) {
                    i++; // valid pair — skip the low surrogate
                } else {
                    return true; // lone high surrogate
                }
            } else if (code >= 0xdc00 && code <= 0xdfff) {
                return true; // lone low surrogate
            }
            if (code === 0x2028 || code === 0x2029) return true;
            if (code >= 0x202a && code <= 0x202e) return true;
            if (code >= 0x2066 && code <= 0x2069) return true;
        }
        return false;
    }

    /**
     * Serializes a heading pattern for safe inclusion in error messages.
     * Produces a quoted, unambiguous representation by:
     *   - Escaping `"` as `\"` and `\` as `\\` within printable ASCII (0x20–0x7E)
     *   - Escaping every code unit outside that range to `\uXXXX`
     *
     * The \uXXXX escaping prevents terminal injection via bidi override
     * characters and other non-printable code points that JSON.stringify does
     * not escape.
     */
    private static serializePatternForError(value: string): string {
        let result = '"';
        for (let i = 0; i < value.length; i++) {
            const code = value.charCodeAt(i);
            if (code >= 0x20 && code <= 0x7e) {
                if (code === 0x22) {
                    result += '\\"';
                } else if (code === 0x5c) {
                    result += "\\\\";
                } else {
                    result += value[i];
                }
            } else {
                result += `\\u${code.toString(16).padStart(4, "0")}`;
            }
        }
        return `${result}"`;
    }

    async execute(
        input: AnalyzeInstructionQualityInput,
    ): Promise<AnalyzeInstructionQualityOutput> {
        let parsed: AnalyzeInstructionQualityInput;
        try {
            parsed = AnalyzeInstructionQualityInputSchema.parse(input);
        } catch (error: unknown) {
            if (error instanceof z.ZodError) {
                throw new Error(
                    error.issues[0]?.message ??
                        "Validation failed: unable to parse error details",
                );
            }
            throw error;
        }

        const seenLower = new Set<string>();
        const headingPatterns: string[] = [];

        for (const raw of parsed.headingPatterns ?? [
            ...DEFAULT_STRUCTURAL_HEADING_PATTERNS,
        ]) {
            // Validate BEFORE trim() — U+2028/U+2029 are JavaScript whitespace
            // and would be silently stripped by trim(), bypassing the check.
            // Filter before transform.
            if (
                AnalyzeInstructionQualityUseCase.patternHasControlCharacters(
                    raw,
                )
            ) {
                throw new Error(
                    `headingPatterns must not contain control characters, bidi override characters, or lone surrogate code points: ${AnalyzeInstructionQualityUseCase.serializePatternForError(raw)}`,
                );
            }
            const trimmed = raw.trim();
            if (trimmed.length === 0) {
                throw new Error(
                    "headingPatterns must not contain empty or whitespace-only entries",
                );
            }
            if (trimmed.length > MAX_PATTERN_LENGTH) {
                throw new Error(
                    `headingPatterns entries must not exceed ${MAX_PATTERN_LENGTH} characters`,
                );
            }
            const lower = trimmed.toLowerCase();
            if (!seenLower.has(lower)) {
                seenLower.add(lower);
                if (seenLower.size > MAX_HEADING_PATTERNS) {
                    throw new Error(
                        `headingPatterns must contain at most ${MAX_HEADING_PATTERNS} unique entries (case-insensitive)`,
                    );
                }
                headingPatterns.push(trimmed);
            }
        }

        const proximityWindow = parsed.proximityWindow ?? 3;

        const discoveryReports: InstructionDiscoveryDiagnostic[] = [];
        const discoveredFiles =
            await this.discoveryGateway.discoverInstructionFiles(
                parsed.targetDir,
                (report) => discoveryReports.push(report),
            );
        const discoveryDiagnostics = discoveryReports.map((report) =>
            toDiscoveryLintDiagnostic(parsed.targetDir, report),
        );

        const mandatoryCommands =
            await this.commandsGateway.getMandatoryCommands(parsed.targetDir);

        if (discoveredFiles.length === 0) {
            return {
                result: {
                    discoveredFiles: [],
                    commandScores: [],
                    overallQualityScore: 0,
                    suggestions: [
                        {
                            message:
                                "No agent instruction files found. Supported formats: .github/copilot-instructions.md, .github/instructions/**/*.instructions.md, .github/agents/*.md, AGENTS.md, AGENTS.override.md, CLAUDE.md, CLAUDE.local.md, GEMINI.md, .claude/CLAUDE.md, .claude/AGENTS.md, .claude/rules/**/*.md, and CLAUDE.md, CLAUDE.local.md, AGENTS.md or AGENTS.override.md in any subdirectory",
                        },
                    ],
                    parsingErrors: [],
                },
                diagnostics: discoveryDiagnostics,
            };
        }

        // Analyze each file (Claude entrypoints use effective import-expanded content)
        const fileStructures = new Map<string, MarkdownStructure>();
        const parsingErrors: ParsingError[] = [];
        const importDiagnostics: LintDiagnostic[] = [];
        const effectiveDocuments: EffectiveInstructionDocumentProvenance[] = [];
        for (const file of discoveredFiles) {
            try {
                const resolved = await this.resolveAnalysisStructure(
                    file,
                    parsed.targetDir,
                );
                fileStructures.set(file.filePath, resolved.structure);
                importDiagnostics.push(...resolved.importDiagnostics);
                if (resolved.provenance !== undefined) {
                    effectiveDocuments.push(resolved.provenance);
                }
            } catch (error) {
                const errorMessage =
                    error instanceof Error
                        ? error.message
                        : "Unknown parsing error";
                parsingErrors.push({
                    filePath: file.filePath,
                    error: errorMessage,
                });
            }
        }

        // Sort parsing errors for deterministic output
        parsingErrors.sort((a, b) =>
            a.filePath < b.filePath ? -1 : a.filePath > b.filePath ? 1 : 0,
        );

        // Score each mandatory command across all files
        const commandScores: CommandQualityScores[] = [];
        const diagnostics: LintDiagnostic[] = [...discoveryDiagnostics];

        // Emit diagnostics for parsing errors
        for (const pe of parsingErrors) {
            diagnostics.push({
                filePath: pe.filePath,
                line: 1,
                severity: "warning",
                message: `Failed to parse file: ${pe.error}`,
                ruleId: "instruction/parse-error",
                target: "instruction",
            });
        }

        // Import-expansion failures (stable ruleIds, importer-token provenance)
        diagnostics.push(
            ...AnalyzeInstructionQualityUseCase.withoutRepeats(
                importDiagnostics,
            ),
        );

        // Check each successfully parsed file for missing structural headings
        const sortedFilePaths = Array.from(fileStructures.keys()).sort(
            (a, b) => (a < b ? -1 : a > b ? 1 : 0),
        );
        for (const filePath of sortedFilePaths) {
            const structure = fileStructures.get(filePath);
            if (!structure) {
                continue;
            }
            const missingDiagnostics = this.checkMissingHeadings(
                filePath,
                structure,
                headingPatterns,
            );
            diagnostics.push(...missingDiagnostics);
        }

        for (const command of mandatoryCommands) {
            const bestAnalysis = this.findBestScore(
                command,
                discoveredFiles,
                fileStructures,
                headingPatterns,
                proximityWindow,
                diagnostics,
            );

            if (bestAnalysis) {
                const composite =
                    Math.round(
                        ((bestAnalysis.structuralContext +
                            bestAnalysis.executionClarity +
                            bestAnalysis.loopCompleteness) /
                            3) *
                            100,
                    ) / 100;

                commandScores.push({
                    commandName: command,
                    structuralContext: bestAnalysis.structuralContext,
                    executionClarity: bestAnalysis.executionClarity,
                    loopCompleteness: bestAnalysis.loopCompleteness,
                    compositeScore: composite,
                    bestSourceFile: bestAnalysis.sourceFile,
                });
            } else {
                commandScores.push({
                    commandName: command,
                    structuralContext: 0,
                    executionClarity: 0,
                    loopCompleteness: 0,
                    compositeScore: 0,
                    bestSourceFile: "",
                });
            }
        }

        // Overall quality score
        const overallQualityScore =
            commandScores.length > 0
                ? Math.round(
                      (commandScores.reduce(
                          (sum, s) => sum + s.compositeScore,
                          0,
                      ) /
                          commandScores.length) *
                          100,
                  )
                : 0;

        // Generate suggestions
        const suggestions = this.generateSuggestions(commandScores);

        if (parsingErrors.length > 0) {
            const skippedFiles = parsingErrors
                .map((pe) => pe.filePath)
                .join(", ");
            suggestions.push({
                message: `${parsingErrors.length} file(s) could not be parsed and were skipped: ${skippedFiles}. Analysis may be incomplete.`,
                ruleId: "instruction/parse-error",
            });
        }

        const result: InstructionQualityResult = {
            discoveredFiles,
            commandScores,
            overallQualityScore,
            suggestions,
            parsingErrors,
            ...(effectiveDocuments.length > 0 ? { effectiveDocuments } : {}),
        };

        return {
            result,
            diagnostics,
        };
    }

    /**
     * Resolves the Markdown structure used for content-sensitive rules on one
     * discovered entrypoint. Claude entrypoints expand verified `@` imports when
     * an expander is injected; all other formats parse the physical file only.
     */
    private async resolveAnalysisStructure(
        file: DiscoveredInstructionFile,
        targetDir: string,
    ): Promise<{
        structure: MarkdownStructure;
        importDiagnostics: LintDiagnostic[];
        provenance?: EffectiveInstructionDocumentProvenance;
    }> {
        if (
            file.format === "claude-md" &&
            this.claudeImportExpander !== undefined
        ) {
            const effective =
                await this.claudeImportExpander.expandClaudeEntrypoint({
                    repoRoot: targetDir,
                    absoluteFilePath: file.contentPath ?? file.filePath,
                });
            const importDiagnostics = effective.expansionDiagnostics.map(
                (diagnostic) =>
                    AnalyzeInstructionQualityUseCase.toImportLintDiagnostic(
                        diagnostic,
                    ),
            );
            importDiagnostics.sort(
                AnalyzeInstructionQualityUseCase.compareImportDiagnostics,
            );
            return {
                structure: this.astGateway.parseContent(effective.content),
                importDiagnostics,
                provenance: {
                    effectiveRoot: effective.effectiveRoot,
                    resolvedImports: effective.resolvedImports,
                },
            };
        }

        return {
            structure: await this.astGateway.parseFile(
                file.contentPath ?? file.filePath,
            ),
            importDiagnostics: [],
        };
    }

    private static toImportLintDiagnostic(
        diagnostic: ClaudeImportExpansionDiagnostic,
    ): LintDiagnostic {
        return {
            filePath: diagnostic.filePath,
            line: diagnostic.line,
            column: diagnostic.column,
            endLine: diagnostic.endLine,
            endColumn: diagnostic.endColumn,
            severity: "warning",
            message: diagnostic.message,
            ruleId: diagnostic.ruleId,
            target: "instruction",
        };
    }

    /**
     * An imported file that several import paths or several entrypoints reach
     * is expanded once per path, so the same failure at the same place in it
     * is found more than once. Keeps the first of each.
     */
    private static withoutRepeats(
        diagnostics: readonly LintDiagnostic[],
    ): LintDiagnostic[] {
        const seen = new Set<string>();
        return diagnostics.filter((diagnostic) => {
            const identity = JSON.stringify([
                diagnostic.ruleId,
                diagnostic.filePath,
                diagnostic.line,
                diagnostic.column,
                diagnostic.message,
            ]);
            if (seen.has(identity)) {
                return false;
            }
            seen.add(identity);
            return true;
        });
    }

    private static compareImportDiagnostics(
        a: LintDiagnostic,
        b: LintDiagnostic,
    ): number {
        if (a.filePath !== b.filePath) {
            return a.filePath < b.filePath ? -1 : 1;
        }
        if (a.line !== b.line) {
            return a.line - b.line;
        }
        const aCol = a.column ?? 0;
        const bCol = b.column ?? 0;
        if (aCol !== bCol) {
            return aCol - bCol;
        }
        const aRule = a.ruleId ?? "";
        const bRule = b.ruleId ?? "";
        return aRule < bRule ? -1 : aRule > bRule ? 1 : 0;
    }

    private findBestScore(
        command: string,
        discoveredFiles: readonly DiscoveredInstructionFile[],
        fileStructures: Map<string, MarkdownStructure>,
        headingPatterns: string[],
        proximityWindow: number,
        diagnostics: LintDiagnostic[],
    ): CommandFileAnalysis | null {
        let bestAnalysis: CommandFileAnalysis | null = null;
        let bestComposite = -1;

        for (const file of discoveredFiles) {
            const structure = fileStructures.get(file.filePath);
            if (!structure) {
                continue;
            }

            const analysis = this.analyzeCommandInFile(
                command,
                file,
                structure,
                headingPatterns,
                proximityWindow,
                diagnostics,
            );

            if (!analysis) {
                continue;
            }

            const composite =
                analysis.structuralContext +
                analysis.executionClarity +
                analysis.loopCompleteness;

            if (composite > bestComposite) {
                bestComposite = composite;
                bestAnalysis = analysis;
            }
        }

        return bestAnalysis;
    }

    private analyzeCommandInFile(
        command: string,
        file: DiscoveredInstructionFile,
        structure: MarkdownStructure,
        headingPatterns: string[],
        proximityWindow: number,
        diagnostics: LintDiagnostic[],
    ): CommandFileAnalysis | null {
        // Check if command appears in the file at all
        const inCodeBlock = this.isCommandInCodeBlock(command, structure);
        const inInlineCode = this.isCommandInInlineCode(command, structure);
        const inPlainText = this.isCommandInPlainText(command, structure);

        if (!inCodeBlock && !inInlineCode && !inPlainText) {
            return null;
        }

        // Execution clarity: 1 if in code block or inline code, 0 otherwise
        const executionClarity = inCodeBlock || inInlineCode ? 1 : 0;

        if (executionClarity === 0) {
            diagnostics.push({
                filePath: file.filePath,
                line: 1,
                severity: "warning",
                message: `Command '${command}' appears only in prose, not in a code block`,
                ruleId: "instruction/command-not-in-code-block",
                target: "instruction",
            });
        }

        // Structural context: 1 if under a matched heading, 0 otherwise
        const structuralContext = this.isCommandUnderMatchedHeading(
            command,
            structure,
            headingPatterns,
        )
            ? 1
            : 0;

        if (structuralContext === 0) {
            diagnostics.push({
                filePath: file.filePath,
                line: 1,
                severity: "warning",
                message: `Command '${command}' is not under a dedicated feedback loop section`,
                ruleId: "instruction/command-outside-section",
                target: "instruction",
            });
        }

        // Loop completeness: only check if in a fenced code block
        let loopCompleteness = 0;
        if (inCodeBlock) {
            loopCompleteness = this.hasConditionalKeywordsNearCommand(
                command,
                structure,
                proximityWindow,
            )
                ? 1
                : 0;

            if (loopCompleteness === 0) {
                diagnostics.push({
                    filePath: file.filePath,
                    line: 1,
                    severity: "warning",
                    message: `Command '${command}' has no error handling guidance following its code block`,
                    ruleId: "instruction/missing-error-handling",
                    target: "instruction",
                });
            }
        } else if (inInlineCode) {
            diagnostics.push({
                filePath: file.filePath,
                line: 1,
                severity: "warning",
                message: `Command '${command}' appears in inline code but not in a fenced code block; cannot assess error handling`,
                ruleId: "instruction/missing-error-handling",
                target: "instruction",
            });
        } else {
            diagnostics.push({
                filePath: file.filePath,
                line: 1,
                severity: "warning",
                message: `Command '${command}' has no error handling guidance (not in a code block)`,
                ruleId: "instruction/missing-error-handling",
                target: "instruction",
            });
        }

        return {
            structuralContext,
            executionClarity,
            loopCompleteness,
            sourceFile: file.filePath,
        };
    }

    private isCommandInCodeBlock(
        command: string,
        structure: MarkdownStructure,
    ): boolean {
        return structure.codeBlocks.some((block) =>
            block.value.includes(command),
        );
    }

    private isCommandInInlineCode(
        command: string,
        structure: MarkdownStructure,
    ): boolean {
        return structure.inlineCodes.some((code) =>
            code.value.includes(command),
        );
    }

    private isCommandInPlainText(
        command: string,
        structure: MarkdownStructure,
    ): boolean {
        // Check if any heading or paragraph text contains the command
        const fullText = this.extractFullText(structure);
        return fullText.includes(command);
    }

    private extractFullText(structure: MarkdownStructure): string {
        const parts: string[] = [];
        for (const heading of structure.headings) {
            parts.push(heading.text);
        }

        // Extract text from code blocks and inline codes
        for (const block of structure.codeBlocks) {
            parts.push(block.value);
        }
        for (const code of structure.inlineCodes) {
            parts.push(code.value);
        }

        // Use AST to extract paragraph text
        if (structure.ast.children) {
            for (const child of structure.ast.children) {
                this.collectText(child, parts);
            }
        }

        return parts.join(" ");
    }

    private collectText(node: unknown, parts: string[]): void {
        if (!isAstNodeLike(node)) {
            return;
        }
        if (node.type === "text" && typeof node.value === "string") {
            parts.push(node.value);
        }
        if (Array.isArray(node.children)) {
            for (const child of node.children) {
                this.collectText(child, parts);
            }
        }
    }

    private isCommandUnderMatchedHeading(
        command: string,
        structure: MarkdownStructure,
        headingPatterns: string[],
    ): boolean {
        // Find headings that match any pattern
        const matchedHeadingIndices: number[] = [];
        for (let i = 0; i < structure.headings.length; i++) {
            const heading = structure.headings[i];
            const matches = headingPatterns.some((pattern) =>
                heading.text.toLowerCase().includes(pattern.toLowerCase()),
            );
            if (matches) {
                matchedHeadingIndices.push(i);
            }
        }

        if (matchedHeadingIndices.length === 0) {
            return false;
        }

        // Check if any code block containing the command falls under a matched heading
        for (const codeBlock of structure.codeBlocks) {
            if (!codeBlock.value.includes(command)) {
                continue;
            }

            const codeLine = codeBlock.position.line;

            for (const headingIdx of matchedHeadingIndices) {
                const heading = structure.headings[headingIdx];
                const headingLine = heading.position.line;

                if (codeLine <= headingLine) {
                    continue;
                }

                // Find the next heading of equal or higher level
                const nextHeading = structure.headings.find(
                    (h, idx) => idx > headingIdx && h.depth <= heading.depth,
                );

                if (!nextHeading || codeLine < nextHeading.position.line) {
                    return true;
                }
            }
        }

        // Also check inline code and plain text under matched headings
        for (const inlineCode of structure.inlineCodes) {
            if (!inlineCode.value.includes(command)) {
                continue;
            }

            const codeLine = inlineCode.position.line;

            for (const headingIdx of matchedHeadingIndices) {
                const heading = structure.headings[headingIdx];
                const headingLine = heading.position.line;

                if (codeLine <= headingLine) {
                    continue;
                }

                const nextHeading = structure.headings.find(
                    (h, idx) => idx > headingIdx && h.depth <= heading.depth,
                );

                if (!nextHeading || codeLine < nextHeading.position.line) {
                    return true;
                }
            }
        }

        return false;
    }

    private hasConditionalKeywordsNearCommand(
        command: string,
        structure: MarkdownStructure,
        proximityWindow: number,
    ): boolean {
        for (const codeBlock of structure.codeBlocks) {
            if (!codeBlock.value.includes(command)) {
                continue;
            }

            if (
                this.astGateway.findConditionalKeywordsInProximity(
                    structure,
                    codeBlock.nodeIndex,
                    proximityWindow,
                    CONDITIONAL_KEYWORDS,
                )
            ) {
                return true;
            }
        }

        return false;
    }

    /**
     * Emits a warning diagnostic for each heading pattern that is absent from the file.
     * Headings are matched case-insensitively using substring inclusion, matching the
     * same logic used elsewhere in the use case.
     */
    private checkMissingHeadings(
        filePath: string,
        structure: MarkdownStructure,
        headingPatterns: string[],
    ): LintDiagnostic[] {
        // Precondition: `headingPatterns` must already be deduplicated
        // (case-insensitively) and validated. This invariant is enforced by
        // `execute()` before calling this method.
        const diagnostics: LintDiagnostic[] = [];
        const fileHeadingTexts = structure.headings.map((h) =>
            h.text.toLowerCase(),
        );

        for (const pattern of headingPatterns) {
            const patternLower = pattern.toLowerCase();
            const hasHeading = fileHeadingTexts.some((text) => {
                if (!text.includes(patternLower)) {
                    return false;
                }
                // Don't let a heading satisfy a shorter pattern when it also satisfies
                // a longer, more-specific pattern that starts with the shorter one.
                // E.g., a "Validation Suite" heading satisfies "Validation Suite" but
                // should NOT also satisfy "Validation".
                const supersededByMoreSpecific = headingPatterns.some(
                    (other) =>
                        other !== pattern &&
                        other.toLowerCase().startsWith(patternLower) &&
                        text.includes(other.toLowerCase()),
                );
                return !supersededByMoreSpecific;
            });
            if (!hasHeading) {
                const description =
                    HEADING_DESCRIPTIONS_BY_LOWER.get(patternLower) ??
                    "This heading helps guide coding agents through structured workflows.";
                diagnostics.push({
                    filePath,
                    line: 1,
                    severity: "warning",
                    message: `Missing '${pattern}' heading section. ${description}`,
                    ruleId: "instruction/missing-structural-heading",
                    target: "instruction",
                });
            }
        }

        return diagnostics;
    }

    private generateSuggestions(
        commandScores: readonly CommandQualityScores[],
    ): InstructionSuggestion[] {
        const suggestions: InstructionSuggestion[] = [];

        const lowStructural = commandScores.filter(
            (s) => s.structuralContext === 0 && s.bestSourceFile !== "",
        );
        if (lowStructural.length > 0) {
            const names = lowStructural.map((s) => s.commandName).join(", ");
            suggestions.push({
                message: `Commands not under a dedicated section: ${names}. Add a heading like "## Validation" or "## Feedback Loop" above these commands.`,
                ruleId: "instruction/command-outside-section",
            });
        }

        const lowExecution = commandScores.filter(
            (s) => s.executionClarity === 0 && s.bestSourceFile !== "",
        );
        if (lowExecution.length > 0) {
            const names = lowExecution.map((s) => s.commandName).join(", ");
            suggestions.push({
                message: `Commands not in code blocks: ${names}. Document these commands in fenced code blocks for clarity.`,
                ruleId: "instruction/command-not-in-code-block",
            });
        }

        const lowLoop = commandScores.filter(
            (s) =>
                s.loopCompleteness === 0 &&
                s.executionClarity === 1 &&
                s.bestSourceFile !== "",
        );
        if (lowLoop.length > 0) {
            const names = lowLoop.map((s) => s.commandName).join(", ");
            suggestions.push({
                message: `Commands missing error handling guidance: ${names}. Add instructions for what to do if the command fails.`,
                ruleId: "instruction/missing-error-handling",
            });
        }

        const notFound = commandScores.filter((s) => s.bestSourceFile === "");
        if (notFound.length > 0) {
            const names = notFound.map((s) => s.commandName).join(", ");
            suggestions.push({
                message: `Commands not found in any instruction file: ${names}. Document these feedback loop commands in your instruction files.`,
            });
        }

        return suggestions;
    }
}
