/** Where doctor's own parser finds a broken import that noshow may leave unsaid. */

import { posix, resolve } from "node:path";
import { readTextWithinRoot } from "@lousy-agents/core/gateways/file-system-utils.js";
import {
    DEFAULT_MAX_FILE_BYTES,
    findImportTokens,
    normalizeRelativeWithinRoot,
} from "@lousy-agents/core/lib/instruction-import-expand.js";
import type { InventoryRecord } from "../../entities/edge-types.js";
import { limitConcurrency } from "../../lib/limit-concurrency.js";
import { COMMAND_OR_SKILL } from "../../use-cases/import-judged.js";
import type { SilentFailure } from "../../use-cases/import-verdicts.js";
import type { ClassifyTarget } from "../edge-resolution.js";

// biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code's variable
const SKILL_FOLDER = "${CLAUDE_SKILL_DIR}";
// `:12`, `:12-20`, and either with punctuation after it.
const LINE_NUMBER = /:\d+(?:[-\u2013]\d+)?[^\p{L}\p{N}/]*$/u;
const CONCURRENT_READS = 16;
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---/;

interface Written {
    readonly line: number;
    readonly written: string;
    readonly rawTarget: string;
}

/** Where each target is first written, keyed as doctor's edges name it. */
function indexImports(from: string, text: string): Map<string, Written> {
    const index = new Map<string, Written>();
    let line = 1;
    let read = 0;
    // doctor reads no imports in frontmatter.
    const body = FRONTMATTER.exec(text)?.[0].length ?? 0;
    for (const { start, end, rawTarget } of findImportTokens(text)) {
        for (; read < start; read += 1) {
            if (text[read] === "\n") {
                line += 1;
            }
        }
        const target = normalizeRelativeWithinRoot(from, rawTarget);
        if (start >= body && target.ok && !index.has(target.relativePath)) {
            const written = text.slice(start, end);
            index.set(target.relativePath, { line, written, rawTarget });
        }
    }
    return index;
}

/** Whether Claude Code finds nothing for a mention, which it reads from the root. */
async function absentFromRoot(
    from: string,
    rawTarget: string,
    scan: { readonly absRoot: string; readonly classifyTarget: ClassifyTarget },
): Promise<boolean> {
    const written = posix.normalize(
        rawTarget.replace(/#.*/, "").replace(SKILL_FOLDER, posix.dirname(from)),
    );
    if (written.startsWith("..")) {
        return false;
    }
    const found = await scan.classifyTarget(resolve(scan.absRoot, written));
    return !found.ok && found.status === "unresolved";
}

/**
 * The imports doctor fails today for a reason noshow may keep quiet about: a
 * path ending in a line number, and a command's or skill's mention that is not
 * there from the root, such as one under `node_modules/` or `dist/`.
 */
export async function silentFailures(
    records: readonly InventoryRecord[],
    scan: {
        readonly absRoot: string;
        readonly rootReal: string;
        readonly classifyTarget: ClassifyTarget;
    },
): Promise<SilentFailure[]> {
    const limited = limitConcurrency(CONCURRENT_READS);
    const found = records
        .filter((record) => record.harness === "claude")
        .map((record) =>
            limited(async () => {
                const failing = record.edges.filter(
                    (edge) =>
                        edge.type === "hard-import" &&
                        edge.malformed &&
                        (edge.reason ?? "missing-target") === "missing-target",
                );
                if (failing.length === 0) {
                    return [];
                }
                const text = await readTextWithinRoot(
                    scan.rootReal,
                    record.path,
                    DEFAULT_MAX_FILE_BYTES,
                ).catch(() => "");
                const index = indexImports(record.path, text);
                const kept: SilentFailure[] = [];
                for (const { target } of failing) {
                    const found = index.get(target);
                    const endsInLineNumber = LINE_NUMBER.test(target);
                    if (
                        endsInLineNumber ||
                        (COMMAND_OR_SKILL.test(record.path) &&
                            (await absentFromRoot(
                                record.path,
                                found?.rawTarget ??
                                    posix.relative(
                                        posix.dirname(record.path),
                                        target,
                                    ),
                                scan,
                            )))
                    ) {
                        kept.push({
                            path: record.path,
                            target,
                            endsInLineNumber,
                            line: found?.line,
                            written: found?.written ?? `@${target}`,
                        });
                    }
                }
                return kept;
            }),
        );
    return (await Promise.all(found)).flat();
}
