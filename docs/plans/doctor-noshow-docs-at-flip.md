# Text for `docs/doctor.md` when doctor runs on noshow

Apply this in the change that makes noshow the default (#1791). None of it is
true of a released `doctor` before then, so `docs/doctor.md` does not carry it
yet.

## Criteria reference: change these rows

- `missing-claude-md`: fires when Claude Code is used (a `.claude/` file that
  means so, such as settings, a skill, a command, a subagent or any other `.md`
  file there) and the repository has no `CLAUDE.md`, `CLAUDE.local.md`,
  `AGENTS.md` or `.claude/rules/` file in any folder. A file that git ignores or
  that is under `node_modules/` or `dist/` does not count. A `.claude/` folder
  alone no longer satisfies it. A file that `claudeMdExcludes` names still
  counts.
- `missing-agents-md`: `.agents/skills/` no longer asks for `AGENTS.md`, also
  beside `CLAUDE.md` or `GEMINI.md`. `.codex/` still does.
- `missing-copilot-instructions`: `.vscode/mcp.json` no longer asks for Copilot
  instructions.
- `malformed-claude-import`: also fires for a missing import in the middle of a
  line, in an `AGENTS.md` that Claude Code loads, and in an imported file. For
  files Claude Code reads imports in, the description names the file, line and
  fix. Replace "every missing target fails": a line Claude Code does not read as
  an import, a command or skill path that is right from the repository root or
  that leaves it, a path followed by a line number, and a command or skill
  mention of a file under a folder doctor never scans do not fail.
- `unread-claude-import`: no longer reported for an import of a folder, or of a
  hard-linked file.

## Criteria reference: add these rows

| Criterion | Harness | Severity | Classification | When it fires |
| --- | --- | --- | --- | --- |
| `too-deep-claude-import` | claude | high | defect | An import more than four hops deep, which Claude Code never loads. |
| `shadowed-claude-import` | claude | high | defect | An import Claude Code takes for loaded already and never loads. |
| `broken-claude-mention` | claude | high | defect | An `@` mention Claude Code cannot resolve although doctor's own check passes it, such as a file that sits beside a skill. A mention of a file that is nowhere stays `malformed-claude-import` or `suspect-claude-import`. |
| `suspect-claude-import` | claude | medium | advisory | An `@` path that names no file Claude Code can load and may not be meant as an import, such as one followed by a line number. |
| `excluded-agent-file` | all | medium | advisory | A `CLAUDE.md` or rules file that `claudeMdExcludes` keeps Claude Code from loading. Its imports are not checked. |

## Exit codes and CI

- Add `suspect-claude-import` and `excluded-agent-file` to the advisories that
  never fail the command.
- Add: exit `3` means doctor could not finish and prints no report. This happens
  when a limit is reached that could leave an import, mention or presence result
  out, when the engine cannot run, or when a link reaches a file in the
  repository by a path that goes outside it. The message says what to do. The
  depth limit still gives `discovery-limit-reached` and a report; the limit of
  10,000 directories no longer stops the scan.

## What It Inventories

- Findings can name files and imports that `edges` does not list.
- Replace "Doctor judges direct `@` imports in `claude`-harness files only" with:
  doctor judges imports as Claude Code loads them, through imported files and an
  `AGENTS.md` that Claude Code loads.
- A `.claude/` file that Claude Code does not load on its own, such as a subagent
  or an output style that nothing imports, is still checked for direct imports.
- The 256-import limit and the `instruction-file-unread` statement that a file's
  imports are not reported hold only for files doctor checks itself. A
  hard-linked `CLAUDE.md` is now checked.
- `claudeMdExcludes` in `.claude/settings.json` turns these checks off for the
  `CLAUDE.md` and rules files it names. Commands, skills and subagents it names
  are still checked.
