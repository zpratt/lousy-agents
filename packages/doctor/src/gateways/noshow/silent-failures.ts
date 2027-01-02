/** Where doctor's own parser finds a broken import that noshow may leave unsaid. */

import { posix, resolve } from "node:path";
import { readTextWithinRoot } from "@lousy-agents/core/gateways/file-system-utils.js";
import { DEFAULT_MAX_FILE_BYTES } from "@lousy-agents/core/lib/instruction-import-expand.js";
import type { InventoryRecord } from "../../entities/edge-types.js";
import { limitConcurrency } from "../../lib/limit-concurrency.js";
import { COMMAND_OR_SKILL } from "../../use-cases/import-judged.js";
import type { SilentFailure } from "../../use-cases/import-verdicts.js";
import type { ClassifyTarget } from "../edge-resolution.js";

// biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code's variable
const SKILL_FOLDER = "${CLAUDE_SKILL_DIR}";
const LINE_NUMBER = /(:\d+)+$/;
const AT_TOKEN = /@(?:\\ |[^\s])+/g;
const CONCURRENT_READS = 16;

/** Whether Claude Code finds nothing for a mention, which it reads from the root. */
async function absentFromRoot(
    from: string,
    target: string,
    scan: { readonly absRoot: string; readonly classifyTarget: ClassifyTarget },
): Promise<boolean> {
    // doctor resolved the mention from the file's folder; undo that.
    const folder = posix.dirname(from);
    const mention = posix.relative(folder, target);
    const written = mention.replace(SKILL_FOLDER, folder);
    if (written.startsWith("..")) {
        return false;
    }
    const found = await scan.classifyTarget(resolve(scan.absRoot, written));
    return !found.ok && found.status === "unresolved";
}

function placeOf(text: string, target: string) {
    const name = posix.basename(target);
    for (const [index, line] of text.split("\n").entries()) {
        const written = line.match(AT_TOKEN)?.find((at) => at.includes(name));
        if (written !== undefined) {
            return { line: index + 1, written };
        }
    }
    return { line: undefined, written: `@${target}` };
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
                const kept: string[] = [];
                for (const { target } of failing) {
                    if (
                        LINE_NUMBER.test(target) ||
                        (COMMAND_OR_SKILL.test(record.path) &&
                            (await absentFromRoot(record.path, target, scan)))
                    ) {
                        kept.push(target);
                    }
                }
                if (kept.length === 0) {
                    return [];
                }
                const text = await readTextWithinRoot(
                    scan.rootReal,
                    record.path,
                    DEFAULT_MAX_FILE_BYTES,
                ).catch(() => "");
                return kept.map(
                    (target): SilentFailure => ({
                        path: record.path,
                        target,
                        endsInLineNumber: LINE_NUMBER.test(target),
                        ...placeOf(text, target),
                    }),
                );
            }),
        );
    return (await Promise.all(found)).flat();
}
