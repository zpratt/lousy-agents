import { execFile } from "node:child_process";
import { readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createGitIgnoredPathsReader } from "@lousy-agents/core/gateways/git-ignored-paths.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { discoverWithNoshow } from "../../src/gateways/noshow/discover.js";
import { NOTICE_CODES } from "../../src/gateways/noshow/notices.js";
import { walkDoctorFiles } from "../../src/gateways/scanner.js";
import { stageTree, type Tree } from "../parity/__tests__/tree.js";
import { PARITY_TREES } from "../parity/__tests__/trees.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDirectory = resolve(here, "..", "fixtures");
const engineDirectory = process.env.NOSHOW_ENGINE_DIR;
const binaryPath = join(engineDirectory ?? "", "noshow-scan");

/** Trees that doctor cannot finish reading, so the two lists are each partial. */
const PARTIAL_WALKS = new Set(["directory-limit", "entry-limit"]);

const SchemaFile = z.object({
    $defs: z.object({
        // biome-ignore lint/style/useNamingConvention: schema name
        NoticeCode: z.object({ enum: z.array(z.string()) }),
    }),
});

async function bothLists(tree: Tree) {
    const staged = await stageTree(tree, fixturesDirectory);
    try {
        for (const [name, value] of Object.entries(staged.environment)) {
            vi.stubEnv(name, value);
        }
        const loadGitIgnoredPaths = createGitIgnoredPathsReader({
            onUnavailable: () => {},
        });
        const engine = await discoverWithNoshow(staged.root, {
            binaryPath,
            loadGitIgnoredPaths,
        });
        const walk = await walkDoctorFiles(staged.root, {
            loadGitIgnoredPaths,
        });
        return {
            engine,
            walked: walk.files.map((file) => file.relativePath),
        };
    } finally {
        await staged.remove();
    }
}

describe("noshow engine is there to test", () => {
    it("#1788.6 should fail in CI when no engine was built", () => {
        expect(process.env.CI !== "true" || Boolean(engineDirectory)).toBe(
            true,
        );
    });
});

describe.skipIf(!engineDirectory)("noshow file discovery", () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    const comparable = PARITY_TREES.filter(
        (tree) => !PARTIAL_WALKS.has(tree.name) && tree.modes === undefined,
    );

    it.each(comparable)(
        "#1788.6 should list $name's files as doctor's walk does, in its order",
        async (tree) => {
            const { engine, walked } = await bothLists(tree);

            expect(engine).toMatchObject({ status: "ok", files: walked });
        },
    );

    it.each([...PARTIAL_WALKS])(
        "#1788.5 should say that doctor's walk was cut in %s",
        async (name) => {
            const tree = PARITY_TREES.find((entry) => entry.name === name);

            const { engine } = await bothLists(tree as Tree);

            expect(engine).toMatchObject({ status: "ok" });
            expect(engine).toHaveProperty("files");
        },
    );

    const base = { criterion: "#1788.5" };
    const claude = { "CLAUDE.md": "# Claude\n" };

    it.each<Tree & { code: string }>([
        {
            ...base,
            code: "symlink-dangling",
            name: "dangling-link",
            files: claude,
            links: { "notes/gone.txt": "nothing" },
            dangling: ["notes/gone.txt"],
        },
        {
            ...base,
            code: "symlink-cycle",
            name: "link-to-own-folder",
            files: { ...claude, "a/CLAUDE.md": "# A\n" },
            links: { "a/self": "." },
        },
        {
            ...base,
            code: "special-file",
            name: "pipe",
            files: claude,
            fifos: ["notes/pipe"],
        },
        {
            ...base,
            code: "ignored-agent-file",
            name: "ignored-claude-md",
            files: {
                ...claude,
                ".gitignore": "CLAUDE.local.md\n",
                "CLAUDE.local.md": "# Local\n",
            },
            git: {},
        },
        {
            ...base,
            code: "ignore-file-not-applied",
            name: "linked-gitmodules",
            files: { "CLAUDE.md": "@docs/gone.md\n", modules: "" },
            links: { ".gitmodules": "modules" },
        },
        {
            ...base,
            code: "frontmatter-unparsed",
            name: "broken-frontmatter",
            files: {
                ...claude,
                ".claude/rules/a.md": "---\nreferences: ,a.md\n---\n# A\n",
            },
        },
    ])(
        "#1788.5 should list the same files when $code is triggered",
        async ({ code, ...tree }) => {
            const { engine, walked } = await bothLists(tree);

            expect(engine).toMatchObject({ status: "ok", files: walked });
            expect(engine).toHaveProperty(
                "codes",
                expect.arrayContaining([code]),
            );
        },
    );

    it("#1788.5 should list the same files when invalid-utf8 is triggered", async () => {
        const staged = await stageTree(
            { name: "bad-bytes", criterion: "#1788.5" },
            fixturesDirectory,
        );
        try {
            await writeFile(
                join(staged.root, "CLAUDE.md"),
                Buffer.from([0x23, 0x20, 0xff, 0x0a]),
            );

            const engine = await discoverWithNoshow(staged.root, {
                binaryPath,
                loadGitIgnoredPaths: createGitIgnoredPathsReader(),
            });

            expect(engine).toMatchObject({
                files: ["CLAUDE.md"],
                codes: expect.arrayContaining(["invalid-utf8"]),
            });
        } finally {
            await staged.remove();
        }
    });

    it.skipIf(process.platform !== "linux")(
        "#1788.5 should list the same files when name-not-utf8 is triggered",
        async () => {
            const staged = await stageTree(
                { name: "bad-name", criterion: "#1788.5", files: claude },
                fixturesDirectory,
            );
            try {
                await promisify(execFile)("sh", [
                    "-c",
                    `printf x > "$0/$(printf '\\377').txt"`,
                    staged.root,
                ]);

                const engine = await discoverWithNoshow(staged.root, {
                    binaryPath,
                    loadGitIgnoredPaths: createGitIgnoredPathsReader(),
                });

                expect(engine).toMatchObject({
                    files: ["CLAUDE.md"],
                    codes: expect.arrayContaining(["name-not-utf8"]),
                });
            } finally {
                await staged.remove();
            }
        },
    );

    it("#1788.5 should say once that folders lie past doctor's depth", async () => {
        const folder = "d0/d1/d2/d3/d4/d5/d6/d7/d8/d9";

        const { engine } = await bothLists({
            name: "two-deep-folders",
            criterion: "#1788.5",
            files: claude,
            directories: [`${folder}/a/b`, `${folder}/c/d`],
        });

        expect(engine).toMatchObject({
            notices: [{ advisory: "discovery-limit-reached" }],
        });
        expect(engine).toHaveProperty("notices.length", 1);
    });

    it("#1788.5 should have a row for every code in the report schema", async () => {
        const schema = SchemaFile.parse(
            JSON.parse(
                await readFile(
                    join(engineDirectory ?? "", "report.schema.json"),
                    "utf8",
                ),
            ),
        );

        expect([...NOTICE_CODES].sort()).toEqual(
            schema.$defs.NoticeCode.enum.sort(),
        );
    });
});

/** Where noshow's list and doctor's walk are known to differ. */
describe.skipIf(!engineDirectory)("noshow file discovery differences", () => {
    const claude = { "CLAUDE.md": "# Claude\n" };

    async function missingFromEngine(
        tree: Tree,
        prepare: (root: string) => Promise<void> = async () => {},
    ) {
        const staged = await stageTree(tree, fixturesDirectory);
        try {
            await prepare(staged.root);
            const loadGitIgnoredPaths = createGitIgnoredPathsReader();
            const engine = await discoverWithNoshow(staged.root, {
                binaryPath,
                loadGitIgnoredPaths,
            });
            const walk = await walkDoctorFiles(staged.root, {
                loadGitIgnoredPaths,
            });
            const listed = new Set(engine.status === "ok" ? engine.files : []);
            return walk.files
                .map((file) => file.relativePath)
                .filter((path) => !listed.has(path));
        } finally {
            await staged.remove();
        }
    }

    it("#1788.6 leaves out a link written with a full path, until coach#1616", async () => {
        const missing = await missingFromEngine(
            {
                name: "full-path-link",
                criterion: "#1788.6",
                files: { "AGENTS.md": "# Agents\n" },
            },
            (root) => symlink(join(root, "AGENTS.md"), join(root, "CLAUDE.md")),
        );

        expect(missing).toEqual(["CLAUDE.md"]);
    });

    it("#1788.6 leaves out link paths when the entry limit cuts the walk, until #1789", async () => {
        const missing = await missingFromEngine({
            name: "linked-skills-past-entry-limit",
            criterion: "#1788.6",
            files: { ...claude, ".agents/skills/one/SKILL.md": "# One\n" },
            links: { ".claude/skills": "../.agents/skills" },
            emptyFiles: { a: 200_100 },
        });

        expect(missing).toEqual([".claude/skills/one/SKILL.md"]);
    });

    it("#1788.6 leaves out a non-agent file behind a nested link, which needs approval as C14", async () => {
        const missing = await missingFromEngine({
            name: "link-inside-linked-folder",
            criterion: "#1788.6",
            files: {
                ...claude,
                "docs/a.md": "# A\n",
                "other/README.md": "# Other\n",
            },
            links: { "docs/more": "../other", alias: "docs" },
        });

        expect(missing).toEqual(["alias/more/README.md"]);
    });
});
