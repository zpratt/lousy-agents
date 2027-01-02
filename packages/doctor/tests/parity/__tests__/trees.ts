import type { Invocation } from "./engine.js";
import { HOSTILE_TREES } from "./hostile-trees.js";
import type { ParityTree, Tree } from "./tree.js";

const HUMAN: Invocation = { args: [] };
const CI: Invocation = { args: ["--ci"] };
const JSON_REPORT: Invocation = { args: ["--format", "json"] };
const SUMMARY: Invocation = { args: ["--summary"] };
const SUMMARY_JSON: Invocation = {
    args: ["--summary", "--format", "json"],
};
const BAD_FORMAT: Invocation = { args: ["--format", "yaml"] };

const ON_CI = Object.fromEntries([["CI", "true"]]);

const EVERY_MODE = [HUMAN, CI, JSON_REPORT, SUMMARY, SUMMARY_JSON];
const REPORTS = [HUMAN, JSON_REPORT];

const SPRAWL_PROMPT = "Is this intentional?";

function terminal(keys: string, args: string[] = []): Invocation {
    return { args, terminal: { prompt: SPRAWL_PROMPT, keys } };
}

const TERMINAL_RUNS = [
    terminal("y"),
    terminal("n"),
    terminal("\r"),
    terminal("y", ["--ci"]),
    terminal("y", ["--format", "json"]),
    terminal("y", ["--summary"]),
    terminal("y", ["--format", "yaml"]),
];

const FIXTURES = [
    "accidental-sprawl",
    "canonical-contract",
    "copilot-markdown-link-to-claude",
    "copilot-skills-agents-hooks",
    "empty-repo",
    "integration-scenario",
    "intentional-hybrid",
    "malformed-edge",
    "mcp-empty-servers",
    "mcp-malformed",
    "mcp-multi-server",
    "mcp-reserved-server-name",
    "mcp-vscode-source",
    "path-traversal",
    "pure-claude",
    "subagent-construct",
    "symlinked-agents-md",
    "symlinked-instructions-dir",
    "symlinked-outside-root",
];

const fixtureTrees: ParityTree[] = FIXTURES.map((fixture) => ({
    name: fixture,
    criterion: "D1",
    fixture,
    ...(fixture === "symlinked-outside-root"
        ? { siblings: ["pure-claude"] }
        : {}),
    invocations: EVERY_MODE,
}));

const CLAUDE = "# Claude\n";
const MISSING_IMPORT = "@missing.md\n";
const AGENTS = "# Agents\n";
const COPILOT_PATH = ".github/copilot-instructions.md";

function numberedImports(count: number): string {
    return Array.from(
        { length: count },
        (_, index) => `@docs/missing-${index}.md`,
    ).join("\n");
}

function nested(depth: number): string {
    return Array.from({ length: depth }, (_, index) => `d${index}`).join("/");
}

function numberedDirectories(count: number): string[] {
    return Array.from({ length: count }, (_, index) => `empty/${index}`);
}

function intent(content: string): Readonly<Record<string, string>> {
    return {
        "CLAUDE.md": CLAUDE,
        ".agentic-doctor/intent.json": content,
    };
}

function gap(
    criterion: string,
    name: string,
    tree: Omit<Tree, "name" | "criterion">,
    invocations: readonly Invocation[] = REPORTS,
): ParityTree {
    return { ...tree, name, criterion, invocations };
}

const gapTrees: ParityTree[] = [
    gap("E1", "copilot-without-instructions", {
        files: { ".github/instructions/ts.instructions.md": "# TS\n" },
    }),
    gap("E2", "codex-without-agents-md", {
        files: { ".codex/config.toml": "model = 'x'\n" },
    }),
    gap("E2", "claude-local-without-claude-md", {
        files: { "CLAUDE.local.md": "# Local\n" },
    }),
    gap("E3", "agents-skills-only", {
        files: {
            ".agents/skills/one/SKILL.md": "---\nname: one\n---\n# One\n",
        },
    }),
    gap("E4", "mcp-broken-both-sources", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".mcp.json": "{",
            ".vscode/mcp.json": '{"servers": 1}',
        },
    }),
    gap("E4", "mcp-over-size-limit", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".mcp.json": `{"mcpServers": {}}${" ".repeat(1_048_576)}`,
        },
    }),
    gap("E4", "mcp-symlinked", {
        files: { "CLAUDE.md": CLAUDE, "config/mcp.json": "{}" },
        links: { ".mcp.json": "config/mcp.json" },
    }),
    gap("E5", "subagent-missing-import", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".claude/agents/reviewer.md":
                "---\nname: reviewer\n---\n@docs/gone.md\n",
        },
    }),
    gap("E6", "agent-below-root-walk-depth", {
        files: {
            "CLAUDE.md": CLAUDE,
            [`.claude/agents/${nested(12)}/deep.md`]: "# Deep\n",
        },
    }),
    gap("N1", "mid-line-import", {
        files: { "CLAUDE.md": "See @docs/missing.md for more.\n" },
    }),
    gap("N2", "transitive-missing-import", {
        files: {
            "CLAUDE.md": "@docs/a.md\n",
            "docs/a.md": "@missing.md\n",
        },
    }),
    gap("N3", "agents-md-missing-import", {
        files: { "AGENTS.md": "@docs/missing.md\n" },
    }),
    gap("N4", "command-relative-import", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".claude/commands/go.md": "@../../docs/a.md\n",
            "docs/a.md": "# A\n",
        },
    }),
    gap("N5", "dangling-claude-md", {
        files: { "AGENTS.md": AGENTS },
        links: { "CLAUDE.md": "gone.md" },
        dangling: ["CLAUDE.md"],
    }),
    gap("N6", "git-info-exclude", {
        files: { "CLAUDE.md": CLAUDE, "AGENTS.md": "@docs/missing.md\n" },
        git: { infoExclude: "AGENTS.md\n" },
    }),
    gap("N6", "git-global-excludes", {
        files: { "CLAUDE.md": CLAUDE, "sub/CLAUDE.md": "@missing.md\n" },
        git: { globalExcludes: "sub/\n" },
    }),
    gap("N7", "import-past-four-hops", {
        files: {
            "CLAUDE.md": "@docs/1.md\n",
            "docs/1.md": "@2.md\n",
            "docs/2.md": "@3.md\n",
            "docs/3.md": "@4.md\n",
            "docs/4.md": "@5.md\n",
            "docs/5.md": "@missing.md\n",
        },
    }),
    gap("N7", "import-shadowed-by-agents-md", {
        files: {
            "CLAUDE.md": CLAUDE,
            "AGENTS.md": "@docs/x.md\n",
            "docs/x.md": "# X\n",
            "sub/AGENTS.md": "@../docs/x.md\n",
        },
    }),
    gap(
        "M1",
        "terminal-sprawl",
        { files: { "CLAUDE.md": CLAUDE, [COPILOT_PATH]: "# Copilot\n" } },
        [...TERMINAL_RUNS, BAD_FORMAT],
    ),
    gap(
        "M1",
        "terminal-hybrid-hard-import",
        { files: { "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": AGENTS } },
        TERMINAL_RUNS,
    ),
    gap(
        "M1",
        "continuous-integration-environment",
        { files: { ".github/instructions/ts.instructions.md": "# TS\n" } },
        [
            { args: [], environment: ON_CI },
            { args: ["--ci"], environment: ON_CI },
            {
                args: ["--format", "json"],
                environment: ON_CI,
            },
        ],
    ),
    gap("M1", "help", {}, [{ args: ["--help"] }]),
    gap(
        "M1",
        "argument-forms",
        { files: { "CLAUDE.md": CLAUDE, [COPILOT_PATH]: "# Copilot\n" } },
        [
            { args: ["--ci=false"] },
            { args: ["--no-ci"] },
            { args: ["--unknown-flag"] },
            { args: ["positional"] },
            terminal("y", ["--ci=false"]),
            terminal("y", ["--no-ci"]),
        ],
    ),
    gap("M3", "every-construct-type", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".claude/skills/one/SKILL.md": "---\nname: one\n---\n",
            ".claude/agents/helper.md": "---\nname: helper\n---\n",
            ".github/agents/reviewer.agent.md": "---\nname: r\n---\n",
            ".github/hooks/hooks.json": "{}",
            ".claude-plugin/plugin.json": "{}",
            ".codex-plugin/plugin.json": "{}",
            ".cursorrules": "rules\n",
            ".pi/AGENTS.md": AGENTS,
            ".gemini/GEMINI.md": "# Gemini\n",
            "GEMINI.md": "# Gemini\n",
        },
    }),
    gap("M4", "mcp-transports", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".mcp.json": JSON.stringify({
                mcpServers: {
                    local: { type: "stdio", command: "node" },
                    remote: { type: "http", url: "https://example.com" },
                    plain: { command: "node" },
                },
            }),
        },
    }),
    gap("M5", "soft-and-glob-edges", {
        files: {
            "CLAUDE.md":
                "---\nsee: AGENTS.md\nrequires:\n  - docs/missing.md\n---\n[copilot](.github/copilot-instructions.md)\n",
            "AGENTS.md": "[claude](CLAUDE.md)\n[gone](docs/gone.md)\n",
            [COPILOT_PATH]:
                "---\nreferences: ../CLAUDE.md\n---\n@../CLAUDE.md\n",
            ".github/instructions/ts.instructions.md":
                "---\napplyTo: '**/*.ts'\n---\n",
        },
    }),
    gap("M9", "hermes-without-config", {
        files: { "SOUL.md": "# Soul\n" },
    }),
    gap("M7", "intent-loaded", {
        files: intent(
            JSON.stringify({
                targetHarnesses: ["claude"],
                desiredCapabilities: [],
                confirmedAnswers: {},
                intentSource: "pre-committed",
            }),
        ),
    }),
    gap("M7", "intent-invalid-json", { files: intent("{") }),
    gap("M7", "intent-invalid-schema", {
        files: intent('{"targetHarnesses": ["nope"]}'),
    }),
    gap("M7", "intent-symlinked", {
        files: { "CLAUDE.md": CLAUDE, "intent.json": "{}" },
        links: { ".agentic-doctor/intent.json": "../intent.json" },
    }),
    gap("M7", "intent-hard-linked", {
        files: { "CLAUDE.md": CLAUDE, "intent.json": "{}" },
        hardLinks: { ".agentic-doctor/intent.json": "intent.json" },
    }),
    gap("M9", "crush-and-hermes-without-config", {
        files: { "SOUL.md": "# Soul\n", ".crush/skills/a/SKILL.md": "# A\n" },
    }),
    gap("M11", "depth-limit", {
        files: {
            "CLAUDE.md": CLAUDE,
            [`${nested(34)}/CLAUDE.md`]: CLAUDE,
        },
    }),
    gap(
        "M11",
        "link-outside-root",
        {
            files: { "CLAUDE.md": CLAUDE, "../outside.md": AGENTS },
            links: { "AGENTS.md": "../outside.md", ".claude/rules": "../.." },
        },
        EVERY_MODE,
    ),
    gap(
        "M11",
        "directory-limit",
        {
            files: { "CLAUDE.md": CLAUDE },
            directories: numberedDirectories(10_001),
        },
        EVERY_MODE,
    ),
    gap(
        "M11",
        "import-limit",
        { files: { "CLAUDE.md": numberedImports(257) } },
        EVERY_MODE,
    ),
    gap(
        "M11",
        "instruction-file-over-size-limit",
        { files: { "CLAUDE.md": `${"a".repeat(1_048_576)}\n` } },
        EVERY_MODE,
    ),
    gap("M11", "external-imports", {
        files: {
            "CLAUDE.md": "@~/notes.md\n@/etc/notes.md\n@../outside.md\n@docs\n",
            "docs/a.md": "# A\n",
        },
    }),
    gap("M11", "import-through-link-outside-root", {
        files: { "CLAUDE.md": "@docs/link.md\n", "../outside.md": "# Out\n" },
        links: { "docs/link.md": "../../outside.md" },
    }),
    gap("M11", "import-over-size-limit", {
        files: {
            "CLAUDE.md": "@docs/big.txt\n",
            "docs/big.txt": "a".repeat(1_048_577),
        },
    }),
    gap("M5", "imports-in-code", {
        files: {
            "CLAUDE.md":
                "```\n@docs/in-fence.md\n```\n\n`@docs/in-span.md`\n\n    @docs/indented.md\n",
        },
    }),
    gap("M5", "links-in-code", {
        files: {
            "CLAUDE.md":
                "```\n[a](docs/in-fence.md)\n```\n\n`[b](docs/in-span.md)`\n\n    [c](docs/indented.md)\n",
        },
    }),
    gap("M5", "quoted-imports", {
        files: {
            "CLAUDE.md":
                "@\"docs/double.md quoted\"\n@'docs/single.md quoted'\n",
        },
    }),
    gap("M11", "build-output-directory", {
        files: {
            "CLAUDE.md": CLAUDE,
            "dist/CLAUDE.md": "@missing.md\n",
            "dist/AGENTS.md": AGENTS,
        },
    }),
    gap("M11", "fixture-directories", {
        files: {
            "CLAUDE.md": CLAUDE,
            "__fixtures__/CLAUDE.md": "@missing.md\n",
            "testdata/CLAUDE.md": "@missing.md\n",
            "tests/fixtures/CLAUDE.md": "@missing.md\n",
            "src/fixtures/CLAUDE.md": CLAUDE,
        },
    }),
    gap("M11", "deep-agent-link-outside-root", {
        files: { "CLAUDE.md": CLAUDE, "../outside.md": AGENTS },
        links: {
            [`.github/agents/${nested(12)}/agent.md`]: `${"../".repeat(15)}outside.md`,
        },
    }),
    gap("M11", "deep-subagent-link-outside-root", {
        files: { "CLAUDE.md": CLAUDE, "../outside.md": AGENTS },
        links: {
            [`.claude/agents/${nested(12)}/agent.md`]: `${"../".repeat(15)}outside.md`,
        },
    }),
    gap("#1789", "full-path-claude-md", {
        files: { "AGENTS.md": AGENTS, "docs/claude.md": MISSING_IMPORT },
        absoluteLinks: { "CLAUDE.md": "docs/claude.md" },
    }),
    gap("#1789", "full-path-claude-directory", {
        files: {
            "CLAUDE.md": CLAUDE,
            "kept/skills/one/SKILL.md": MISSING_IMPORT,
        },
        absoluteLinks: { ".claude": "kept" },
    }),
    gap("#1789", "full-path-skill", {
        files: {
            "CLAUDE.md": CLAUDE,
            "kept/one/SKILL.md": MISSING_IMPORT,
        },
        absoluteLinks: { ".claude/skills/one": "kept/one" },
    }),
    gap("#1789", "full-path-claude-agents", {
        files: { "CLAUDE.md": CLAUDE, "kept/agents/a.md": MISSING_IMPORT },
        absoluteLinks: { ".claude/agents": "kept/agents" },
    }),
    gap("hard links", "hard-linked-import", {
        files: { "CLAUDE.md": "@docs/h.md\n", "docs/h.md": "@missing.md\n" },
        hardLinks: { "docs/second.md": "docs/h.md" },
    }),
    gap("tracked-but-ignored", "tracked-but-ignored", {
        files: {
            ".gitignore": "AGENTS.md\nsub/\n",
            "CLAUDE.md": CLAUDE,
            "AGENTS.md": AGENTS,
            "sub/CLAUDE.md": "@missing.md\n",
        },
        git: { tracked: ["AGENTS.md", "sub/CLAUDE.md"] },
    }),
    gap("ignore rules", "ignore-negation-and-nesting", {
        files: {
            ".gitignore":
                "AGENTS.md\n!kept/AGENTS.md\nbuilt/\nvendor/*\n!vendor/kept/\n",
            "CLAUDE.md": CLAUDE,
            "sub/.gitignore": "CLAUDE.md\n",
            "sub/CLAUDE.md": MISSING_IMPORT,
            "built/CLAUDE.md": MISSING_IMPORT,
            "vendor/dropped/CLAUDE.md": MISSING_IMPORT,
            "vendor/kept/CLAUDE.md": MISSING_IMPORT,
            "dropped/AGENTS.md": MISSING_IMPORT,
            "kept/AGENTS.md": MISSING_IMPORT,
        },
        git: {},
    }),
    gap("ignore rules", "submodule-ignored-file", {
        files: {
            "CLAUDE.md": CLAUDE,
            "module/.gitignore": "AGENTS.md\n",
            "module/AGENTS.md": MISSING_IMPORT,
        },
        git: {
            submodule: "module",
        },
    }),
    gap("ignore rules", "ignored-name-in-another-unicode-form", {
        files: {
            ".gitignore": "caf\u00e9/\n",
            "CLAUDE.md": CLAUDE,
            "caf\u00e9/CLAUDE.md": MISSING_IMPORT,
            "cafe\u0301/CLAUDE.md": MISSING_IMPORT,
        },
        git: {},
    }),
    gap("depth limit", "instructions-at-and-past-walk-depth", {
        files: {
            "CLAUDE.md": CLAUDE,
            [`${nested(10)}/CLAUDE.md`]: MISSING_IMPORT,
            [`${nested(10)}/past/CLAUDE.md`]: MISSING_IMPORT,
        },
    }),
    gap("depth limit", "empty-folder-past-walk-depth", {
        files: { "CLAUDE.md": CLAUDE },
        directories: [nested(11)],
    }),
    gap("depth limit", "folder-forty-deep", {
        files: { "CLAUDE.md": CLAUDE },
        directories: [nested(40)],
    }),
    gap("link-copy limit", "more-link-copies-than-noshow-allows", {
        files: { "CLAUDE.md": CLAUDE, "z/CLAUDE.md": MISSING_IMPORT },
        emptyFiles: { pool: 600 },
        links: Object.fromEntries(
            Array.from({ length: 10 }, (_, index) => [
                `alias-${index}`,
                "pool",
            ]),
        ),
    }),
    gap("unread imports", "imports-in-html-and-comments", {
        files: {
            "CLAUDE.md":
                "<div>\n@docs/in-block.md\n</div>\n\n<!-- @./docs/in-comment.md -->\n\n<!--\n@docs/in-long-comment.md\n-->\n",
        },
    }),
    gap("unread imports", "imports-in-excluded-file", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".claude/settings.json": JSON.stringify({
                claudeMdExcludes: ["**/sub/CLAUDE.md"],
            }),
            "sub/CLAUDE.md": MISSING_IMPORT,
        },
    }),
    gap(
        "import limit",
        "more-than-a-thousand-imports",
        { files: { "CLAUDE.md": numberedImports(1001) } },
        [HUMAN],
    ),
    gap("entry limit", "many-files-below-walk-depth", {
        files: { "CLAUDE.md": CLAUDE, "z/CLAUDE.md": MISSING_IMPORT },
        emptyFiles: { [`a/${nested(11)}`]: 200_100 },
    }),
];

export const PARITY_TREES: readonly ParityTree[] = [
    ...fixtureTrees,
    ...gapTrees,
    ...HOSTILE_TREES,
];
