/**
 * MCP Server for Copilot Setup Steps workflow management.
 *
 * This is a Layer 3 (Adapters) component that:
 * - Handles MCP protocol communication
 * - Routes tool calls to appropriate handlers
 * - Does NOT contain business logic
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readPackageVersion } from "./package-version.js";
import {
    analyzeActionVersionsHandler,
    analyzeInstructionQualityHandler,
    type CreateWorkflowHandler,
    createClaudeCodeWebSetupHandler,
    createCopilotSetupWorkflowHandler,
    discoverEnvironmentHandler,
    discoverFeedbackLoopsHandler,
    discoverWorkflowSetupActionsHandler,
    type ResolveActionsHandler,
    readCopilotSetupWorkflowHandler,
    resolveActionVersionsHandler,
    type ToolHandler,
    validateInstructionCoverageHandler,
} from "./tools/index.js";

/**
 * Resolved version schema for input validation.
 */
const resolvedVersionSchema = z.object({
    action: z.string().describe("Action name (e.g., 'actions/setup-node')"),
    sha: z
        .string()
        .regex(/^[0-9a-f]{40}$/i, "sha must be a full 40-character commit SHA")
        .describe("Full 40-character commit SHA for the action version"),
    versionTag: z
        .string()
        .regex(
            /^[A-Za-z0-9][A-Za-z0-9._+/-]*$/,
            "versionTag must be a single-line version tag",
        )
        .describe("Version tag (e.g., 'v4.0.0')"),
});

/**
 * Shared input schema for tools that operate on a target directory.
 */
const targetDirInputSchema = {
    targetDir: z
        .string()
        .min(1, "Target directory cannot be empty")
        .optional()
        .describe(
            "Target directory to operate on. Defaults to current working directory.",
        ),
};

/**
 * Extended input schema for create_copilot_setup_workflow tool.
 */
const createWorkflowInputSchema = {
    ...targetDirInputSchema,
    resolvedVersions: z
        .array(resolvedVersionSchema)
        .optional()
        .describe(
            "Array of resolved action versions with SHA and tag. Use this to provide SHA-pinned versions after looking them up.",
        ),
};

/**
 * Input schema for resolve_action_versions tool.
 */
const resolveActionsInputSchema = {
    ...targetDirInputSchema,
    actions: z
        .array(z.string())
        .optional()
        .describe(
            "List of action names to resolve (e.g., ['actions/setup-node']). If not provided, returns common setup actions.",
        ),
    resolvedVersions: z
        .array(resolvedVersionSchema)
        .optional()
        .describe("Array of already-resolved versions to filter out."),
};

/**
 * Tool configuration for registration.
 */
interface ToolConfig {
    name: string;
    description: string;
    handler: ToolHandler | CreateWorkflowHandler | ResolveActionsHandler;
    inputSchema: Record<string, z.ZodTypeAny>;
}

/**
 * All available MCP tools.
 */
const TOOLS: ToolConfig[] = [
    {
        name: "discover_environment",
        description:
            "Discover environment configuration files (mise.toml, version files like .nvmrc, .python-version, etc.) in a target directory",
        handler: discoverEnvironmentHandler,
        inputSchema: targetDirInputSchema,
    },
    {
        name: "discover_workflow_setup_actions",
        description:
            "Discover setup actions used in existing GitHub Actions workflows in a target directory",
        handler: discoverWorkflowSetupActionsHandler,
        inputSchema: targetDirInputSchema,
    },
    {
        name: "discover_feedback_loops",
        description:
            "Discover npm scripts from package.json and CLI tools from GitHub Actions workflows, mapping them to SDLC feedback loop phases (test, build, lint, format, security, etc.)",
        handler: discoverFeedbackLoopsHandler,
        inputSchema: targetDirInputSchema,
    },
    {
        name: "validate_instruction_coverage",
        description:
            "Validate that repository instruction files (the same files analyze_instruction_quality discovers: .github/copilot-instructions.md, .github/instructions/**/*.instructions.md, .github/agents/*.md, AGENTS.md, AGENTS.override.md, CLAUDE.md, CLAUDE.local.md, GEMINI.md, .claude/CLAUDE.md, .claude/AGENTS.md, .claude/rules/**/*.md, .md files under a subdirectory's .claude/rules/, and CLAUDE.md, CLAUDE.local.md, AGENTS.md or AGENTS.override.md in any subdirectory) document all mandatory feedback loop scripts and tools. Returns coverage percentage and suggestions for missing documentation.",
        handler: validateInstructionCoverageHandler,
        inputSchema: targetDirInputSchema,
    },
    {
        name: "read_copilot_setup_workflow",
        description:
            "Read the existing Copilot Setup Steps workflow (copilot-setup-steps.yml or .yaml) from a target directory",
        handler: readCopilotSetupWorkflowHandler,
        inputSchema: targetDirInputSchema,
    },
    {
        name: "create_copilot_setup_workflow",
        description:
            "Create or update the Copilot Setup Steps workflow (copilot-setup-steps.yml) based on detected environment configuration. Returns actions needing version resolution and instructions for SHA-pinning.",
        handler: createCopilotSetupWorkflowHandler,
        inputSchema: createWorkflowInputSchema,
    },
    {
        name: "create_claude_code_web_setup",
        description:
            "Create or update Claude Code web environment setup (.claude/settings.json with SessionStart hooks and CLAUDE.md documentation) based on detected environment configuration.",
        handler: createClaudeCodeWebSetupHandler,
        inputSchema: targetDirInputSchema,
    },
    {
        name: "analyze_action_versions",
        description:
            "Analyze GitHub Action versions used across all workflow files in a target directory",
        handler: analyzeActionVersionsHandler,
        inputSchema: targetDirInputSchema,
    },
    {
        name: "resolve_action_versions",
        description:
            "Get version resolution metadata for GitHub Actions. Returns lookup URLs and instructions for the LLM to fetch latest versions and SHA-pin them. Can be called independently of workflow creation.",
        handler: resolveActionVersionsHandler,
        inputSchema: resolveActionsInputSchema,
    },
    {
        name: "analyze_instruction_quality",
        description:
            "Analyze the structural quality of feedback loop documentation in instruction files. Assesses structural context, execution clarity, and loop completeness across all supported instruction formats.",
        handler: analyzeInstructionQualityHandler,
        inputSchema: targetDirInputSchema,
    },
];

/**
 * Registers all MCP tools on the server.
 */
function registerTools(server: McpServer): void {
    // TypeScript has deep type inference issues with MCP SDK generics
    const registerTool = server.registerTool.bind(server) as unknown as (
        name: string,
        config: {
            description: string;
            inputSchema: Record<string, z.ZodTypeAny>;
        },
        handler: ToolHandler | CreateWorkflowHandler | ResolveActionsHandler,
    ) => void;

    for (const tool of TOOLS) {
        registerTool(
            tool.name,
            {
                description: tool.description,
                inputSchema: tool.inputSchema,
            },
            tool.handler,
        );
    }
}

/**
 * Creates and configures the MCP server with all tools.
 */
export function createMcpServer(): McpServer {
    const server = new McpServer({
        name: "lousy-agents",
        version: readPackageVersion(),
    });

    registerTools(server);

    return server;
}

// Re-export tool handlers for testing
export {
    analyzeActionVersionsHandler,
    analyzeInstructionQualityHandler,
    createClaudeCodeWebSetupHandler,
    createCopilotSetupWorkflowHandler,
    discoverEnvironmentHandler,
    discoverFeedbackLoopsHandler,
    discoverWorkflowSetupActionsHandler,
    readCopilotSetupWorkflowHandler,
    resolveActionVersionsHandler,
    validateInstructionCoverageHandler,
} from "./tools/index.js";
