/**
 * Canonical catalog of agentic construct locations shared by lint and doctor.
 * Pure data only — no filesystem I/O.
 */

import type { InstructionFileFormat } from "./instruction-quality.js";

export type AgenticConstructType =
    | "instruction"
    | "skill"
    | "agent"
    | "subagent"
    | "mcp-server"
    | "plugin"
    | "hook";

export type LintDiscoveryTarget =
    "skills" | "agents" | "subagents" | "hooks" | "instructions" | "none";

export type AgenticHarnessHint =
    | "claude"
    | "copilot"
    | "codex"
    | "antigravity"
    | "hermes"
    | "crush"
    | "pi"
    | "shared";

export type CatalogMatchKind = "exact" | "directory-prefix";

/**
 * A single catalogued agentic location.
 * Paths are repo-relative with forward slashes and no trailing slash.
 */
export interface AgenticLocationEntry {
    readonly id: string;
    readonly path: string;
    readonly matchKind: CatalogMatchKind;
    readonly primaryConstruct: AgenticConstructType;
    readonly secondaryConstructs?: readonly AgenticConstructType[];
    readonly lintTarget: LintDiscoveryTarget;
    readonly harnessHints?: readonly AgenticHarnessHint[];
    readonly instructionFormat?: InstructionFileFormat;
    /** Directory-prefix instruction entries: also discover files in subdirectories */
    readonly includeSubdirectories?: boolean;
    /**
     * Directory-prefix entries: only files whose name ends with this suffix
     * belong to the entry (for example Copilot reads only `*.instructions.md`
     * under `.github/instructions`). Case-sensitive. Omit to accept any `.md`
     * file under the directory.
     */
    readonly fileSuffix?: string;
    readonly hookPlatform?: "copilot" | "claude";
}

export const AGENTIC_LOCATION_CATALOG: readonly AgenticLocationEntry[] = [
    // Skill lint roots
    {
        id: "skill-github",
        path: ".github/skills",
        matchKind: "directory-prefix",
        primaryConstruct: "skill",
        lintTarget: "skills",
        harnessHints: ["copilot"],
    },
    {
        id: "skill-claude",
        path: ".claude/skills",
        matchKind: "directory-prefix",
        primaryConstruct: "skill",
        lintTarget: "skills",
        harnessHints: ["claude"],
    },
    {
        id: "skill-agents",
        path: ".agents/skills",
        matchKind: "directory-prefix",
        primaryConstruct: "skill",
        lintTarget: "skills",
        harnessHints: ["shared"],
    },
    // Additional skill roots (SKILL.md convention, no alternate layout documented)
    {
        id: "skill-pi",
        path: ".pi/skills",
        matchKind: "directory-prefix",
        primaryConstruct: "skill",
        lintTarget: "skills",
        harnessHints: ["pi"],
    },
    {
        id: "skill-pi-prompts",
        path: ".pi/prompts",
        matchKind: "directory-prefix",
        primaryConstruct: "skill",
        lintTarget: "skills",
        harnessHints: ["pi"],
    },
    // Agent lint root (dual-role: agent + instruction)
    {
        id: "agent-github",
        path: ".github/agents",
        matchKind: "directory-prefix",
        primaryConstruct: "agent",
        secondaryConstructs: ["instruction"],
        lintTarget: "agents",
        harnessHints: ["copilot"],
        instructionFormat: "copilot-agent",
    },
    // Hook lint exact configs
    {
        id: "hook-copilot-agent-shell",
        path: ".github/hooks/agent-shell/hooks.json",
        matchKind: "exact",
        primaryConstruct: "hook",
        lintTarget: "hooks",
        harnessHints: ["copilot"],
        hookPlatform: "copilot",
    },
    {
        id: "hook-claude-settings",
        path: ".claude/settings.json",
        matchKind: "exact",
        primaryConstruct: "hook",
        lintTarget: "hooks",
        harnessHints: ["claude"],
        hookPlatform: "claude",
    },
    {
        id: "hook-claude-settings-local",
        path: ".claude/settings.local.json",
        matchKind: "exact",
        primaryConstruct: "hook",
        lintTarget: "hooks",
        harnessHints: ["claude"],
        hookPlatform: "claude",
    },
    // Doctor-only hook directory prefixes
    {
        id: "hook-github-dir",
        path: ".github/hooks",
        matchKind: "directory-prefix",
        primaryConstruct: "hook",
        lintTarget: "none",
        harnessHints: ["copilot"],
    },
    {
        id: "hook-claude-dir",
        path: ".claude/hooks",
        matchKind: "directory-prefix",
        primaryConstruct: "hook",
        lintTarget: "none",
        harnessHints: ["claude"],
    },
    // Instruction lint locations
    {
        id: "instruction-copilot-root",
        path: ".github/copilot-instructions.md",
        matchKind: "exact",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["copilot"],
        instructionFormat: "copilot-instructions",
    },
    {
        id: "instruction-copilot-scoped",
        path: ".github/instructions",
        matchKind: "directory-prefix",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["copilot"],
        instructionFormat: "copilot-scoped",
        includeSubdirectories: true,
        fileSuffix: ".instructions.md",
    },
    {
        id: "instruction-agents-md",
        path: "AGENTS.md",
        matchKind: "exact",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["shared"],
        instructionFormat: "agents-md",
    },
    {
        id: "instruction-agents-override-md",
        path: "AGENTS.override.md",
        matchKind: "exact",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["codex"],
        instructionFormat: "agents-md",
    },
    {
        id: "instruction-claude-md",
        path: "CLAUDE.md",
        matchKind: "exact",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["claude"],
        instructionFormat: "claude-md",
    },
    {
        id: "instruction-claude-dir-md",
        path: ".claude/CLAUDE.md",
        matchKind: "exact",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["claude"],
        instructionFormat: "claude-md",
    },
    // Personal project memory, usually git-ignored (Claude Code docs: memory)
    {
        id: "instruction-claude-local-md",
        path: "CLAUDE.local.md",
        matchKind: "exact",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["claude"],
        instructionFormat: "claude-md",
    },
    // Modular project rules, loaded from any depth below .claude/rules
    {
        id: "instruction-claude-rules",
        path: ".claude/rules",
        matchKind: "directory-prefix",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["claude"],
        instructionFormat: "claude-md",
        includeSubdirectories: true,
    },
    {
        id: "instruction-claude-dir-agents-md",
        path: ".claude/AGENTS.md",
        matchKind: "exact",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["claude"],
        instructionFormat: "agents-md",
    },
    // Gemini CLI context file, which Copilot and Antigravity also read
    {
        id: "instruction-gemini-md",
        path: "GEMINI.md",
        matchKind: "exact",
        primaryConstruct: "instruction",
        lintTarget: "instructions",
        harnessHints: ["copilot", "antigravity"],
        instructionFormat: "agents-md",
    },
    // Subagent lint root
    {
        id: "subagent-claude",
        path: ".claude/agents",
        matchKind: "directory-prefix",
        primaryConstruct: "subagent",
        lintTarget: "subagents",
        harnessHints: ["claude"],
    },
    {
        id: "agent-claude-commands",
        path: ".claude/commands",
        matchKind: "directory-prefix",
        primaryConstruct: "agent",
        lintTarget: "none",
        harnessHints: ["claude"],
    },
    {
        id: "plugin-codex",
        path: ".codex-plugin",
        matchKind: "directory-prefix",
        primaryConstruct: "plugin",
        lintTarget: "none",
        harnessHints: ["codex"],
    },
] as const;

/**
 * Instruction filenames loaded in subdirectories as well as at the repository
 * root, and the format each is linted as. Case-sensitive. Copilot does not
 * load these from `.github/instructions` (that directory accepts only
 * `*.instructions.md`), so they stay Claude or shared instructions wherever
 * they sit.
 */
const NESTED_INSTRUCTION_FORMATS: ReadonlyMap<string, InstructionFileFormat> =
    new Map<string, InstructionFileFormat>([
        ["CLAUDE.md", "claude-md"],
        ["CLAUDE.local.md", "claude-md"],
        ["AGENTS.md", "agents-md"],
        ["AGENTS.MD", "agents-md"],
        ["agents.md", "agents-md"],
        ["AGENTS.override.md", "agents-md"],
    ]);

export const NESTED_INSTRUCTION_FILENAMES: ReadonlySet<string> = new Set(
    NESTED_INSTRUCTION_FORMATS.keys(),
);

export function isNestedInstructionFilename(fileName: string): boolean {
    return NESTED_INSTRUCTION_FORMATS.has(fileName);
}

/** The format a nested instruction filename is linted as, or null. */
export function nestedInstructionFormat(
    fileName: string,
): InstructionFileFormat | null {
    return NESTED_INSTRUCTION_FORMATS.get(fileName) ?? null;
}

/**
 * True for a `.md` file anywhere below a `.claude/rules/` directory that is
 * not the repository root's own. Claude Code loads a subdirectory's rules
 * on demand, recursively, the same way it loads that directory's CLAUDE.md
 * (https://code.claude.com/docs/en/memory). The path is repository-relative,
 * normalized, and uses `/`. Case-sensitive.
 */
export function isNestedClaudeRulesPath(relativePath: string): boolean {
    if (!relativePath.endsWith(".md")) {
        return false;
    }
    const segments = relativePath.split("/");
    const rulesIndex = nestedClaudeRulesSegmentIndex(segments);
    return rulesIndex !== -1 && rulesIndex < segments.length - 1;
}

/**
 * True for a subdirectory's own `.claude/rules` directory, or any path
 * below it, such as `packages/a/.claude/rules` or
 * `packages/a/.claude/rules/team`. The repository root's `.claude/rules` is
 * not one. Same path form as {@link isNestedClaudeRulesPath}.
 */
export function isWithinNestedClaudeRulesDirectory(
    relativePath: string,
): boolean {
    return nestedClaudeRulesSegmentIndex(relativePath.split("/")) !== -1;
}

/** Index of the `rules` segment of the first non-root `.claude/rules`, or -1. */
function nestedClaudeRulesSegmentIndex(segments: readonly string[]): number {
    for (let index = 1; index + 1 < segments.length; index++) {
        if (segments[index] === ".claude" && segments[index + 1] === "rules") {
            return index + 1;
        }
    }
    return -1;
}

/**
 * Claude memory filenames. Claude Code loads one of these on demand from any
 * directory it reads in, including skill, command, hook, and agent
 * directories (observed on Claude Code 2.1.316), so the directory's own
 * construct does not claim it.
 */
export function isClaudeMemoryFilename(fileName: string): boolean {
    return fileName === "CLAUDE.md" || fileName === "CLAUDE.local.md";
}
