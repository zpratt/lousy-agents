# Lousy Agents

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/zpratt/lousy-agents/badge)](https://scorecard.dev/viewer/?uri=github.com/zpratt/lousy-agents)

**Turn "lousy" AI outputs into production-grade code.**

![Demo](media/demo.gif)

## TL;DR

Lousy Agents is a set of published npm packages for agentic software development, with `@lousy-agents/cli` as the main entry point. Run `npx @lousy-agents/cli init` to create a new project with testing, linting, and GitHub Copilot configuration. Run `npx @lousy-agents/cli copilot-setup` in existing projects to generate a workflow that gives Copilot your environment context. Add `@lousy-agents/mcp` for MCP integrations and `@lousy-agents/agent-shell` for npm script telemetry when you need them.

---

Lousy Agents is an npm workspace monorepo that publishes focused packages for scaffolding, MCP integrations, and npm script telemetry. The CLI package gives you a production-ready development environment with testing, linting, and AI assistant configuration in one command.

## Quick Start

```bash
# Scaffold a new webapp project (no install required)
npx @lousy-agents/cli init --kind webapp

# Or use interactive mode to choose your project type
npx @lousy-agents/cli init

# Generate GitHub Copilot setup workflow from your project configuration
npx @lousy-agents/cli copilot-setup
```

## Table of Contents

- [Start Here](#start-here)
- [Who This Is For](#who-this-is-for)
- [Why This Exists](#why-this-exists)
- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
- [Contributing](#contributing)
- [Roadmap](#roadmap)
- [Documentation](#documentation)
- [Reference Examples](#reference-examples)

## Start Here

If you're adopting Lousy Agents for the first time, use this order:

1. **Scaffold a project** with `npx @lousy-agents/cli init`
2. **Add repository-specific setup** with `npx @lousy-agents/cli copilot-setup`
3. **Add deeper integrations only if you need them**:
   - `@lousy-agents/mcp` for MCP clients like VS Code and hosted Copilot
   - `@lousy-agents/agent-shell` for npm script telemetry

Lousy Agents is an npm workspace monorepo. Most users only need one published package at a time:

| Package | Install / Run | Use it when |
| --------- | ---------------- | ------------- |
| `@lousy-agents/cli` | `npx @lousy-agents/cli init` | You want the scaffolding CLI for new or existing projects |
| `@lousy-agents/mcp` | `npx -y -p @lousy-agents/mcp lousy-agents-mcp` | You want Lousy Agents tools available through an MCP client |
| `@lousy-agents/agent-shell` | `npm install -g @lousy-agents/agent-shell` | You want an audit trail for npm script execution |
| `@lousy-agents/lint` | `npm install @lousy-agents/lint` | You want programmatic lint checks in your own tooling or web app |

## Who This Is For

- **Software Engineers**: Frustrated by inconsistent AI output and looking for proven patterns to improve results.
- **Curious Beginners**: Interested in AI-assisted coding but unsure how to set things up for success.
- **Team Leads**: Exploring how to standardize AI tooling across a team or project.
- **Platform Engineers**: Need to automate project scaffolding in scripts or CI/CD pipelines.

No prior experience with coding agents is required—just curiosity and a willingness to experiment.

## Why This Exists

AI coding assistants work best when given clear constraints. Without structure, they guess—and often guess wrong. Lousy Agents provides the scaffolding they need to succeed:

- **Instructions & Specs**: Templates that clearly communicate your intent, so agents produce code that matches your vision.
- **Feedback Loops**: Pre-configured testing ([Vitest](https://vitest.dev/)) and linting ([Biome](https://biomejs.dev/)) that let agents catch and fix their own mistakes immediately.
- **Copilot Configuration**: Settings and workflows that ground AI assistants in your specific engineering standards.

## Features

### CLI Commands

- **[`init`](docs/init.md)** - Scaffold new projects with testing, linting, and Copilot configuration
- **[`new`](docs/new.md)** - Create new resources like custom GitHub Copilot agents
- **[`lint`](docs/lint.md)** - Validate skills, agents, hook configurations, and instruction files
- **[`doctor`](docs/doctor.md)** - Inventory multi-harness agentic config, classify composition archetype, and evaluate preconditions
- **[`copilot-setup`](docs/copilot-setup.md)** - Generate GitHub Actions workflows for Copilot environment setup
- **[`init-hooks`](docs/lessons.md#init-hooks)** - Wire Claude Code hooks for lesson injection and capture

### MCP Server

- **[MCP Server](docs/mcp-server.md)** - Model Context Protocol server for AI assistant integration

### Companion Tools

- **[agent-shell](packages/agent-shell/README.md)** - A flight recorder for npm script execution with policy-based command blocking. Records independent telemetry of what scripts ran, who initiated them, and whether they succeeded. Run `agent-shell policy --init` to scan your project and generate a ready-to-use policy and hook configuration — with optional AI-powered analysis via the Copilot SDK and `@lousy-agents/mcp`.

- **[@lousy-agents/lint](packages/lint/README.md)** - Programmatic lint API for skill, agent, hook, and instruction files. Use this package to integrate lint checks into your own tools, web apps, or CI pipelines.

![agent-shell demo](media/agent-shell.gif)

### Agent Lessons

An automatic knowledge system for Claude Code that injects project-specific lessons before file edits and captures new findings at session end. Lessons are committed as Markdown files with YAML frontmatter under `.lousy-agents/lessons/` and validated with `lousy-agents lint lessons`. Set up with one command:

```bash
npx @lousy-agents/cli init-hooks
```

See the [Agent Lessons docs](docs/lessons.md) for the full schema and hook reference.

### Spec-Driven Development

A methodology where you write clear specifications *first*, giving agents precise requirements to implement—rather than vague prompts. Each scaffolded project includes instruction files for writing specs and tests.

### Non-Interactive Mode

Use the `--kind` flag to skip prompts and integrate into scripts or automation:

```bash
npx @lousy-agents/cli init --kind webapp  # No prompts, perfect for CI/CD
```

## Installation

Most users do not need to clone this repository. Start with the published package that matches your use case.

### `@lousy-agents/cli`

No installation required! Use npx to run directly:

```bash
npx @lousy-agents/cli init
```

For frequent use, install globally:

```bash
npm install -g @lousy-agents/cli
```

### `@lousy-agents/mcp`

Run the MCP server without installing it permanently:

```bash
npx -y -p @lousy-agents/mcp lousy-agents-mcp
```

### `@lousy-agents/agent-shell`

Install agent-shell globally (required — npm needs the shim on `PATH` before `npm install` runs):

```bash
npm install -g @lousy-agents/agent-shell
```

### `@lousy-agents/lint`

```bash
npm install @lousy-agents/lint
```

## Usage

For detailed documentation on each command, see:

- **[`init` command](docs/init.md)** - Scaffold new projects
- **[`new` command](docs/new.md)** - Create new resources
- **[`lint` command](docs/lint.md)** - Validate skills, agents, hook configurations, and instruction files
- **[`doctor` command](docs/doctor.md)** - Diagnose multi-harness agentic configuration
- **[`copilot-setup` command](docs/copilot-setup.md)** - Generate Copilot workflows
- **[`init-hooks` command](docs/lessons.md#init-hooks)** - Wire Claude Code hooks for agent lessons
- **[MCP Server](docs/mcp-server.md)** - AI assistant integration

### Quick Examples

**Create a new webapp:**

```bash
npx @lousy-agents/cli init --kind webapp
```

**Create a custom Copilot agent:**

```bash
npx @lousy-agents/cli new --copilot-agent security
```

**Generate Copilot setup workflow:**

```bash
npx @lousy-agents/cli copilot-setup
```

**Lint skills, agents, hooks, and instructions:**

```bash
npx @lousy-agents/cli lint
```

**Diagnose multi-harness agentic configuration:**

```bash
npx @lousy-agents/cli doctor
npx @lousy-agents/cli doctor --format json --ci
```

## Contributing

This repository is an npm workspace monorepo with packages for the CLI, MCP server, core logic, GitHub Action integration, and agent-shell.

```bash
npm install
mise run ci && npm run build
```

Use the root install to work on all workspace packages together. The root `npm run build` command builds the publishable packages: `packages/cli`, `packages/mcp`, and `packages/agent-shell`.

[mise](https://mise.jdx.dev/) installs every tool at the exact version `mise.toml` pins, Node and Python included (there is no `.nvmrc`), and `mise.lock` records the checksum of each download it can (not for npm and pipx tools, which it records by version). If you installed the Python-based lint tools before Python was pinned, they still run on your system Python. Reinstall them once against the pinned Python:

```bash
mise install --force pipx:semgrep pipx:check-jsonschema pipx:graphifyy pipx:yamllint
```

After you change a pin in `mise.toml` by hand, run `mise lock` and commit `mise.lock`; CI fails when the two disagree. Renovate runs `mise lock` itself for the pins it moves.

## Roadmap

| Feature | Status |
| --------- | -------- |
| Scaffolding for webapps | ✅ Complete |
| Scaffolding for REST APIs | ✅ Complete |
| Scaffolding for CLI | ✅ Complete |
| Scaffolding for GraphQL APIs | Not Started |
| Copilot setup package manager install steps | ✅ Complete |
| Copilot agent and skill scaffolding | ✅ Complete |
| Agent skill frontmatter linting | ✅ Complete |
| Agent and instruction quality linting | ✅ Complete |
| Hook configuration linting | ✅ Complete |
| Policy-based command blocking (agent-shell) | ✅ Complete |
| AI-powered policy initialization (agent-shell) | ✅ Complete |
| MCP server package | ✅ Complete |
| Claude Code web environment setup | ✅ Complete |
| Agent lesson system (context injection & capture) | ✅ Complete |
| Multi-harness configuration doctor (inventory, edges, archetype, CI JSON) | ✅ Shipped (spine; intent/capability gates and some harness depth still Partial) |

## Documentation

- **[Start with `init`](docs/init.md)** - Scaffold a project with the CLI
- **[Then `copilot-setup`](docs/copilot-setup.md)** - Generate workflow setup for existing repositories
- **[`new` Command](docs/new.md)** - Create new resources after your scaffold is in place
- **[`lint` Command](docs/lint.md)** - Validate skills, agents, hook configurations, and instruction files
- **[`doctor` Command](docs/doctor.md)** - Diagnose multi-harness agentic configuration and composition
- **[Agent Lessons](docs/lessons.md)** - Accumulate durable knowledge across Claude Code sessions
- **[MCP Server](docs/mcp-server.md)** - Configure the separately published `@lousy-agents/mcp` package
- **[agent-shell](packages/agent-shell/README.md)** - Add npm script telemetry
- **[@lousy-agents/lint API](packages/lint/README.md)** - Programmatic lint API for your own tools
- **[@lousy-agents/agentic-doctor](packages/doctor/README.md)** - Doctor package landing page

## Reference Examples

The repository includes fully working reference implementations in the CLI workspace:

- **[packages/cli/ui/copilot-with-react](packages/cli/ui/copilot-with-react)** - Next.js + TypeScript webapp with pre-configured testing (Vitest), linting (Biome), GitHub Copilot instructions, and Dev Container configuration.
- **[packages/cli/api/copilot-with-fastify](packages/cli/api/copilot-with-fastify)** - Fastify + TypeScript REST API with Kysely, PostgreSQL, Testcontainers integration testing, and Dev Container configuration.
- **[packages/cli/cli/copilot-with-citty](packages/cli/cli/copilot-with-citty)** - Citty + TypeScript CLI with pre-configured testing (Vitest), linting (Biome), GitHub Copilot instructions, and Dev Container configuration.

Launch a GitHub Codespace to instantly spin up any of these environments and experiment with spec-driven development.
