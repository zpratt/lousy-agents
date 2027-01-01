import type { Invocation } from "./engine.js";
import type { ParityTree, Tree } from "./tree.js";

export const CANARY = "parity-canary";
const INJECTED = "\u001b[31mPWNED";

const HUMAN: Invocation = { args: [] };
const JSON_REPORT: Invocation = { args: ["--format", "json"] };
const SUMMARY: Invocation = { args: ["--summary"] };
const REPORTS = [HUMAN, JSON_REPORT];
const NO_GIT = Object.fromEntries([["PATH", "/nonexistent"]]);

const CLAUDE = "# Claude\n";
const MISSING_IMPORT = "@missing.md\n";

function hostile(
    criterion: string,
    name: string,
    tree: Omit<Tree, "name" | "criterion">,
    invocations: readonly Invocation[] = REPORTS,
): ParityTree {
    return { ...tree, name, criterion, invocations };
}

function servers(entries: Record<string, unknown>): string {
    return JSON.stringify({ mcpServers: entries });
}

const ALIASES = Object.fromEntries(
    Array.from({ length: 210 }, (_, index) => [`alias-${index}`, "pool"]),
);
const POOL = Object.fromEntries(
    Array.from({ length: 1000 }, (_, index) => [`pool/${index}.bin`, ""]),
);

const escapes: ParityTree[] = [
    hostile(
        "symlink escape",
        "instruction-files-link-outside",
        {
            files: {
                "AGENTS.md": "# Agents\n",
                [`../outside/${CANARY}.md`]: `@${CANARY}-import.md\n`,
                "../outside/rules/a.md": `@${CANARY}-rule.md\n`,
            },
            links: {
                "CLAUDE.md": `../outside/${CANARY}.md`,
                ".claude": "../outside",
                ".github/copilot-instructions.md": `../../outside/${CANARY}.md`,
            },
        },
        [...REPORTS, SUMMARY],
    ),
    hostile("symlink escape", "mcp-and-intent-link-outside", {
        files: {
            "CLAUDE.md": CLAUDE,
            "../outside/mcp.json": servers({ [CANARY]: { command: "x" } }),
            "../outside/intent/intent.json": `{"${CANARY}": 1}`,
        },
        links: {
            ".mcp.json": "../outside/mcp.json",
            ".agentic-doctor": "../outside/intent",
        },
    }),
    hostile("symlink escape", "link-loop", {
        files: { "CLAUDE.md": "@loop-a.md\n" },
        links: { "loop-a.md": "loop-b.md", "loop-b.md": "loop-a.md" },
        dangling: ["loop-a.md", "loop-b.md"],
    }),
];

const secrets: ParityTree[] = [
    hostile("MCP secret canary", "mcp-secrets-in-valid-config", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".mcp.json": servers({
                local: {
                    command: `/opt/${CANARY}`,
                    args: ["--token", CANARY],
                    env: Object.fromEntries([["TOKEN", CANARY]]),
                },
                remote: {
                    type: "http",
                    url: `https://user:${CANARY}@example.com/?key=${CANARY}`,
                    headers: { authorization: CANARY },
                },
            }),
        },
    }),
    hostile("MCP secret canary", "mcp-secrets-in-rejected-configs", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".mcp.json": `{"k":${CANARY}}`,
            ".vscode/mcp.json": JSON.stringify({ servers: CANARY }),
        },
    }),
    hostile("MCP secret canary", "intent-secret-in-rejected-file", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".agentic-doctor/intent.json": JSON.stringify({
                targetHarnesses: CANARY,
                intentSource: CANARY,
            }),
        },
    }),
];

const terminalEscapes: ParityTree[] = [
    hostile(
        "terminal escapes",
        "escape-in-file-names",
        {
            files: {
                "CLAUDE.md": `@docs/${INJECTED}.md\n`,
                [`${INJECTED}/CLAUDE.md`]: "x".repeat(1_048_577),
            },
        },
        [...REPORTS, SUMMARY],
    ),
    hostile(
        "terminal escapes",
        "escape-in-config-values",
        {
            files: {
                "CLAUDE.md": CLAUDE,
                ".mcp.json": servers({ [INJECTED]: { command: "x" } }),
                ".agentic-doctor/intent.json": JSON.stringify({
                    [INJECTED]: 1,
                    confirmedAnswers: INJECTED,
                }),
            },
        },
        [...REPORTS, { args: ["--format", INJECTED] }],
    ),
];

const gitStates: ParityTree[] = [
    hostile("git state", "git-nested-ignore-and-negation", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".gitignore": "vendor/*\n!vendor/kept/\n",
            "vendor/dropped/CLAUDE.md": MISSING_IMPORT,
            "vendor/kept/CLAUDE.md": MISSING_IMPORT,
            "sub/.gitignore": "AGENTS.md\n",
            "sub/AGENTS.md": MISSING_IMPORT,
        },
        git: {},
    }),
    hostile("git state", "git-ignored-mcp-config", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".gitignore": ".mcp.json\n",
            ".mcp.json": "{",
        },
        git: {},
    }),
    hostile(
        "git state",
        "git-not-installed",
        {
            files: {
                "CLAUDE.md": CLAUDE,
                ".gitignore": "sub/\n",
                "sub/CLAUDE.md": MISSING_IMPORT,
            },
            git: {},
        },
        REPORTS.map((run) => ({ ...run, environment: NO_GIT })),
    ),
    hostile("git state", "git-fails", {
        files: { "CLAUDE.md": CLAUDE },
        git: { config: "[core\n" },
    }),
    hostile("git state", "scan-root-below-repository-top", {
        files: {
            ".gitignore": "sub/\n",
            "project/.gitignore": "sub/\n",
            "project/CLAUDE.md": CLAUDE,
            "project/sub/CLAUDE.md": MISSING_IMPORT,
        },
        git: {},
        workingDirectory: "project",
    }),
    hostile("git state", "nested-repository", {
        files: {
            ".gitignore": "nested/AGENTS.md\n",
            "CLAUDE.md": CLAUDE,
            "nested/.git/HEAD": "ref: refs/heads/main\n",
            "nested/.git/objects/keep": "",
            "nested/.git/refs/keep": "",
            "nested/AGENTS.md": MISSING_IMPORT,
        },
        git: {},
    }),
];

const fifos: ParityTree[] = [
    hostile("FIFO excludes", "fifo-info-exclude", {
        files: { "CLAUDE.md": CLAUDE },
        git: {},
        fifos: [".git/info/exclude"],
    }),
    hostile("FIFO excludes", "fifo-gitignore", {
        files: { "CLAUDE.md": CLAUDE },
        git: {},
        fifos: [".gitignore"],
    }),
    hostile("FIFO", "fifo-instruction-files", {
        files: { "CLAUDE.md": "@docs/pipe.md\n" },
        fifos: ["AGENTS.md", "docs/pipe.md", ".mcp.json"],
    }),
    hostile("FIFO", "fifo-intent", {
        files: { "CLAUDE.md": CLAUDE },
        fifos: [".agentic-doctor/intent.json"],
    }),
];

const limits: ParityTree[] = [
    hostile("limits", "entry-limit", {
        files: { "CLAUDE.md": CLAUDE, ...POOL },
        links: ALIASES,
    }),
    hostile("limits", "intent-over-size-limit", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".agentic-doctor/intent.json": " ".repeat(65_537),
        },
    }),
    hostile("limits", "intent-more-issues-than-listed", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".agentic-doctor/intent.json": JSON.stringify({
                targetHarnesses: Array.from({ length: 30 }, () => "nope"),
            }),
        },
    }),
];

const permissions: ParityTree[] = [
    hostile("permissions", "unreadable-instruction-files", {
        files: {
            "CLAUDE.md": "@docs/locked.md\n",
            "AGENTS.md": MISSING_IMPORT,
            "docs/locked.md": "# Locked\n",
        },
        modes: { "AGENTS.md": 0o000, "docs/locked.md": 0o000 },
    }),
    hostile("permissions", "unreadable-directories", {
        files: {
            "CLAUDE.md": "@docs/a.md\n",
            "docs/a.md": "# A\n",
            "sub/CLAUDE.md": MISSING_IMPORT,
        },
        modes: { docs: 0o000, sub: 0o000 },
    }),
    hostile("permissions", "unreadable-configs", {
        files: {
            "CLAUDE.md": CLAUDE,
            ".mcp.json": "{}",
            ".agentic-doctor/intent.json": "{}",
        },
        modes: { ".mcp.json": 0o000, ".agentic-doctor/intent.json": 0o000 },
    }),
];

export const HOSTILE_TREES: readonly ParityTree[] = [
    ...escapes,
    ...secrets,
    ...terminalEscapes,
    ...gitStates,
    ...fifos,
    ...limits,
    ...permissions,
];
