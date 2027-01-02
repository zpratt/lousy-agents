// biome-ignore-all lint/style/useNamingConvention: noshow's wire names
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type Run, runDoctorOn } from "./__tests__/run-doctor-on.js";
import { answerWith, stubEngine } from "./__tests__/stub-engine.js";

const engineDirectory = process.env.NOSHOW_ENGINE_DIR;
const engine = join(engineDirectory ?? "", "noshow-scan");

const Report = z.object({
    findings: z.array(
        z.looseObject({
            criterionId: z.string(),
            targetId: z.string(),
            severity: z.string(),
            classification: z.string(),
            description: z.string(),
        }),
    ),
});

function findings(run: Run, criterionId: string) {
    return Report.parse(JSON.parse(run.stdout)).findings.filter(
        (finding) => finding.criterionId === criterionId,
    );
}

const CLAUDE = "# Claude\n";
const FELL_BACK = "doctor's own rule";
const SKILL = "---\nname: one\ndescription: One.\n---\n# One\n";

describe.skipIf(!engineDirectory)("#1795 presence checks from noshow", () => {
    it("#1795.1 C6 should report a Claude setup with no instructions", async () => {
        const tree = { files: { ".claude/settings.json": "{}\n" } };

        const before = await runDoctorOn(tree, undefined);
        const after = await runDoctorOn(tree, engine);

        expect(findings(before, "missing-claude-md")).toEqual([]);
        expect(findings(after, "missing-claude-md")).toMatchObject([
            {
                targetId: "claude:all",
                severity: "high",
                classification: "defect",
                description: expect.stringContaining(".claude/rules/"),
            },
        ]);
        expect(after.exitCode).toBe(1);
    });

    it.each([
        {
            only: "CLAUDE.local.md",
            criterion: "missing-claude-md",
            files: { "CLAUDE.local.md": CLAUDE },
        },
        {
            only: ".agents/skills/",
            criterion: "missing-agents-md",
            files: { ".agents/skills/one/SKILL.md": SKILL },
        },
    ])(
        "#1795.1 C10 should not report $criterion when only $only is there",
        async ({ criterion, files }) => {
            const before = await runDoctorOn({ files }, undefined);
            const after = await runDoctorOn({ files }, engine);

            expect(findings(before, criterion)).toHaveLength(1);
            expect(findings(after, criterion)).toEqual([]);
        },
    );

    const excluded = {
        files: {
            ".claude/settings.json":
                '{ "claudeMdExcludes": ["**/CLAUDE.md"] }\n',
            "CLAUDE.md": CLAUDE,
        },
    };

    it("#1795.3 C18 should name each excluded file in an advisory that does not fail", async () => {
        const run = await runDoctorOn(excluded, engine);

        expect(findings(run, "excluded-agent-file")).toMatchObject([
            {
                classification: "advisory",
                description: expect.stringContaining("CLAUDE.md"),
            },
        ]);
        expect(run.exitCode).toBe(0);
    });

    it("#1795.3 C18 should give an advisory for an import of an excluded file", async () => {
        const run = await runDoctorOn(
            {
                files: {
                    ".claude/settings.json":
                        '{ "claudeMdExcludes": ["**/docs/**"] }\n',
                    "CLAUDE.md": "@docs/x.md\n",
                    "docs/x.md": CLAUDE,
                },
            },
            engine,
        );

        expect(findings(run, "excluded-agent-file")).toMatchObject([
            { description: expect.stringContaining("docs/x.md") },
        ]);
    });

    it.each([
        {
            link: "AGENTS.md",
            criterion: "missing-agents-md",
            files: { ".codex/config.toml": "\n" },
        },
        {
            link: ".github/copilot-instructions.md",
            criterion: "missing-copilot-instructions",
            files: { ".github/agents/a.md": "# A\n" },
        },
    ])(
        "#1795.2 C19 should decide $criterion itself, and say so, when $link dangles",
        async ({ link, criterion, files }) => {
            const run = await runDoctorOn(
                { files, links: { [link]: "gone.md" }, dangling: [link] },
                engine,
            );

            expect(findings(run, criterion)).toMatchObject([
                { description: expect.stringContaining(FELL_BACK) },
            ]);
        },
    );

    it("#1795.2 C19 should decide itself, and say so, when a folder that may hold the file cannot be read", async () => {
        const stub = await stubEngine(
            "unreadable",
            answerWith(
                [".codex/config.toml"],
                [
                    {
                        code: "unreadable-directory",
                        path: ".",
                        incomplete: true,
                    },
                ],
            ),
        );

        const run = await runDoctorOn(
            { files: { ".codex/config.toml": "\n" } },
            stub,
        );

        expect(findings(run, "missing-agents-md")).toMatchObject([
            { description: expect.stringContaining(FELL_BACK) },
        ]);
    });

    it("#1795.2 should stop with exit 3 when a presence check could not finish", async () => {
        const stub = await stubEngine(
            "check-failed",
            answerWith(
                ["CLAUDE.md"],
                [
                    {
                        code: "check-failed",
                        path: ".",
                        incomplete: true,
                        detail: { rule_id: "noshow/missing-claude-md" },
                    },
                ],
            ),
        );

        const run = await runDoctorOn({ files: { "CLAUDE.md": CLAUDE } }, stub);

        expect(run).toMatchObject({ exitCode: 3, stdout: "" });
    });

    it.each([
        { criterion: "missing-hermes-config", files: { "SOUL.md": "# S\n" } },
        {
            criterion: "missing-crush-config",
            files: { ".crush/a.md": "# A\n" },
        },
    ])(
        "#1795.4 should leave $criterion as doctor decides it",
        async ({ criterion, files }) => {
            const before = await runDoctorOn({ files }, undefined);
            const after = await runDoctorOn({ files }, engine);

            expect(findings(after, criterion)).toEqual(
                findings(before, criterion),
            );
            expect(findings(after, criterion)).toHaveLength(1);
        },
    );
});

describe.skipIf(!engineDirectory)(
    "#1795 a harness noshow sees no use of",
    () => {
        it("#1795.1 C16 should not report Copilot instructions as missing when only .vscode/mcp.json is there", async () => {
            const tree = {
                files: {
                    ".vscode/mcp.json":
                        '{ "servers": { "a": { "command": "a" } } }\n',
                },
            };

            const before = await runDoctorOn(tree, undefined);
            const after = await runDoctorOn(tree, engine);

            expect(
                findings(before, "missing-copilot-instructions"),
            ).toHaveLength(1);
            expect(findings(after, "missing-copilot-instructions")).toEqual([]);
        });
    },
);

describe.skipIf(!engineDirectory)(
    "#1795 C17 a Claude setup with no instructions",
    () => {
        it("#1795.1 C17 should report it when .claude/ holds only a subagent", async () => {
            const tree = { files: { ".claude/agents/a.md": SKILL } };

            const before = await runDoctorOn(tree, undefined);
            const after = await runDoctorOn(tree, engine);

            expect(findings(before, "missing-claude-md")).toEqual([]);
            expect(findings(after, "missing-claude-md")).toHaveLength(1);
        });

        it("#1795.1 C20 should not report it when the only instructions are rules in a subfolder", async () => {
            const tree = { files: { "sub/.claude/rules/r.md": "# Rule\n" } };

            const before = await runDoctorOn(tree, undefined);
            const after = await runDoctorOn(tree, engine);

            expect(findings(before, "missing-claude-md")).toHaveLength(1);
            expect(findings(after, "missing-claude-md")).toEqual([]);
        });

        it("#1795.1 C20 should count rules in a folder deeper than doctor lists files", async () => {
            const tree = {
                files: {
                    ".claude/settings.json": "{}\n",
                    "a/b/c/d/e/f/g/h/i/j/.claude/rules/r.md": "# Rule\n",
                },
            };

            const after = await runDoctorOn(tree, engine);

            expect(findings(after, "missing-claude-md")).toEqual([]);
        });

        it("#1795.1 C17 should say why a CLAUDE.md in a skipped folder does not count", async () => {
            const tree = {
                files: {
                    ".claude/settings.json": "{}\n",
                    "dist/CLAUDE.md": "# Notes\n",
                },
            };

            const after = await runDoctorOn(tree, engine);

            expect(
                JSON.stringify(findings(after, "missing-claude-md")),
            ).toContain("node_modules/, dist/");
        });

        it("#1795.1 should count rules under .claude/rules/ in any folder as instructions", async () => {
            const tree = {
                files: {
                    ".claude/settings.json": "{}\n",
                    "sub/.claude/rules/r.md": "# Rule\n",
                },
            };

            const after = await runDoctorOn(tree, engine);

            expect(findings(after, "missing-claude-md")).toEqual([]);
            expect(after.exitCode).toBe(0);
        });
    },
);

describe.skipIf(!engineDirectory)("#1795 files doctor does not read", () => {
    it.each([
        { files: [".github/hooks/pre-commit"] },
        { files: [".github/hooks/pre-commit", "AGENTS.md"] },
        { files: [".github/agents/readme.txt"] },
        { files: [".github/skills/readme"] },
        { files: [".codex/.gitkeep"] },
        { files: [".codex/run.sh"] },
        { files: [".codex/rules/a.rules"] },
        { files: [".claude/notes.txt"] },
        { files: [".claude/hooks/h.sh"] },
    ])(
        "#1795.1 should ask for no instructions because of $files",
        async ({ files }) => {
            const tree = {
                files: Object.fromEntries(files.map((file) => [file, "x\n"])),
            };

            const before = await runDoctorOn(tree, undefined);
            const after = await runDoctorOn(tree, engine);

            expect(before.exitCode).toBe(0);
            expect(after).toMatchObject({
                exitCode: 0,
                stdout: before.stdout,
            });
        },
    );
});
