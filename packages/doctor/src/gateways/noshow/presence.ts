/** Puts noshow's three presence rules into the terms of doctor's criteria. */

import type {
    PresenceVerdict,
    PresenceVerdicts,
} from "../../use-cases/presence.js";
import type { Notice } from "./report.js";

interface PresenceRule {
    readonly criterion: string;
    /** noshow's paths; one ending in "/" names a folder */
    readonly paths: readonly string[];
    /** A path with no "/" is also looked for by its name in any folder */
    readonly anywhere: boolean;
}

const PRESENCE_RULES: readonly PresenceRule[] = [
    {
        criterion: "missing-claude-md",
        paths: [
            "CLAUDE.md",
            "CLAUDE.local.md",
            ".claude/CLAUDE.md",
            ".claude/rules/",
            "AGENTS.md",
        ],
        anywhere: true,
    },
    {
        criterion: "missing-agents-md",
        paths: ["AGENTS.md", "AGENTS.override.md"],
        anywhere: false,
    },
    {
        criterion: "missing-copilot-instructions",
        paths: [".github/copilot-instructions.md"],
        anywhere: false,
    },
];

export const PRESENCE_RULE_IDS: ReadonlySet<string> = new Set(
    PRESENCE_RULES.map((rule) => `noshow/${rule.criterion}`),
);

/** Claude Code loads these when it works in that folder; noshow counts only the root's. */
const NESTED_CLAUDE_RULE = /\/\.claude\/rules\/.+\.md$/;

const TEXT_NAME = /\.(md|mdc|json|ya?ml|toml|txt)$/i;

/** Links noshow does not count, which only a notice names. */
const UNCOUNTED_LINKS: ReadonlySet<string> = new Set([
    "symlink-dangling",
    "symlink-cycle",
]);

function isBelow(path: string, folder: string): boolean {
    return path.startsWith(`${folder}/`);
}

/** Whether what the notice is about may be, or hold, a file the rule looks for. */
function hides(notice: Notice, rule: PresenceRule): boolean {
    const isIgnoreFile = /(^|\/)\.gitignore$/.test(notice.path);
    const at = isIgnoreFile
        ? notice.path.slice(0, Math.max(0, notice.path.lastIndexOf("/"))) || "."
        : notice.path;
    const mayBeFolder =
        isIgnoreFile ||
        notice.code === "unreadable-directory" ||
        (notice.code !== "unreadable-file" && !TEXT_NAME.test(at));
    return (
        at === "." ||
        rule.paths.some((wanted) => {
            const folder = wanted.replace(/\/$/, "");
            const holdsFiles = folder !== wanted;
            if (
                folder === at ||
                (holdsFiles && isBelow(at, folder)) ||
                isBelow(folder, at)
            ) {
                return true;
            }
            return (
                rule.anywhere &&
                (mayBeFolder || at.slice(at.lastIndexOf("/") + 1) === wanted)
            );
        })
    );
}

/** Whether a file is one of the rule's paths or lies below one of its folders. */
function isOneOf(file: string, rule: PresenceRule): boolean {
    return rule.paths.some(
        (wanted) =>
            file === wanted ||
            (wanted.endsWith("/") && file.startsWith(wanted)) ||
            (rule.anywhere &&
                !wanted.includes("/") &&
                file.endsWith(`/${wanted}`)),
    );
}

export function presenceVerdicts(input: {
    /** The files noshow walked, ignored ones left out */
    readonly files: readonly string[];
    /** The same at any depth, where nested rules may lie */
    readonly everyFile: readonly string[];
    readonly brokenRules: ReadonlySet<string>;
    /** Notices that stop no run, of the run that read the whole tree */
    readonly notices: readonly Notice[];
}): PresenceVerdicts {
    const unseen = input.notices.filter(
        (notice) => notice.incomplete || UNCOUNTED_LINKS.has(notice.code),
    );
    const hasNestedRule = input.everyFile.some((file) =>
        NESTED_CLAUDE_RULE.test(file),
    );
    const verdict = (rule: PresenceRule): PresenceVerdict => {
        if (rule.criterion === "missing-claude-md" && hasNestedRule) {
            return "present";
        }
        if (input.brokenRules.has(`noshow/${rule.criterion}`)) {
            return "missing";
        }
        if (unseen.some((notice) => hides(notice, rule))) {
            return "undecided";
        }
        return input.files.some((file) => isOneOf(file, rule))
            ? "present"
            : "not-in-use";
    };
    return new Map(
        PRESENCE_RULES.map((rule) => [rule.criterion, verdict(rule)]),
    );
}
