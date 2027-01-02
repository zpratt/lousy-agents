/** Puts noshow's import and mention findings into doctor's terms. */

import { realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import {
    type GitIgnoredPaths,
    isGitIgnoredPath,
} from "@lousy-agents/core/gateways/git-ignored-paths.js";
import { normalizeRelativeWithinRoot } from "@lousy-agents/core/lib/instruction-import-expand.js";
import type {
    ImportRule,
    ImportVerdicts,
    JudgedImport,
} from "../../use-cases/import-verdicts.js";
import type { Report } from "./report.js";

const RULES: ReadonlyMap<string, ImportRule> = new Map([
    ["noshow/malformed-claude-import", "malformed"],
    ["noshow/too-deep-claude-import", "too-deep"],
    ["noshow/shadowed-claude-import", "shadowed"],
    ["noshow/broken-claude-mention", "mention"],
    ["noshow/unread-claude-import", "unread"],
    ["noshow/external-claude-import", "external"],
]);

/**
 * A finding is left out only when Git ignores every place it is about, so one
 * that also concerns a file doctor reads is kept.
 */
export async function importVerdicts(
    findings: Report["findings"],
    scan: {
        readonly absRoot: string;
        readonly rootReal: string;
        readonly ignored: GitIgnoredPaths;
    },
): Promise<ImportVerdicts> {
    const verdicts = findings.map(async (finding) => {
        const rule = RULES.get(finding.rule_id);
        const path = finding.path;
        if (rule === undefined || path === undefined) {
            return [];
        }
        const places = [
            { path, line: finding.range?.start_line },
            ...(finding.related_locations ?? []).map((location) => ({
                path: location.path,
                line: location.range?.start_line,
            })),
        ];
        if (
            places.every((place) => isGitIgnoredPath(scan.ignored, place.path))
        ) {
            return [];
        }
        // Claude Code reads a relative path from the importer's real folder.
        const importer = await realpath(join(scan.absRoot, path)).then(
            (real) => relative(scan.rootReal, real),
            () => path,
        );
        const subject = finding.subject?.text ?? "";
        const target = normalizeRelativeWithinRoot(importer, subject, [
            scan.absRoot,
            scan.rootReal,
        ]);
        const judged: JudgedImport = {
            rule,
            blocking: finding.blocking === true,
            places,
            placesLeftOut: finding.related_locations_left_out ?? 0,
            written: finding.evidence?.text ?? `@${subject}`,
            subject,
            resolved: target.ok ? target.relativePath : undefined,
            problem: finding.problem ?? "",
            remediation: finding.remediation ?? "",
        };
        return [judged];
    });
    return (await Promise.all(verdicts)).flat();
}
