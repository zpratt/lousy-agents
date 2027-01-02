import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type Run, runDoctorOn } from "./__tests__/run-doctor-on.js";

const engineDirectory = process.env.NOSHOW_ENGINE_DIR;
const engine = join(engineDirectory ?? "", "noshow-scan");

const Report = z.object({
    archetype: z.string(),
    findings: z.array(
        z.looseObject({
            id: z.string(),
            criterionId: z.string(),
            severity: z.string(),
            classification: z.string(),
            description: z.string(),
        }),
    ),
    edges: z.array(z.looseObject({ to: z.string(), malformed: z.boolean() })),
});

const parse = (run: Run) => Report.parse(JSON.parse(run.stdout));

const IMPORT_CRITERIA =
    /^(malformed|unread|external|too-deep|shadowed|suspect)-claude-import$|^broken-claude-mention$/;

function importFindings(run: Run) {
    return parse(run).findings.filter((finding) =>
        IMPORT_CRITERIA.test(finding.criterionId),
    );
}

const summary = (run: Run) =>
    importFindings(run).map(
        (finding) =>
            `${finding.criterionId} ${finding.severity} ${finding.classification}`,
    );

const NOTES = "# Notes\n";
const skill = (body: string) => `---\nname: k\ndescription: K.\n---\n${body}\n`;
const FAILS_MALFORMED = ["malformed-claude-import high defect"];

async function switched(files: Record<string, string>) {
    return runDoctorOn({ files }, engine);
}

describe.skipIf(!engineDirectory)("#1796 import findings from noshow", () => {
    it.each([
        {
            id: "C1",
            case: "an import in the middle of a line",
            files: { "CLAUDE.md": "See @gone.md for details\n" },
            place: "CLAUDE.md:1",
        },
        {
            id: "C2",
            case: "an import in an imported file",
            files: {
                "CLAUDE.md": "@docs/a.md\n",
                "docs/a.md": "@gone.md\n",
            },
            place: "docs/a.md:1",
        },
        {
            id: "C2",
            case: "an import in AGENTS.md alone",
            files: { "AGENTS.md": "@gone.md\n" },
            place: "AGENTS.md:1",
        },
    ])(
        "#1796.2 $id should fail $case, naming the place and the fix",
        async ({ files, place }) => {
            const run = await switched(files);

            expect(summary(run)).toEqual(FAILS_MALFORMED);
            const [finding] = importFindings(run);
            expect(finding.description).toContain(`${place} @gone.md`);
            expect(finding.description).toContain("code span");
            expect(finding.description).not.toMatch(/noshow/i);
            expect(run.exitCode).toBe(1);
        },
    );

    it("#1796.1 C3 should fail an import five hops deep", async () => {
        const run = await switched({
            "CLAUDE.md": "@a1.md\n",
            "a1.md": "@a2.md\n",
            "a2.md": "@a3.md\n",
            "a3.md": "@a4.md\n",
            "a4.md": "@a5.md\n",
            "a5.md": NOTES,
        });

        expect(summary(run)).toEqual(["too-deep-claude-import high defect"]);
        expect(run.exitCode).toBe(1);
    });

    it("#1796.1 C4 should fail an import Claude Code takes for loaded already", async () => {
        const run = await switched({
            "pkg/CLAUDE.md": NOTES,
            "pkg/AGENTS.md": "@../docs/style.md\n",
            "pkg/api/AGENTS.md": "@../../docs/style.md\n",
            "docs/style.md": NOTES,
        });

        expect(summary(run)).toEqual(["shadowed-claude-import high defect"]);
    });

    it("#1796.2 C5 should fail a mention Claude Code cannot resolve", async () => {
        const run = await switched({
            "CLAUDE.md": NOTES,
            ".claude/skills/k/SKILL.md": skill("use @ref.md"),
            ".claude/skills/k/ref.md": NOTES,
        });

        expect(summary(run)).toEqual(["broken-claude-mention high defect"]);
        expect(run.exitCode).toBe(1);
    });

    it.each([
        {
            case: "a .ts file missing from a subfolder",
            files: {
                "CLAUDE.md": "@sub/a.md\n",
                "sub/a.md": "@./lib/nothing.ts\n",
            },
        },
        {
            case: "a path with an escaped space",
            files: { "CLAUDE.md": "@my\\ file.md\n" },
        },
        {
            case: "a mention in a command that doctor fails today",
            files: {
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md": "@gone.md\n",
            },
        },
    ])("#1796.2 should keep failing $case as malformed", async ({ files }) => {
        const run = await switched(files);

        expect(summary(run)).toEqual(FAILS_MALFORMED);
        expect(run.exitCode).toBe(1);
    });

    it("#1796.2 C12 should only advise on a mention that may name a file to be written", async () => {
        const run = await switched({
            "CLAUDE.md": NOTES,
            ".claude/skills/k/SKILL.md": skill("Write to @plan.md"),
        });

        expect(summary(run)).toEqual(["suspect-claude-import medium advisory"]);
        expect(run.exitCode).toBe(0);
    });

    it.each([
        {
            id: "C7",
            case: "an @ inside an HTML block",
            files: { "CLAUDE.md": "<div>\n@gone.md\n</div>\n" },
        },
        {
            id: "C8",
            case: "a command mention that is right from the root",
            files: {
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md": "@docs/r.md\n",
                "docs/r.md": NOTES,
            },
        },
    ])("#1796.3 $id should stop failing $case", async ({ files }) => {
        const before = await runDoctorOn({ files }, undefined);
        const after = await switched(files);

        expect(summary(before)).toEqual(FAILS_MALFORMED);
        expect(summary(after)).toEqual([]);
        expect(after.exitCode).toBe(0);
        expect(parse(after).edges.filter((edge) => edge.malformed)).toEqual([]);
        expect(parse(after).archetype).toBe(parse(before).archetype);
    });

    it.each([
        { kind: "a subagent", path: ".claude/agents/a.md" },
        { kind: "an output style", path: ".claude/output-styles/o.md" },
        { kind: "a skill's other file", path: ".claude/skills/k/more.md" },
    ])(
        "#1796.3 should still check $kind itself and say path not found",
        async ({ path }) => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                [path]: "@gone.md\n",
            });

            expect(summary(run)).toEqual(FAILS_MALFORMED);
            expect(importFindings(run)[0].description).toContain(path);
            expect(importFindings(run)[0].description).toContain(
                "path not found",
            );
        },
    );

    it("#1796.4 should report each outside location once", async () => {
        const run = await switched({
            "CLAUDE.md": "@~/x.md\n",
            ".claude/commands/c.md": "Read @../out.md\n",
            ".claude/skills/k/SKILL.md": skill("Read @~/y.md"),
        });

        expect(
            importFindings(run)
                .map((finding) => finding.id)
                .sort(),
        ).toEqual([
            "external-claude-import:claude:.claude/commands/c.md:../out.md",
            "external-claude-import:claude:.claude/skills/k/SKILL.md:~/y.md",
            "external-claude-import:claude:CLAUDE.md:~/x.md",
        ]);
        expect(run.exitCode).toBe(0);
    });

    it("#1796.5 should name at most ten places and count the rest", async () => {
        const run = await switched({
            "CLAUDE.md": Array.from(
                { length: 12 },
                (_, index) => `@gone-${index}.md`,
            ).join("\n"),
        });

        const [finding] = importFindings(run);
        expect(finding.description).toContain("CLAUDE.md:10 @gone-9.md");
        expect(finding.description).not.toContain("@gone-10.md");
        expect(finding.description).toContain("and 2 more");
    });

    it("#1796.6 should mark an edge noshow alone finds broken", async () => {
        const run = await switched({
            "CLAUDE.md": "See @gone.md for details\n",
        });

        expect(parse(run).edges).toContainEqual(
            expect.objectContaining({ to: "gone.md", malformed: true }),
        );
    });
});

describe.skipIf(!engineDirectory)(
    "#1796 the report beside the findings",
    () => {
        const malformed = (run: Run) =>
            parse(run).edges.filter((edge) => edge.malformed);

        it("#1796.6 should leave an edge of another harness broken where noshow does not read the file", async () => {
            const files = { "CLAUDE.md": NOTES, "AGENTS.md": "@gone.md\n" };

            const run = await switched(files);

            expect(malformed(run)).toMatchObject([{ to: "gone.md" }]);
        });

        it("#1796.6 should give one edge for a missing import with a #section", async () => {
            const run = await switched({ "CLAUDE.md": "@./gone.md#part\n" });

            expect(parse(run).edges).toHaveLength(1);
            expect(malformed(run)).toHaveLength(1);
        });

        it("#1796.5 should not say imports are left out when noshow checked them all", async () => {
            const run = await switched({
                "CLAUDE.md": Array.from(
                    { length: 300 },
                    (_, index) => `@gone-${index}.md`,
                ).join("\n"),
            });

            expect(
                parse(run).findings.map((finding) => finding.criterionId),
            ).not.toContain("import-limit-reached");
        });
    },
);

describe.skipIf(!engineDirectory)(
    "#1796.3 a Claude file noshow does not read",
    () => {
        it.each([
            ".claude/x.md",
            ".claude/hooks/h.md",
            ".claude/skills/x.md",
            ".claude/skills/g/s/SKILL.md",
            ".claude/plugins/p/commands/c.md",
        ])("should still be checked by doctor: %s", async (path) => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                [path]: "@gone.md\n",
            });

            expect(summary(run)).toEqual(FAILS_MALFORMED);
            expect(run.exitCode).toBe(1);
        });
    },
);

describe.skipIf(!engineDirectory)("#1796 review cases", () => {
    it.each(["a.b", "1.2", "v2.0"])(
        "#1796.2 should keep failing a mention doctor fails with #%s after it",
        async (section) => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md": `@gone.md#${section}\n`,
            });

            expect(summary(run)).toEqual(FAILS_MALFORMED);
        },
    );
});

describe.skipIf(!engineDirectory)("#1796.5 the unread-file note", () => {
    it("should not say imports are missing from a report that has them", async () => {
        const run = await runDoctorOn(
            {
                files: { "x.md": "@gone.md\n" },
                hardLinks: { "CLAUDE.md": "x.md" },
            },
            engine,
        );

        const note = parse(run).findings.find(
            (finding) => finding.criterionId === "instruction-file-unread",
        );
        expect(note?.description).not.toContain("their @ imports and links");
        expect(note?.description).toContain("links");
    });
});

describe.skipIf(!engineDirectory)("#1796.3 a file named but never read", () => {
    it("should still be checked by doctor", async () => {
        const run = await runDoctorOn(
            {
                files: {
                    ".gitignore": "d/\n",
                    "CLAUDE.md": "@d/1.md\n",
                    "d/1.md": "@2.md\n",
                    "d/2.md": "@3.md\n",
                    "d/3.md": "@4.md\n",
                    "d/4.md": "@../.claude/hooks/h.md\n",
                    ".claude/hooks/h.md": "@gone.md\n",
                },
                git: {},
            },
            engine,
        );

        expect(summary(run)).toEqual(FAILS_MALFORMED);
    });
});

describe.skipIf(!engineDirectory)(
    "#1796.2 C12 a failure noshow says nothing about",
    () => {
        it.each([
            {
                case: "a missing import with a line number",
                path: "CLAUDE.md",
                written: "@./src/gone.ts:12",
                files: { "CLAUDE.md": "# A\nsee @./src/gone.ts:12\n" },
            },
            {
                case: "a command mention under node_modules/",
                path: ".claude/commands/c.md",
                written: "@node_modules/p/x.md",
                files: {
                    "CLAUDE.md": NOTES,
                    ".claude/commands/c.md": "# C\n@node_modules/p/x.md\n",
                },
            },
            {
                case: "a skill mention under dist/",
                path: ".claude/skills/k/SKILL.md",
                written: "@dist/y.md",
                files: {
                    "CLAUDE.md": NOTES,
                    ".claude/skills/k/SKILL.md": skill("@dist/y.md"),
                },
            },
        ])(
            "should advise on $case, naming the file, the line and a next step",
            async ({ path, written, files }) => {
                const run = await switched(files);

                expect(summary(run)).toEqual([
                    "suspect-claude-import medium advisory",
                ]);
                const line = path.endsWith("SKILL.md") ? 5 : 2;
                const [finding] = importFindings(run);
                expect(finding.description).toContain(
                    `${path}:${line} ${written}: `,
                );
                expect(finding.description).toContain("code span");
                expect(run.exitCode).toBe(0);
            },
        );

        it.each([".", ",", ")", "-20", "-20.", ":5"])(
            "should advise on a line number followed by %s",
            async (after) => {
                const written = `@./src/gone.ts:12${after}`;

                const run = await switched({
                    "CLAUDE.md": `# A\n(see ${written}\n`,
                });

                expect(summary(run)).toEqual([
                    "suspect-claude-import medium advisory",
                ]);
                expect(importFindings(run)[0]?.description).toContain(
                    `CLAUDE.md:2 ${written}: `,
                );
            },
        );

        it("should name a mention once when punctuation follows its line number", async () => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md": "@./gone.ts:12.\n",
            });

            const text = importFindings(run)
                .map((finding) => finding.description)
                .join(" ");
            expect(text.split(".claude/commands/c.md:1 ")).toHaveLength(2);
        });

        it("should say nothing when the mention is there from the root", async () => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md": "@node_modules/p/x.md\n",
                "node_modules/p/x.md": NOTES,
            });

            expect(summary(run)).toEqual([]);
        });

        it("should say nothing when the skill folder variable names a file that is there", async () => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/skills/k/SKILL.md": skill(
                    // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code's variable
                    "@${CLAUDE_SKILL_DIR}/ref.md",
                ),
                ".claude/skills/k/ref.md": NOTES,
            });

            expect(summary(run)).toEqual([]);
        });

        it("should name the line of the broken mention, not of one that holds its name", async () => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md":
                    "@docs/x.md\n`@node_modules/p/x.md`\n@node_modules/p/x.md\n",
                "docs/x.md": NOTES,
            });

            expect(importFindings(run)[0]?.description).toContain(
                ".claude/commands/c.md:3 @node_modules/p/x.md: ",
            );
        });

        it("should give the line and the written form of a path with an escaped space", async () => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md": "# C\n@node_modules/my\\ p.md\n",
            });

            expect(importFindings(run)[0]?.description).toContain(
                ".claude/commands/c.md:2 @node_modules/my\\ p.md: ",
            );
        });

        it("should say nothing when the skill folder variable leads through .. to a file that is there", async () => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/skills/k/SKILL.md": skill(
                    // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code's variable
                    "@${CLAUDE_SKILL_DIR}/../s/ref.md",
                ),
                ".claude/skills/s/ref.md": NOTES,
            });

            expect(summary(run)).toEqual([]);
        });

        it("should say nothing when a mention with a #section is there from the root", async () => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md": "@root.md#v1.2\n",
                "root.md": NOTES,
            });

            expect(summary(run)).toEqual([]);
        });

        it("should give the line of the mention, not of the frontmatter", async () => {
            const run = await switched({
                "CLAUDE.md": NOTES,
                ".claude/commands/c.md":
                    "---\ndescription: see @dist/x.md\n---\n\n@dist/x.md\n",
            });

            expect(importFindings(run)[0]?.description).toContain(
                ".claude/commands/c.md:5 @dist/x.md: ",
            );
        });

        it.each([
            {
                case: "one path with 40,000 line numbers",
                command: `@${":1".repeat(40_000)}x.md\n`,
            },
            {
                case: "256 mentions after 450,000 lines",
                command: `${"a\n".repeat(450_000)}${Array.from(
                    { length: 256 },
                    (_, n) => `@node_modules/m${n}.md`,
                ).join("\n")}\n`,
            },
        ])(
            "should advise within seconds on $case",
            async ({ command }) => {
                const run = await switched({
                    "CLAUDE.md": NOTES,
                    ".claude/commands/c.md": command,
                });

                expect(run.exitCode).toBe(0);
            },
            5_000,
        );
    },
);
