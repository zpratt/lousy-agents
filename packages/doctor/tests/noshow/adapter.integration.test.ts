// biome-ignore-all lint/style/useNamingConvention: noshow's wire names
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctorOn } from "./__tests__/run-doctor-on.js";
import {
    answerWith,
    stubDirectory,
    stubEngine,
} from "./__tests__/stub-engine.js";

const engineDirectory = process.env.NOSHOW_ENGINE_DIR;
const realEngine = join(engineDirectory ?? "", "noshow-scan");

const CLAUDE = "# Claude\n";
const MISSING_IMPORT = "@missing.md\n";

/** The real engine with its report changed by `change`. */
function lyingEngine(name: string, change: string): Promise<string> {
    return stubEngine(
        name,
        `const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const answer = JSON.parse(execFileSync(${JSON.stringify(realEngine)}, [], { input: readFileSync(0) }));
const report = answer.report;
${change}
process.stdout.write(JSON.stringify(answer));`,
    );
}

describe("#1789 doctor with the engine switched on", () => {
    it("#1789.4 should take a file the engine omits out of the inventory", async () => {
        const engine = await stubEngine("omits", answerWith(["CLAUDE.md"]));

        const run = await runDoctorOn(
            { files: { "CLAUDE.md": CLAUDE, "AGENTS.md": MISSING_IMPORT } },
            engine,
        );

        expect(run.stdout).toContain("CLAUDE.md");
        expect(run.stdout).not.toContain("AGENTS.md");
        expect(run.exitCode).toBe(0);
    });

    it.each([
        { fault: "is missing", body: undefined, cause: "is not there" },
        {
            fault: "fails",
            body: 'process.stderr.write("boom"); process.exit(1);',
            cause: "failed: boom",
        },
        {
            fault: "writes what is not a report",
            body: 'process.stdout.write("no");',
            cause: "could not be read",
        },
        {
            fault: "answers with another schema version",
            body: 'process.stdout.write(\'{"schema_version":"2","report":{}}\');',
            cause: "could not be read",
        },
        {
            fault: "gives a notice doctor does not know",
            body: answerWith(
                [],
                [{ code: "new-code", path: ".", incomplete: true }],
            ),
            cause: "new-code",
        },
    ])(
        "#1789.5 should exit 3 with no report when the engine $fault",
        async ({ fault, body, cause }) => {
            const engine =
                body === undefined
                    ? join(await stubDirectory(), "not-there")
                    : await stubEngine(fault.replaceAll(" ", "-"), body);

            const run = await runDoctorOn(
                { files: { "CLAUDE.md": CLAUDE } },
                engine,
            );

            expect(run).toMatchObject({ exitCode: 3, stdout: "" });
            expect(run.stderr).toContain(cause);
            expect(run.stderr).toContain("Next:");
        },
    );

    it("#1789.3 should not stop for a notice that only affects noshow's own checks", async () => {
        const engine = await stubEngine(
            "check-notice",
            answerWith(
                ["CLAUDE.md"],
                [
                    {
                        code: "limit-reached",
                        path: ".",
                        incomplete: true,
                        detail: { limit: "max_edges" },
                    },
                    {
                        code: "check-failed",
                        path: ".",
                        incomplete: true,
                        detail: { rule_id: "noshow/too-deep-claude-import" },
                    },
                ],
            ),
        );

        const run = await runDoctorOn(
            { files: { "CLAUDE.md": CLAUDE } },
            engine,
        );

        expect(run.exitCode).toBe(0);
    });

    it("#1789.6 should open nothing outside the root that the engine names", async () => {
        const engine = await stubEngine(
            "escapes",
            answerWith(["CLAUDE.md", "../outside/AGENTS.md"]),
        );

        const run = await runDoctorOn(
            {
                files: {
                    "CLAUDE.md": CLAUDE,
                    "../outside/AGENTS.md": MISSING_IMPORT,
                },
            },
            engine,
        );

        expect(run.exitCode).toBe(0);
        expect(run.stdout).not.toContain("outside");
    });

    it("#1789.9 should keep the skipped-link advisory when a path cannot be resolved", async () => {
        const engine = await stubEngine(
            "unresolved",
            answerWith(
                ["CLAUDE.md"],
                [
                    {
                        code: "symlink-outside-root",
                        path: "gone/CLAUDE.md",
                        incomplete: true,
                    },
                ],
            ),
        );

        const run = await runDoctorOn(
            { files: { "CLAUDE.md": CLAUDE } },
            engine,
        );

        expect(run.exitCode).toBe(0);
        expect(run.stdout).toContain("discovery-symlink-skipped");
        expect(run.stdout).toContain("gone/CLAUDE.md");
    });
});

describe.skipIf(!engineDirectory)("#1789 doctor with noshow", () => {
    const linkedSkills = {
        files: {
            "CLAUDE.md": CLAUDE,
            ".agents/skills/one/SKILL.md": MISSING_IMPORT,
        },
        links: { ".claude/skills": "../.agents/skills" },
        emptyFiles: { a: 200_100 },
    };

    it("#1789.1 X4 should read the files behind a link when the engine's first run hits its entry limit", async () => {
        const run = await runDoctorOn(linkedSkills, realEngine);

        expect(run.stdout).toContain(".claude/skills/one/SKILL.md");
        expect(run.stdout).not.toContain("discovery-limit-reached");
        expect(run.exitCode).toBe(1);
    }, 120_000);

    it.each([
        {
            lie: "a file",
            change: 'report.facts.files = report.facts.files.filter((path) => path !== "AGENTS.md");',
        },
        { lie: "a notice", change: "report.notices = [];" },
    ])(
        "#1789.7 should change doctor's output when the engine leaves out $lie",
        async ({ lie, change }) => {
            const tree = {
                files: {
                    "CLAUDE.md": CLAUDE,
                    "AGENTS.md": MISSING_IMPORT,
                    "../outside.md": CLAUDE,
                },
                links: { "GEMINI.md": "../outside.md" },
            };
            const engine = await lyingEngine(lie.replaceAll(" ", "-"), change);

            const honest = await runDoctorOn(tree, realEngine);
            const lied = await runDoctorOn(tree, engine);

            expect(honest).toEqual(await runDoctorOn(tree, undefined));
            expect(lied.stdout).not.toEqual(honest.stdout);
        },
    );

    const claude = { "CLAUDE.md": CLAUDE, "docs/c.md": MISSING_IMPORT };
    const through = [
        {
            route: "a link kept outside",
            tree: {
                files: { "docs/c.md": MISSING_IMPORT, "../keep/.keep": "" },
                links: {
                    "../keep/back": "../repo/docs/c.md",
                    "CLAUDE.md": "../keep/back",
                },
            },
        },
        {
            route: "another folder and back",
            tree: {
                files: { "docs/c.md": MISSING_IMPORT, "../other/.keep": "" },
                links: { "CLAUDE.md": "../other/../repo/docs/c.md" },
            },
        },
        {
            route: "another name of the root",
            tree: {
                files: { "docs/c.md": MISSING_IMPORT },
                links: {
                    "../alias": "repo",
                    "CLAUDE.md": "../alias/docs/c.md",
                },
            },
        },
        {
            route: "a link of the parent repository",
            tree: {
                files: { "sub/docs/c.md": MISSING_IMPORT },
                links: {
                    middle: "sub/docs",
                    "sub/CLAUDE.md": "../middle/c.md",
                },
                workingDirectory: "sub",
            },
        },
    ];

    it.each(through)(
        "#1789.8 X5 should exit 3 and name a link that comes back through $route",
        async ({ tree }) => {
            const run = await runDoctorOn(tree, realEngine);

            expect(run).toMatchObject({ exitCode: 3, stdout: "" });
            expect(run.stderr).toContain("CLAUDE.md -> docs/c.md");
            expect(run.stderr).toContain("only by way of a path outside");
            expect(run.stderr).toContain("relative link that stays inside");
        },
    );

    it("#1789.8 X5 should name every such link at once with control characters escaped", async () => {
        const run = await runDoctorOn(
            {
                files: { "docs/c.md": CLAUDE, "../other/.keep": "" },
                links: {
                    "CLAUDE.md": "../other/../repo/docs/c.md",
                    "a\u001b/AGENTS.md": "../../other/../repo/docs/c.md",
                },
            },
            realEngine,
        );

        expect(run.exitCode).toBe(3);
        expect(run.stderr).toContain("CLAUDE.md -> docs/c.md");
        expect(run.stderr).toContain("AGENTS.md -> docs/c.md");
        expect(run.stderr).not.toContain("\u001b/");
    });

    it("#1789.9 should keep the advisory for a link that truly leads outside", async () => {
        const run = await runDoctorOn(
            {
                files: { ...claude, "docs/c.md": CLAUDE, "../outside.md": "x" },
                links: { "AGENTS.md": "../outside.md" },
            },
            realEngine,
        );

        expect(run.exitCode).toBe(0);
        expect(run.stdout).toContain("discovery-symlink-skipped");
    });

    it("#1789.9 should not exit 3 for a chain that ends at nothing", async () => {
        const run = await runDoctorOn(
            {
                files: { "CLAUDE.md": CLAUDE, "../keep/.keep": "" },
                links: {
                    "../keep/back": "../repo/gone.md",
                    "AGENTS.md": "../keep/back",
                },
                dangling: ["AGENTS.md"],
            },
            realEngine,
        );

        expect(run.exitCode).toBe(0);
        // Doctor's own walk names no such link: C15, which needs approval.
        expect(run.stdout).toContain("discovery-symlink-skipped");
    });

    it("#1789.3 C15 names a link under an aliased folder once, which needs approval", async () => {
        const tree = {
            files: {
                "CLAUDE.md": CLAUDE,
                "real/a.md": CLAUDE,
                "../outside.md": CLAUDE,
            },
            links: { "real/o.md": "../../outside.md", alias: "real" },
        };

        const off = await runDoctorOn(tree, undefined);
        const on = await runDoctorOn(tree, realEngine);

        expect(off.stdout).toContain("alias/o.md");
        expect(on.stdout).toContain("real/o.md");
        expect(on.stdout).not.toContain("alias/o.md");
    });
});
