/**
 * End-to-end checks for mid-line `@` imports through the built CLI.
 *
 * NOTE: These tests run `packages/cli/dist/index.js`, so the project must be
 * built first (`npm run build`). They are skipped when it is missing.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import Chance from "chance";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const chance = new Chance();

const distPath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "dist",
    "index.js",
);
const distExists = existsSync(distPath); // nosemgrep: avoid-exists-sync

const TEST_TIMEOUT_MS = 60_000;
const RUNS = 3;
const BUDGET_MS = 5_000;
const MAX_LINT_JSON_BYTES = 64 * 1024;
const ONE_MIB = 1024 * 1024;
const FULLWIDTH_COMMERCIAL_AT = "＠";

const PROSE_MENTIONS = [
    "# Project",
    "",
    "## Commands",
    "",
    "Run npm test before you commit.",
    "",
    "ping @reviewer when the change is ready",
    "see @types/node for the type definitions",
    "email a@b.com with questions",
    "handle @john.doe owns the release",
    "release @v2.0 ships next week",
    "Shared rules (@AGENTS.md) apply.",
    "the @/components alias resolves in Vite",
    "",
].join("\n");

interface CommandResult {
    readonly exitCode: number;
    readonly stdout: string;
}

interface LintDiagnosticJson {
    readonly ruleId?: string;
    readonly filePath: string;
    readonly message: string;
    readonly line: number;
}

interface DoctorReportJson {
    readonly inventory: readonly unknown[];
    readonly edges: readonly unknown[];
    readonly findings: ReadonlyArray<{ readonly criterionId: string }>;
}

async function runCli(
    repoDir: string,
    args: readonly string[],
): Promise<CommandResult> {
    try {
        const result = await execFileAsync(
            process.execPath,
            [distPath, ...args],
            { cwd: repoDir, maxBuffer: 16 * ONE_MIB },
        );
        return { exitCode: 0, stdout: result.stdout };
    } catch (error: unknown) {
        const failed = error as { code?: number; stdout?: string };
        return { exitCode: failed.code ?? 1, stdout: failed.stdout ?? "" };
    }
}

async function makeRepo(label: string, claudeMd: string): Promise<string> {
    const root = await realpath(
        await mkdtemp(join(tmpdir(), `mid-line-${label}-${chance.guid()}`)),
    );
    await writeFile(join(root, "CLAUDE.md"), claudeMd);
    return root;
}

async function lintDiagnostics(root: string): Promise<LintDiagnosticJson[]> {
    const result = await runCli(root, [
        "lint",
        "--instructions",
        "--format",
        "json",
    ]);
    return JSON.parse(result.stdout) as LintDiagnosticJson[];
}

async function doctorReport(root: string): Promise<DoctorReportJson> {
    const result = await runCli(root, ["doctor", "--format", "json"]);
    return JSON.parse(result.stdout) as DoctorReportJson;
}

function withoutRoot(value: unknown, root: string): string {
    return JSON.stringify(value).split(root).join("<root>");
}

async function fastestRunMs(run: () => Promise<unknown>): Promise<number> {
    const durations: number[] = [];
    for (let attempt = 0; attempt < RUNS; attempt += 1) {
        const start = performance.now();
        await run();
        durations.push(performance.now() - start);
    }
    return Math.min(...durations);
}

describe.skipIf(!distExists)("mid-line @ imports through the CLI", () => {
    describe("when CLAUDE.md mentions @ in prose that names no file", () => {
        let proseRoot: string;
        let controlRoot: string;

        beforeAll(async () => {
            proseRoot = await makeRepo("prose", PROSE_MENTIONS);
            controlRoot = await makeRepo(
                "control",
                PROSE_MENTIONS.replaceAll("@", FULLWIDTH_COMMERCIAL_AT),
            );
        });

        afterAll(async () => {
            await rm(proseRoot, { recursive: true, force: true });
            await rm(controlRoot, { recursive: true, force: true });
        });

        it(
            "should lint it exactly as the same text with no @ tokens",
            async () => {
                const prose = await lintDiagnostics(proseRoot);
                const control = await lintDiagnostics(controlRoot);

                expect(
                    prose.filter((d) =>
                        d.ruleId?.startsWith("instruction/import"),
                    ),
                ).toEqual([]);
                expect(withoutRoot(prose, proseRoot)).toBe(
                    withoutRoot(control, controlRoot),
                );
            },
            TEST_TIMEOUT_MS,
        );

        it(
            "should give doctor the same report as the same text with no @ tokens",
            async () => {
                const prose = await doctorReport(proseRoot);
                const control = await doctorReport(controlRoot);

                expect(prose.edges).toEqual([]);
                expect(withoutRoot(prose, proseRoot)).toBe(
                    withoutRoot(control, controlRoot),
                );
            },
            TEST_TIMEOUT_MS,
        );
    });

    describe("when CLAUDE.md is one MiB of mid-line @ tokens", () => {
        let root: string;

        beforeAll(async () => {
            const line = `${"x @a ".repeat(13_107)}\n`;
            const content = line.repeat(Math.floor(ONE_MIB / line.length));
            root = await makeRepo("dense", content);
        });

        afterAll(async () => {
            await rm(root, { recursive: true, force: true });
        });

        it(
            "should lint within five seconds with at most one size diagnostic and small JSON output",
            async () => {
                const elapsed = await fastestRunMs(() =>
                    runCli(root, [
                        "lint",
                        "--instructions",
                        "--format",
                        "json",
                    ]),
                );
                const result = await runCli(root, [
                    "lint",
                    "--instructions",
                    "--format",
                    "json",
                ]);
                const diagnostics = JSON.parse(
                    result.stdout,
                ) as LintDiagnosticJson[];

                expect(elapsed).toBeLessThan(BUDGET_MS);
                expect(
                    diagnostics.filter(
                        (d) => d.ruleId === "instruction/import-size-exceeded",
                    ).length,
                ).toBeLessThanOrEqual(1);
                expect(Buffer.byteLength(result.stdout)).toBeLessThan(
                    MAX_LINT_JSON_BYTES,
                );
            },
            TEST_TIMEOUT_MS,
        );

        it(
            "should run doctor within five seconds with one import-limit finding",
            async () => {
                const elapsed = await fastestRunMs(() =>
                    runCli(root, ["doctor", "--format", "json"]),
                );
                const report = await doctorReport(root);

                expect(elapsed).toBeLessThan(BUDGET_MS);
                expect(
                    report.findings.filter(
                        (finding) =>
                            finding.criterionId === "import-limit-reached",
                    ),
                ).toHaveLength(1);
            },
            TEST_TIMEOUT_MS,
        );
    });
});
