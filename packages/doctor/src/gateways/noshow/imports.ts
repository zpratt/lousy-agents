/** Puts noshow's import and mention findings into doctor's terms. */

import { realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { readTextWithinRoot } from "@lousy-agents/core/gateways/file-system-utils.js";
import {
    type GitIgnoredPaths,
    isGitIgnoredPath,
} from "@lousy-agents/core/gateways/git-ignored-paths.js";
import {
    DEFAULT_MAX_FILE_BYTES,
    normalizeRelativeWithinRoot,
} from "@lousy-agents/core/lib/instruction-import-expand.js";
import { limitConcurrency } from "../../lib/limit-concurrency.js";
import type {
    ImportRule,
    ImportVerdicts,
    JudgedImport,
} from "../../use-cases/import-verdicts.js";
import type { Notice, Report } from "./report.js";

const RULES: ReadonlyMap<string, ImportRule> = new Map([
    ["noshow/malformed-claude-import", "malformed"],
    ["noshow/too-deep-claude-import", "too-deep"],
    ["noshow/shadowed-claude-import", "shadowed"],
    ["noshow/broken-claude-mention", "mention"],
    ["noshow/unread-claude-import", "unread"],
    ["noshow/external-claude-import", "external"],
]);

/** The `@` token that starts at a 1-based byte column of a line. */
function tokenAt(line: string, column: number): string | undefined {
    const from = Buffer.from(line)
        .subarray(column - 1)
        .toString();
    const token = /^@((?:\\ |[^\s])+)/.exec(from)?.[1];
    return token?.replace(/#.*$/, "").replace(/[.,;:!?)]+$/, "");
}

const CONCURRENT_READS = 16;

/**
 * The imports notices place outside the repository, read from their files.
 * Each file is read and split once, since a repository can hold thousands of
 * such imports in one file.
 */
export async function outsideImports(
    notices: readonly Notice[],
    scan: {
        readonly rootReal: string;
        readonly ignored: GitIgnoredPaths;
        readonly read?: (path: string) => Promise<string>;
    },
): Promise<ImportVerdicts["judged"]> {
    const read =
        scan.read ??
        ((path: string) =>
            readTextWithinRoot(scan.rootReal, path, DEFAULT_MAX_FILE_BYTES));
    const byFile = new Map<string, Notice[]>();
    for (const notice of notices) {
        if (
            notice.code === "import-outside-root" &&
            !isGitIgnoredPath(scan.ignored, notice.path)
        ) {
            const own = byFile.get(notice.path);
            if (own) {
                own.push(notice);
            } else {
                byFile.set(notice.path, [notice]);
            }
        }
    }
    const limited = limitConcurrency(CONCURRENT_READS);
    const found = [...byFile].map(([path, own]) =>
        limited(async () => {
            const lines = (await read(path).catch(() => "")).split("\n");
            return own.flatMap(({ detail }): JudgedImport[] => {
                const line = detail?.line ?? 0;
                const subject = tokenAt(
                    lines[line - 1] ?? "",
                    detail?.column ?? 1,
                );
                return subject === undefined
                    ? []
                    : [
                          {
                              rule: "outside-notice",
                              blocking: false,
                              places: [{ path, line }],
                              placesLeftOut: 0,
                              written: `@${subject}`,
                              subject,
                              problem: "",
                              remediation: "",
                          },
                      ];
            });
        }),
    );
    return (await Promise.all(found)).flat();
}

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
): Promise<ImportVerdicts["judged"]> {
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
