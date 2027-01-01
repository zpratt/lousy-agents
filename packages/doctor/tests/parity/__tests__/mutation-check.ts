import { execFile } from "node:child_process";
import {
    cp,
    mkdtemp,
    readFile,
    realpath,
    rm,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
    applyBreak,
    type Break,
    BreaksSchema,
    type Report,
    ReportSchema,
    targetPath,
    verdictFor,
} from "./mutations.js";

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const repository = resolve(here, "../../../../..");
const breaksFile = resolve(here, "../breaks.json");
const SUITE = "packages/doctor/tests/parity/parity.integration";
const OUTPUT_LIMIT = 64 * 1024 * 1024;

function say(line: string): void {
    process.stdout.write(`${line}\n`);
}

async function build(scratch: string): Promise<void> {
    await execFileAsync("npm", ["run", "build", "--workspace=packages/cli"], {
        cwd: scratch,
        maxBuffer: OUTPUT_LIMIT,
    });
}

async function runSuite(
    scratch: string,
    options: readonly string[],
): Promise<Report | undefined> {
    const reportFile = join(scratch, "parity-report.json");
    await rm(reportFile, { force: true });
    const environment = { ...process.env };
    delete environment.UPDATE_PARITY;
    await execFileAsync(
        process.execPath,
        [
            join(scratch, "node_modules/vitest/vitest.mjs"),
            "run",
            "--config",
            "vitest.integration.config.ts",
            SUITE,
            "--reporter=json",
            `--outputFile=${reportFile}`,
            ...options,
        ],
        { cwd: scratch, env: environment, maxBuffer: OUTPUT_LIMIT },
    ).catch(() => undefined);
    try {
        return ReportSchema.parse(
            JSON.parse(await readFile(reportFile, "utf8")),
        );
    } catch {
        return undefined;
    }
}

async function check(scratch: string, change: Break): Promise<string> {
    const target = targetPath(
        scratch,
        await realpath(targetPath(scratch, change.file)),
    );
    const original = await readFile(target, "utf8");
    await writeFile(target, applyBreak(original, change));
    try {
        await build(scratch);
        return verdictFor(await runSuite(scratch, ["--bail=1"]));
    } finally {
        await writeFile(target, original);
    }
}

async function main(wanted: readonly string[]): Promise<void> {
    if (process.getuid?.() === 0) {
        throw new Error(
            "run as a non-root user: root skips the permission trees",
        );
    }
    const listed = BreaksSchema.parse(
        JSON.parse(await readFile(breaksFile, "utf8")),
    );
    const selected = listed.filter(
        (change) =>
            wanted.length === 0 ||
            wanted.some((part) => change.name.includes(part)),
    );
    if (selected.length === 0) {
        throw new Error(`no break is named like ${wanted.join(", ")}`);
    }
    const scratch = await realpath(
        await mkdtemp(join(tmpdir(), "parity-mutation-")),
    );
    try {
        await cp(repository, scratch, {
            recursive: true,
            verbatimSymlinks: true,
            filter: (source) => basename(source) !== ".git",
        });
        await build(scratch);
        const unbroken = await runSuite(scratch, []);
        if (verdictFor(unbroken) !== "survived") {
            throw new Error("the suite does not pass before any break");
        }
        const missed: string[] = [];
        for (const [index, change] of selected.entries()) {
            const verdict = await check(scratch, change).catch(
                (error: unknown) =>
                    `did not run (${error instanceof Error ? error.message : String(error)})`,
            );
            say(`${index + 1}/${selected.length} ${verdict}: ${change.name}`);
            if (verdict !== "caught") {
                missed.push(change.name);
            }
        }
        say(`${selected.length - missed.length} of ${selected.length} caught`);
        if (missed.length > 0) {
            say(`not caught:\n${missed.join("\n")}`);
            process.exitCode = 1;
        }
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

await main(process.argv.slice(2));
