/**
 * What doctor does with each notice of a noshow report. The decision rests on
 * the code, the limit and the rule, and never on `Report.complete`.
 */

import type { Notice } from "./report.js";

/** The noshow rules whose results doctor reports. */
export const USED_RULE_IDS: ReadonlySet<string> = new Set([
    "noshow/broken-claude-mention",
    "noshow/external-claude-import",
    "noshow/malformed-claude-import",
    "noshow/missing-agents-md",
    "noshow/missing-claude-md",
    "noshow/missing-copilot-instructions",
    "noshow/shadowed-claude-import",
    "noshow/too-deep-claude-import",
    "noshow/unread-claude-import",
]);

export type NoticeAdvisory =
    | "discovery-limit-reached"
    | "discovery-symlink-skipped"
    | "discovery-unreadable"
    | "excluded-agent-file"
    | "external-claude-import"
    | "instruction-file-unread";

export type NoticeDecision =
    | { readonly action: "ignore" }
    | {
          readonly action: "advisory";
          readonly advisory: NoticeAdvisory;
          readonly path: string;
          readonly line?: number | undefined;
          readonly column?: number | undefined;
          /** noshow may have missed a file doctor's presence rules look for */
          readonly presenceFallback: boolean;
      }
    | {
          readonly action: "exit";
          readonly exitCode: 3;
          readonly path: string;
          readonly cause: string;
          readonly nextStep: string;
          /** Whether the file list or only a noshow check is cut short */
          readonly affects: "files" | "checks";
          /** The one rule that could not finish, if the notice names it */
          readonly rule?: string | undefined;
      };

type Rule = (notice: Notice) => NoticeDecision;

const ignore: Rule = () => ({ action: "ignore" });

function advisory(name: NoticeAdvisory, presenceFallback = false): Rule {
    return ({ path, detail }) => ({
        action: "advisory",
        advisory: name,
        path,
        ...(detail?.line === undefined
            ? {}
            : { line: detail.line, column: detail.column }),
        presenceFallback,
    });
}

const CHECK_CODES: ReadonlySet<string> = new Set([
    "check-failed",
    "harness-behavior-unverified",
]);
const CHECK_LIMITS: ReadonlySet<string> = new Set([
    "max_edges",
    "max_findings_per_rule",
]);

function exit(nextStep: string): Rule {
    return (notice) => {
        const limit = notice.detail?.limit;
        const what = [
            limit === undefined ? notice.code : `limit ${limit}`,
            notice.detail?.rule_id,
            notice.detail?.reason,
        ]
            .filter((part) => part !== undefined)
            .join(", ");
        return {
            ...(notice.detail?.rule_id === undefined
                ? {}
                : { rule: notice.detail.rule_id }),
            action: "exit",
            exitCode: 3,
            path: notice.path,
            cause: `the noshow engine could not finish a check (${what})`,
            nextStep: notice.detail?.fix ?? nextStep,
            affects:
                CHECK_CODES.has(notice.code) || CHECK_LIMITS.has(limit ?? "")
                    ? "checks"
                    : "files",
        };
    };
}

const SCAN_LESS = exit("run doctor on a smaller folder");
const REPORT_IT = exit("report this to the lousy-agents maintainers");
const FIX_SETTINGS = exit("simplify .claude/settings.json");
const SHORTEN_RULE_IMPORTS = exit(
    "shorten the @ import chains of the rules in .claude/rules",
);

/** Doubts that a change to `claudeMdExcludes` settles. */
const SETTINGS_ASSUMPTIONS: ReadonlySet<string> = new Set([
    "claude_excludes_repository_folder",
    "claude_settings_file_accepted",
]);

/** Only a rule doctor reports can lose a result. */
const whenRuleIsUsed: Rule = (notice) =>
    USED_RULE_IDS.has(notice.detail?.rule_id ?? "")
        ? REPORT_IT(notice)
        : ignore(notice);

const LIMIT_RULES: ReadonlyMap<string, Rule> = new Map([
    ["max_depth", SCAN_LESS],
    ["max_entries", SCAN_LESS],
    ["max_link_copies", SCAN_LESS],
    ["max_edges", SCAN_LESS],
    ["max_ignore_steps", SCAN_LESS],
    ["max_ignore_bytes", SCAN_LESS],
    ["max_findings_per_rule", whenRuleIsUsed],
    ["max_file_bytes", advisory("instruction-file-unread")],
    ["max_apply_to_bytes", ignore],
    ["max_rule_paths_bytes", ignore],
    ["max_references", ignore],
]);

const CODE_RULES: ReadonlyMap<string, Rule> = new Map([
    ["cancelled", SCAN_LESS],
    [
        "limit-reached",
        (notice) =>
            (LIMIT_RULES.get(notice.detail?.limit ?? "") ?? REPORT_IT)(notice),
    ],
    [
        "check-failed",
        // With no rule, the failed check is the one of claudeMdExcludes.
        (notice) =>
            notice.detail?.rule_id === undefined
                ? FIX_SETTINGS(notice)
                : whenRuleIsUsed(notice),
    ],
    [
        "harness-behavior-unverified",
        (notice) => {
            if (!notice.incomplete) {
                return ignore(notice);
            }
            if (notice.detail?.assumption === "claude_rule_order") {
                return SHORTEN_RULE_IMPORTS(notice);
            }
            return SETTINGS_ASSUMPTIONS.has(notice.detail?.assumption ?? "")
                ? FIX_SETTINGS(notice)
                : REPORT_IT(notice);
        },
    ],
    // Only a run restricted to some paths gives these two.
    ["path-not-checked", REPORT_IT],
    ["scope-undecided", REPORT_IT],
    ["excluded-agent-file", advisory("excluded-agent-file")],
    ["import-outside-root", advisory("external-claude-import")],
    ["unreadable-file", advisory("instruction-file-unread")],
    ["unreadable-directory", advisory("discovery-unreadable", true)],
    ["symlink-unresolved", advisory("discovery-unreadable", true)],
    ["symlink-outside-root", advisory("discovery-symlink-skipped")],
    ["symlink-dangling", ignore],
    ["symlink-cycle", ignore],
    ["special-file", ignore],
    ["name-not-utf8", ignore],
    ["ignored-agent-file", ignore],
    ["ignore-file-not-applied", ignore],
    ["invalid-utf8", ignore],
    ["frontmatter-unparsed", ignore],
]);

export const NOTICE_CODES: readonly string[] = [...CODE_RULES.keys()];

/** A code the table does not know stops the run. */
export function decideNotice(notice: Notice): NoticeDecision {
    return (CODE_RULES.get(notice.code) ?? REPORT_IT)(notice);
}
