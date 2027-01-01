import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Chance from "chance";
import { describe, expect, it, vi } from "vitest";
import { runProgram, stopLiveRuns } from "./__tests__/engine.js";

const chance = new Chance();
const interruptedRun = fileURLToPath(
    new URL("./__tests__/interrupted-run.ts", import.meta.url),
);
const options = { timeout: 10_000, interval: 50 };
const PROGRAM_PROMPT = `${chance.word()}?`;
const SURVIVES_HANG_UP = [
    "import signal, time",
    "signal.signal(signal.SIGHUP, signal.SIG_IGN)",
    "time.sleep(30)",
].join("\n");
const SLEEPS_THROUGH_SIGTERM = [
    "import signal, sys, time",
    "signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))",
    "time.sleep(30)",
].join("\n");

function run(
    script: string,
    terminal?: { prompt: string; keys: string },
    timeoutMs?: number,
) {
    return runProgram(
        "python",
        ["-I", "-c", script],
        {
            args: [],
            cwd: process.cwd(),
            baseEnvironment: process.env,
            ...(terminal ? { terminal } : {}),
        },
        timeoutMs,
    );
}

describe("D1 parity runner with a program that is not Node", () => {
    describe("when it asks a question on a terminal", () => {
        it("should see a terminal and send it the keys", async () => {
            const result = await run(
                [
                    "import sys",
                    "assert sys.stdin.isatty() and sys.stdout.isatty()",
                    `print("${PROGRAM_PROMPT}", end="", flush=True)`,
                    `print("got", input())`,
                ].join("\n"),
                { prompt: PROGRAM_PROMPT, keys: "y\r" },
            );

            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain("got y");
        });
    });

    describe("when a signal stops it", () => {
        it.each([
            { name: "without a terminal", terminal: undefined },
            {
                name: "on a terminal",
                terminal: { prompt: PROGRAM_PROMPT, keys: "y" },
            },
        ])("should reject the run $name", async ({ terminal }) => {
            await expect(
                run("import os; os.kill(os.getpid(), 9)", terminal),
            ).rejects.toThrow("was stopped by");
        });
    });

    describe("when it asks through /dev/tty", () => {
        it("should reach the test terminal", async () => {
            const result = await run(
                [
                    `tty = open("/dev/tty", "w")`,
                    `print("${PROGRAM_PROMPT}", end="", file=tty, flush=True)`,
                    `print("got", open("/dev/tty").readline().strip())`,
                ].join("\n"),
                { prompt: PROGRAM_PROMPT, keys: "y\r" },
            );

            expect(result.stdout).toContain("got y");
        });
    });

    describe("when it hangs, then exits cleanly on SIGTERM", () => {
        it.each([
            { name: "without a terminal", terminal: undefined },
            {
                name: "on a terminal",
                terminal: { prompt: PROGRAM_PROMPT, keys: "y" },
            },
        ])("should reject the run $name", async ({ terminal }) => {
            await expect(
                run(SLEEPS_THROUGH_SIGTERM, terminal, 1_000),
            ).rejects.toThrow("timed out");
        });
    });
});

function isRunning(pid: number): boolean {
    const { stdout } = spawnSync("ps", ["-o", "stat=", "-p", `${pid}`], {
        encoding: "utf8",
    });
    return stdout.trim() !== "" && !stdout.trim().startsWith("Z");
}

describe("D1 parity runner with git hidden from the engine", () => {
    describe("when the PATH holds no programs", () => {
        it.each([
            { name: "without a terminal", terminal: undefined },
            {
                name: "on a terminal",
                terminal: { prompt: PROGRAM_PROMPT, keys: "y" },
            },
        ])("should still start Python $name", async ({ terminal }) => {
            const result = await runProgram("python", ["-I", "-c", "pass"], {
                args: [],
                cwd: process.cwd(),
                baseEnvironment: Object.fromEntries([["PATH", "/nonexistent"]]),
                ...(terminal ? { terminal } : {}),
            });

            expect(result.exitCode).toBe(0);
        });
    });
});

describe("D1 parity runner when the test process is stopped", () => {
    describe.each(["SIGINT", "SIGTERM", "exit"] as const)(
        "when it ends on %s with a run still going",
        (stop) => {
            it("should stop the engine and end as it was told", async ({
                onTestFinished,
            }) => {
                const directory = await mkdtemp(join(tmpdir(), "parity-"));
                const pidFile = join(directory, "pid");
                const parent = spawn(
                    process.execPath,
                    ["--import", "tsx", interruptedRun, pidFile, stop],
                    { stdio: "ignore" },
                );
                const ended = new Promise((done) =>
                    parent.on("close", (code, signal) =>
                        done({ code, signal }),
                    ),
                );
                let engine = 0;
                onTestFinished(async () => {
                    parent.kill("SIGKILL");
                    if (engine > 0 && isRunning(engine)) {
                        process.kill(engine, "SIGKILL");
                    }
                    await rm(directory, { recursive: true });
                });
                engine = Number(
                    await vi.waitFor(() => readFile(pidFile, "utf8"), options),
                );

                if (stop !== "exit") {
                    parent.kill(stop);
                }
                expect(await ended).toEqual(
                    stop === "exit"
                        ? { code: 0, signal: null }
                        : { code: null, signal: stop },
                );
                await vi.waitUntil(() => !isRunning(engine), options);
                expect(isRunning(engine)).toBe(false);
            }, 20_000);
        },
    );

    describe("when a run is still going", () => {
        it.each([
            { name: "without a terminal", terminal: undefined },
            {
                name: "on a terminal",
                terminal: { prompt: PROGRAM_PROMPT, keys: "y" },
            },
        ])(
            "should stop it $name",
            async ({ terminal }) => {
                const running = run(SURVIVES_HANG_UP, terminal);
                await new Promise((resume) => setTimeout(resume, 1_000));

                stopLiveRuns();

                await expect(running).rejects.toThrow("was stopped by");
            },
            10_000,
        );
    });
});
