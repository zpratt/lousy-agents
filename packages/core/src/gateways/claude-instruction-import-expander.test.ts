import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Chance from "chance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSourcePositionIndex } from "../entities/source-position.js";
import { DEFAULT_MAX_FILE_BYTES } from "../lib/instruction-import-expand.js";
import { createClaudeInstructionImportExpander } from "./claude-instruction-import-expander.js";
import type { BoundedReadOutcome } from "./read-regular-file-no-follow.js";

const chance = new Chance();

describe("createClaudeInstructionImportExpander", () => {
    let repoRoot: string;

    beforeEach(async () => {
        repoRoot = join(
            tmpdir(),
            `claude-import-expander-${chance.hash({ length: 8 })}`,
        );
        await mkdir(repoRoot, { recursive: true });
    });

    afterEach(async () => {
        await rm(repoRoot, { recursive: true, force: true });
    });

    it("should return spliced effective content for a Coach-style wrapper", async () => {
        const claudePath = join(repoRoot, "CLAUDE.md");
        await writeFile(claudePath, "intro\n@./AGENTS.md\n");
        await writeFile(join(repoRoot, "AGENTS.md"), "## Commands\n");

        const expander = createClaudeInstructionImportExpander();
        const result = await expander.expandClaudeEntrypoint({
            repoRoot,
            absoluteFilePath: claudePath,
        });

        expect(result.content).toBe("intro\n## Commands\n\n");
        expect(result.effectiveRoot).toBe(claudePath);
        expect(result.resolvedImports).toEqual([join(repoRoot, "AGENTS.md")]);
        expect(result.expansionDiagnostics).toEqual([]);
    });

    it("should return expansion diagnostics with absolute importer path and line/column", async () => {
        const claudePath = join(repoRoot, "CLAUDE.md");
        await writeFile(claudePath, "intro\n@./missing.md\n");

        const expander = createClaudeInstructionImportExpander();
        const result = await expander.expandClaudeEntrypoint({
            repoRoot,
            absoluteFilePath: claudePath,
        });

        expect(result.expansionDiagnostics).toHaveLength(1);
        expect(result.expansionDiagnostics[0]).toMatchObject({
            ruleId: "instruction/import-unresolved",
            filePath: claudePath,
            line: 2,
            column: 1,
            endLine: 2,
            endColumn: 14,
        });
        expect(result.resolvedImports).toEqual([]);
    });

    it("should reject an absolute path outside the repository root", async () => {
        const expander = createClaudeInstructionImportExpander();

        await expect(
            expander.expandClaudeEntrypoint({
                repoRoot,
                absoluteFilePath: "/tmp/outside.md",
            }),
        ).rejects.toThrow("outside repository root");
    });

    describe("when mapping diagnostics to line and column", () => {
        it("should read the importer through the bounded no-follow reader with the import size cap", async () => {
            const claudePath = join(repoRoot, "CLAUDE.md");
            const content = "intro\n@./missing.md\n";
            await writeFile(claudePath, content);
            const readSource = vi.fn(
                async (): Promise<BoundedReadOutcome> => ({
                    ok: true,
                    content,
                }),
            );
            const expander = createClaudeInstructionImportExpander({
                readSource,
            });

            const result = await expander.expandClaudeEntrypoint({
                repoRoot,
                absoluteFilePath: claudePath,
            });

            expect(readSource).toHaveBeenCalledWith(
                claudePath,
                DEFAULT_MAX_FILE_BYTES,
            );
            expect(result.expansionDiagnostics[0]).toMatchObject({
                ruleId: "instruction/import-unresolved",
                line: 2,
                column: 1,
            });
        });

        it("should fall back to line 1 column 1 instead of throwing when the importer can no longer be read safely", async () => {
            const claudePath = join(repoRoot, "CLAUDE.md");
            await writeFile(claudePath, "intro\n@./missing.md\n");
            const expander = createClaudeInstructionImportExpander({
                readSource: async () => ({ ok: false, reason: "symlink" }),
            });

            const result = await expander.expandClaudeEntrypoint({
                repoRoot,
                absoluteFilePath: claudePath,
            });

            expect(result.expansionDiagnostics).toEqual([
                expect.objectContaining({
                    ruleId: "instruction/import-unresolved",
                    filePath: claudePath,
                    line: 1,
                    column: 1,
                }),
            ]);
        });

        it("should build one position index per importer and answer every diagnostic from it", async () => {
            const claudePath = join(repoRoot, "CLAUDE.md");
            const content = Array.from(
                { length: 40 },
                (_, index) => `@./missing${index}.md\n`,
            ).join("");
            await writeFile(claudePath, content);
            const indexedContents: string[] = [];
            let lookups = 0;
            const expander = createClaudeInstructionImportExpander({
                createPositionIndex: (indexed) => {
                    indexedContents.push(indexed);
                    const index = createSourcePositionIndex(indexed);
                    return (offset) => {
                        lookups += 1;
                        return index(offset);
                    };
                },
            });

            const result = await expander.expandClaudeEntrypoint({
                repoRoot,
                absoluteFilePath: claudePath,
            });

            expect(result.expansionDiagnostics).toHaveLength(40);
            expect(indexedContents).toEqual([content]);
            expect(lookups).toBe(80);
        });

        it("should read each importer once however many diagnostics it has", async () => {
            const claudePath = join(repoRoot, "CLAUDE.md");
            const content = "@./a.md\n@./b.md\n";
            await writeFile(claudePath, content);
            const readSource = vi.fn(
                async (): Promise<BoundedReadOutcome> => ({
                    ok: true,
                    content,
                }),
            );
            const expander = createClaudeInstructionImportExpander({
                readSource,
            });

            const result = await expander.expandClaudeEntrypoint({
                repoRoot,
                absoluteFilePath: claudePath,
            });

            expect(result.expansionDiagnostics).toHaveLength(2);
            expect(readSource).toHaveBeenCalledTimes(1);
        });
    });

    describe("when an @ import sits in the middle of a line", () => {
        async function expand(content: string) {
            const claudePath = join(repoRoot, "CLAUDE.md");
            await writeFile(claudePath, content);
            return createClaudeInstructionImportExpander().expandClaudeEntrypoint(
                { repoRoot, absoluteFilePath: claudePath },
            );
        }

        it("should splice the imported content over the token", async () => {
            const importedText = chance.word({ length: 12 });
            await writeFile(join(repoRoot, "AGENTS.md"), importedText);

            const result = await expand(
                "Follow the shared rules in @AGENTS.md before editing.\n",
            );

            expect(result.content).toBe(
                `Follow the shared rules in ${importedText} before editing.\n`,
            );
            expect(result.resolvedImports).toEqual([
                join(repoRoot, "AGENTS.md"),
            ]);
            expect(result.expansionDiagnostics).toEqual([]);
        });

        it("should report one unresolved import for a missing target that starts with ./", async () => {
            const result = await expand("see @./missing.md here\n");

            expect(
                result.expansionDiagnostics.map(
                    (diagnostic) => diagnostic.ruleId,
                ),
            ).toEqual(["instruction/import-unresolved"]);
        });

        it.each([
            ["../outside.md", "instruction/import-escape"],
            ["~/notes.md", "instruction/import-escape"],
        ])(
            "should report a mid-line @%s as external",
            async (target, ruleId) => {
                const result = await expand(`see @${target} here\n`);

                expect(
                    result.expansionDiagnostics.map(
                        (diagnostic) => diagnostic.ruleId,
                    ),
                ).toEqual([ruleId]);
            },
        );

        it("should report nothing for a prose mention that names a directory", async () => {
            await mkdir(join(repoRoot, "docs"), { recursive: true });

            const result = await expand("Put notes in @docs and move on.\n");

            expect(result.expansionDiagnostics).toEqual([]);
            expect(result.resolvedImports).toEqual([]);
        });

        it("should still report a line-start @docs that names a directory", async () => {
            await mkdir(join(repoRoot, "docs"), { recursive: true });

            const result = await expand("@docs\n");

            expect(
                result.expansionDiagnostics.map(
                    (diagnostic) => diagnostic.ruleId,
                ),
            ).toEqual(["instruction/import-unresolved"]);
        });

        it("should still report a mid-line ./ import that names a directory", async () => {
            await mkdir(join(repoRoot, "docs"), { recursive: true });

            const result = await expand("see @./docs here\n");

            expect(
                result.expansionDiagnostics.map(
                    (diagnostic) => diagnostic.ruleId,
                ),
            ).toEqual(["instruction/import-unresolved"]);
        });

        it("should report nothing for prose mentions that resolve to no file", async () => {
            const result = await expand(
                [
                    "ping @reviewer",
                    "see @types/node",
                    "email a@b.com",
                    "handle @john.doe",
                    "release @v2.0",
                    "Shared rules (@AGENTS.md) apply.",
                    "the @/components alias resolves in Vite",
                    "Read @AGENTS.md, then edit.",
                    "",
                ].join("\n"),
            );

            expect(result.expansionDiagnostics).toEqual([]);
            expect(result.resolvedImports).toEqual([]);
        });
    });
});
