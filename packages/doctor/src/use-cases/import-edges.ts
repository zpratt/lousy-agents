/** Which `@` edges of the report are broken, where noshow judged the file. */

import type { Edge, InventoryRecord } from "../entities/edge-types.js";
import { fileOf } from "./import-findings.js";
import { checksItself } from "./import-judged.js";
import type { ImportVerdicts, JudgedImport } from "./import-verdicts.js";

const BROKEN_RULES: ReadonlySet<JudgedImport["rule"]> = new Set([
    "malformed",
    "too-deep",
    "shadowed",
    "mention",
]);

function brokenTargets(verdicts: ImportVerdicts) {
    const broken = new Map<string, Set<string>>();
    for (const judged of verdicts.judged) {
        if (!BROKEN_RULES.has(judged.rule) || judged.resolved === undefined) {
            continue;
        }
        for (const { path } of judged.places) {
            const targets = broken.get(path) ?? new Set<string>();
            broken.set(path, targets.add(judged.resolved));
        }
    }
    for (const { path, target } of verdicts.silent ?? []) {
        const targets = broken.get(path) ?? new Set<string>();
        broken.set(path, targets.add(target.replace(/#.*$/, "")));
    }
    return broken;
}

/** An edge as noshow sees it: broken for a missing target, or not at all. */
function flagged(edge: Edge, broken: boolean, judged: boolean): Edge {
    const missing = (edge.reason ?? "missing-target") === "missing-target";
    if (judged && edge.malformed && missing && !broken) {
        const { reason: _, ...rest } = edge;
        return { ...rest, malformed: false };
    }
    return !edge.malformed && broken
        ? { ...edge, malformed: true, reason: "missing-target" }
        : edge;
}

/**
 * Only an edge to a file that is not in the inventory changes, so the
 * direction checks, the archetype and the summary stay doctor's.
 */
export function applyImportVerdicts(
    records: readonly InventoryRecord[],
    verdicts: ImportVerdicts,
): InventoryRecord[] {
    const inventoried = new Set(records.map((record) => record.path));
    const broken = brokenTargets(verdicts);
    return records.map((record) => {
        if (checksItself(record.path, verdicts)) {
            return record;
        }
        const targets = broken.get(record.path) ?? new Set<string>();
        const edges = record.edges.map((edge) =>
            edge.type === "hard-import" && !inventoried.has(fileOf(edge.target))
                ? // Only Claude Code's files can be cleared: noshow does not
                  // read what another harness alone loads.
                  flagged(
                      edge,
                      targets.has(fileOf(edge.target)),
                      record.harness === "claude",
                  )
                : edge,
        );
        const added = [...targets]
            .filter(
                (target) =>
                    !inventoried.has(target) &&
                    !edges.some((edge) => fileOf(edge.target) === target),
            )
            .map(
                (target): Edge => ({
                    type: "hard-import",
                    direction: { from: record.path, to: target },
                    target,
                    malformed: true,
                    reason: "missing-target",
                }),
            );
        return { ...record, edges: [...edges, ...added] };
    });
}
