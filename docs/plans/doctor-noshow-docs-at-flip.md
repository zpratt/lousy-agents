# Text for `docs/doctor.md` when doctor runs on noshow

Apply this in the change that makes noshow the default (#1791). None of it is
true of a released `doctor` before then, so `docs/doctor.md` does not carry it
yet.

## Criteria reference: change these rows

- `missing-claude-md`: fires when Claude Code is used (any `.claude/` file that
  means so, such as settings, a skill, a command or a subagent) and there are no
  instructions for it to load. A `.claude/` folder alone no longer satisfies it.
  `CLAUDE.local.md` alone, or `.claude/rules/` in any folder, does.
- `missing-agents-md`: `.agents/skills/` alone no longer asks for `AGENTS.md`.
- `missing-copilot-instructions`: `.vscode/mcp.json` alone no longer asks for
  Copilot instructions.
- `malformed-claude-import`: also fires for a missing import in the middle of a
  line, in `AGENTS.md`, and in an imported file. Its description names the file,
  line and fix.

## Criteria reference: add these rows

| Criterion | Harness | Severity | Classification | When it fires |
| --- | --- | --- | --- | --- |
| `too-deep-claude-import` | claude | high | defect | An import more than four hops deep, which Claude Code never loads. |
| `shadowed-claude-import` | claude | high | defect | An import Claude Code takes for loaded already and never loads. |
| `broken-claude-mention` | claude | high | defect | An `@` mention, in a command or skill for example, that Claude Code cannot resolve. A command or skill mention is read from the repository root. |
| `suspect-claude-import` | claude | medium | advisory | An `@` path that names no file Claude Code can load and may not be meant as an import, such as one followed by a line number. |
| `excluded-agent-file` | all | medium | advisory | A file that `claudeMdExcludes` keeps Claude Code from loading. It is not checked. |

## Exit codes and CI

- Add `suspect-claude-import` and `excluded-agent-file` to the advisories that
  never fail the command.
- Add: exit `3` means doctor could not finish and prints no report, for example
  when a scan limit is reached or the platform has no engine. The message says
  what to do.

## What It Inventories

- Findings can name files and imports that `edges` does not list. noshow judges
  the imports and `edges` records what doctor's inventory reads.
- Replace "Doctor judges direct `@` imports in `claude`-harness files only" with:
  doctor judges imports as Claude Code loads them, through imported files and
  `AGENTS.md`.
- A `.claude/` file that noshow does not read, such as a subagent or an output
  style that nothing imports, is still checked by doctor's own direct check.
- `claudeMdExcludes` in `.claude/settings.json` turns these checks off for the
  files it names.
