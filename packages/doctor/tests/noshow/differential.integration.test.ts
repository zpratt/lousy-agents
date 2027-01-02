// #1797: import, mention and presence forms, run with the switch off and
// on, with Git's own ignored list. A result may differ only as an entry of the
// approval list in #1775 says, and each row that differs names its entry.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type Run, runDoctorOn } from "./__tests__/run-doctor-on.js";

const engineDirectory = process.env.NOSHOW_ENGINE_DIR;
const engine = join(engineDirectory ?? "", "noshow-scan");

/** How severe each finding is, and whether it fails the run. */
const LEVELS: Readonly<Record<string, string>> = {
    "broken-claude-mention": "high defect",
    "excluded-agent-file": "medium advisory",
    "external-claude-import": "medium advisory",
    "malformed-claude-import": "high defect",
    "missing-agents-md": "high defect",
    "missing-claude-md": "high defect",
    "missing-copilot-instructions": "critical defect",
    "shadowed-claude-import": "high defect",
    "suspect-claude-import": "medium advisory",
    "too-deep-claude-import": "high defect",
    "unread-claude-import": "medium advisory",
};

const Report = z.object({
    findings: z
        .array(
            z.looseObject({
                criterionId: z.string(),
                severity: z.string(),
                classification: z.string(),
            }),
        )
        .default([]),
});

/** Findings whose severity or class is not the one their id always has. */
function misgraded(run: Run): string[] {
    const findings = run.stdout
        ? Report.parse(JSON.parse(run.stdout)).findings
        : [];
    return findings.flatMap(({ criterionId, severity, classification }) => {
        const level = LEVELS[criterionId];
        const seen = `${severity} ${classification}`;
        return level === undefined || level === seen
            ? []
            : [`${criterionId} ${seen}`];
    });
}

/** The exit code and the findings, without wording. */
function results(run: Run) {
    const findings = run.stdout
        ? Report.parse(JSON.parse(run.stdout)).findings
        : [];
    return {
        exit: run.exitCode,
        findings: findings
            .map((finding) => finding.criterionId)
            .filter((id) => id !== "missing-intent-artifact")
            .sort(),
    };
}

function without(all: readonly string[], some: readonly string[]) {
    const left = [...some];
    return all.filter((item) => {
        const at = left.indexOf(item);
        if (at === -1) return true;
        left.splice(at, 1);
        return false;
    });
}

/** "" when the two runs agree, else such as "0>1 +malformed-claude-import". */
function difference(off: Run, on: Run): string {
    const a = results(off);
    const b = results(on);
    return [
        ...(a.exit === b.exit ? [] : [`${a.exit}>${b.exit}`]),
        ...without(b.findings, a.findings).map((id) => `+${id}`),
        ...without(a.findings, b.findings).map((id) => `-${id}`),
    ].join(" ");
}

const NOTES = "# Notes\n";
const md = (text: string) => ({ "CLAUDE.md": `${text}\n` });
const command = (text: string) => ({
    "CLAUDE.md": NOTES,
    ".claude/commands/c.md": `${text}\n`,
});
const skill = (text: string) => ({
    "CLAUDE.md": NOTES,
    ".claude/skills/k/SKILL.md": `---\nname: k\ndescription: K.\n---\n${text}\n`,
});

const FAILS = "0>1 +malformed-claude-import";
const PASSES = "1>0 -malformed-claude-import";
const ADVISES = "+suspect-claude-import";
const EXCLUDED = "1>0 +excluded-agent-file -malformed-claude-import";
const DEMOTED = "1>0 +suspect-claude-import -malformed-claude-import";

interface Form {
    readonly form: string;
    /** The approval list's entry; none where the runs must agree */
    readonly entry?: string;
    readonly differs?: string;
    readonly files: Record<string, string>;
    readonly links?: Record<string, string>;
    readonly hardLinks?: Record<string, string>;
    readonly dangling?: string[];
}

const same = (form: string, files: Record<string, string>): Form => ({
    form,
    files,
});
const listed = (
    entry: string,
    form: string,
    differs: string,
    files: Record<string, string>,
    more: Partial<Form> = {},
): Form => ({ form, entry, differs, files, ...more });

const IMPORT_FORMS: readonly Form[] = [
    listed(
        "C2",
        "a hard-linked imported file with a missing import",
        "0>1 +malformed-claude-import -unread-claude-import",
        { ...md("@docs/h.md"), "docs/h.md": "@missing.md\n" },
        { hardLinks: { "docs/second.md": "docs/h.md" } },
    ),
    listed(
        "C2",
        "a link that loops",
        "0>1 +malformed-claude-import -unread-claude-import",
        md("@loop-a.md"),
        {
            links: { "loop-a.md": "loop-b.md", "loop-b.md": "loop-a.md" },
            dangling: ["loop-a.md", "loop-b.md"],
        },
    ),
    listed(
        "C11",
        "a hard-linked import that is there",
        "-unread-claude-import",
        { ...md("@docs/h.md"), "docs/h.md": NOTES },
        { hardLinks: { "docs/second.md": "docs/h.md" } },
    ),
    same("a missing import at the line start", md("@gone.md")),
    same("a missing path with an escaped space", md("@my\\ file.md")),
    same("an import that is there", { ...md("@a.md"), "a.md": NOTES }),
    same("an @ in a code fence", md("```\n@gone.md\n```")),
    same("an @ in a code span", md("`@gone.md`")),
    same("a scoped package name", md("@types/node")),
    same("an e-mail address", md("me@example.com")),
    same("a missing import in a rule", { ".claude/rules/r.md": "@gone.md\n" }),
    same("a missing import in CLAUDE.local.md", {
        ...md(NOTES),
        "CLAUDE.local.md": "@gone.md\n",
    }),
    same("a missing import in AGENTS.md beside CLAUDE.md", {
        ...md(NOTES),
        "AGENTS.md": "@gone.md\n",
    }),
    same("a missing import in a git-ignored file", {
        ...md(NOTES),
        ".gitignore": "sub/\n",
        "sub/CLAUDE.md": "@gone.md\n",
    }),
    same("a missing import in a subagent", {
        ...md(NOTES),
        ".claude/agents/a.md": "@gone.md\n",
    }),
    same("a missing import in a hook's notes", {
        ...md(NOTES),
        ".claude/hooks/h.md": "@gone.md\n",
    }),
    same("an import of a home file", md("@~/x.md")),
    same("an import above the root", md("@../x.md")),
    listed(
        "C1",
        "a missing import with a #section",
        FAILS,
        md("@gone.md#part"),
    ),
    listed("C1", "a missing import mid-line", FAILS, md("See @gone.md now")),
    listed("C1", "a missing import in a list", FAILS, md("- @gone.md")),
    listed("C1", "a missing import in a quote", FAILS, md("> @gone.md")),
    listed("C2", "a missing import in an imported file", FAILS, {
        ...md("@docs/a.md"),
        "docs/a.md": "@gone.md\n",
    }),
    listed("C2", "a missing import in AGENTS.md alone", FAILS, {
        "AGENTS.md": "@gone.md\n",
    }),
    listed("C2", "a file under node_modules/ that is imported", FAILS, {
        ...md("@node_modules/p/a.md"),
        "node_modules/p/a.md": "@gone.md\n",
    }),
    listed("C3", "an import five hops deep", "0>1 +too-deep-claude-import", {
        ...md("@1.md"),
        "1.md": "@2.md\n",
        "2.md": "@3.md\n",
        "3.md": "@4.md\n",
        "4.md": "@5.md\n",
        "5.md": NOTES,
    }),
    listed(
        "C4",
        "an import taken for loaded already",
        "0>1 +shadowed-claude-import",
        {
            "pkg/CLAUDE.md": NOTES,
            "pkg/AGENTS.md": "@../docs/s.md\n",
            "pkg/api/AGENTS.md": "@../../docs/s.md\n",
            "docs/s.md": NOTES,
        },
    ),
    listed("C5", "a full stop of another script", FAILS, {
        ...md("@a.md\u3002"),
        "a.md": NOTES,
    }),
    listed(
        "C7",
        "an @ in an HTML block",
        PASSES,
        md("<div>\n@gone.md\n</div>"),
    ),
    listed("C7", "an @ in an HTML comment", PASSES, md("<!--\n@gone.md\n-->")),
    listed("C7", "an @ under old Mac line ends", PASSES, {
        "CLAUDE.md": "```\r@gone.md\r```\r",
    }),
    listed("C7", "an image", PASSES, md("@gone.png")),
    listed("C7", "a shell variable", PASSES, md("@$HOME/x.md")),
    listed("C9", "an excluded CLAUDE.md", EXCLUDED, {
        ...md(NOTES),
        ".claude/settings.json": '{"claudeMdExcludes":["**/sub/CLAUDE.md"]}',
        "sub/CLAUDE.md": "@gone.md\n",
    }),
    listed("C11", "an import of a folder", "-unread-claude-import", {
        ...md("@docs"),
        "docs/x.md": NOTES,
    }),
    listed("C12", "a path with a line number after a file", ADVISES, {
        ...md("@a.md:12"),
        "a.md": NOTES,
    }),
    listed("C21", "a CLAUDE.md twelve folders down", FAILS, {
        ...md(NOTES),
        "a/b/c/d/e/f/g/h/i/j/k/l/CLAUDE.md": "@gone.md\n",
    }),
    listed(
        "C23",
        "a missing path with a line number",
        DEMOTED,
        md("@./gone.md:3"),
    ),
];

const BARE_LINE_NUMBER = same(
    "a bare name with a line number",
    md("@gone.md:3"),
);

const STRAY: readonly Form[] = [
    listed(
        "C23",
        "a path with a colon and a name",
        "1>0 -malformed-claude-import",
        md("@./gone.ts:name"),
    ),
    listed(
        "C7",
        "a full stop after a .md path",
        "1>0 -malformed-claude-import",
        {
            ...md("@./x.md."),
            "x.md": NOTES,
        },
    ),
];

const MENTION_FORMS: readonly Form[] = [
    same("a missing mention in a command", command("@gone.md")),
    same("a missing mention in a skill", skill("@gone.md")),
    same("a home path in a command", command("@~/x.md")),
    same("a mid-line home path in a skill", skill("see @~/x.md")),
    listed("C5", "a file beside a skill", "0>1 +broken-claude-mention", {
        ...skill("use @ref.md"),
        ".claude/skills/k/ref.md": NOTES,
    }),
    listed("C8", "a command path right from the root", PASSES, {
        ...command("@docs/r.md"),
        "docs/r.md": NOTES,
    }),
    listed("C8", "the skill folder variable", PASSES, {
        // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code's variable
        ...skill("@${CLAUDE_SKILL_DIR}/ref.md"),
        ".claude/skills/k/ref.md": NOTES,
    }),
    listed("C12", "a file a step writes", ADVISES, skill("Write to @plan.md")),
    listed(
        "C22",
        "a command path that leaves the root",
        "1>0 +external-claude-import -malformed-claude-import",
        command("@../y.md"),
    ),
    listed(
        "C24",
        "a mention under node_modules/",
        DEMOTED,
        command("@node_modules/p/x.md"),
    ),
    listed("C24", "a mention under dist/", DEMOTED, skill("@dist/y.md")),
];

const PRESENCE_FORMS: readonly Form[] = [
    same("no agent files", { "README.md": NOTES }),
    same("CLAUDE.md alone", md(NOTES)),
    same("AGENTS.md alone", { "AGENTS.md": NOTES }),
    same("GEMINI.md alone", { "GEMINI.md": NOTES }),
    same("Copilot instructions alone", {
        ".github/copilot-instructions.md": NOTES,
    }),
    same("a Copilot agent and no instructions", {
        ".github/agents/a.md": NOTES,
    }),
    same("a Codex config and no AGENTS.md", { ".codex/config.toml": "\n" }),
    same("a Git hooks folder", { ".github/hooks/pre-commit": "x\n" }),
    same("a kept empty Codex folder", { ".codex/.gitkeep": "" }),
    listed(
        "C6",
        "Claude settings and no instructions",
        "0>1 +missing-claude-md",
        {
            ".claude/settings.json": "{}\n",
        },
    ),
    listed("C17", "a subagent and no instructions", "0>1 +missing-claude-md", {
        ".claude/agents/a.md": NOTES,
    }),
    listed("C17", "a git-ignored CLAUDE.md alone", "0>1 +missing-claude-md", {
        ".claude/settings.json": "{}\n",
        ".gitignore": "CLAUDE.md\n",
        "CLAUDE.md": NOTES,
    }),
    listed(
        "C10",
        "an agents skill beside CLAUDE.md",
        "1>0 -missing-agents-md",
        {
            ...md(NOTES),
            ".agents/skills/o/SKILL.md": "---\nname: o\ndescription: O.\n---\n",
        },
    ),
    same("Claude settings beside a nested AGENTS.md", {
        ".claude/settings.json": "{}\n",
        "sub/AGENTS.md": NOTES,
    }),
    listed("C17", "a note under .claude/ alone", "0>1 +missing-claude-md", {
        ".claude/notes.md": NOTES,
    }),
    listed(
        "C17",
        "only a CLAUDE.md under node_modules/",
        "0>1 +missing-claude-md",
        {
            ".claude/settings.json": "{}\n",
            "node_modules/p/CLAUDE.md": NOTES,
        },
    ),
    listed("C10", "CLAUDE.local.md alone", "1>0 -missing-claude-md", {
        "CLAUDE.local.md": NOTES,
    }),
    listed("C10", "an agents skill alone", "1>0 -missing-agents-md", {
        ".agents/skills/o/SKILL.md": "---\nname: o\ndescription: O.\n---\n",
    }),
    listed(
        "C16",
        "a VS Code MCP file alone",
        "1>0 -missing-copilot-instructions",
        {
            ".vscode/mcp.json": '{"servers":{"a":{"command":"a"}}}\n',
        },
    ),
    listed("C20", "rules in a subfolder alone", "1>0 -missing-claude-md", {
        "sub/.claude/rules/r.md": NOTES,
    }),
];

describe.skipIf(!engineDirectory).each([
    ["import", [...IMPORT_FORMS, BARE_LINE_NUMBER, ...STRAY]],
    ["mention", MENTION_FORMS],
    ["presence", PRESENCE_FORMS],
])("#1797 %s forms, switch off and on", (_, forms) => {
    it.each(forms)(
        "#1797.1 $form should differ only as the list says ($entry)",
        async ({ differs = "", form: _form, entry: _entry, ...tree }) => {
            const staged = { ...tree, git: {} };

            const off = await runDoctorOn(staged, undefined);
            const on = await runDoctorOn(staged, engine);

            expect(difference(off, on)).toBe(differs);
            expect([...misgraded(off), ...misgraded(on)]).toEqual([]);
        },
    );
});
