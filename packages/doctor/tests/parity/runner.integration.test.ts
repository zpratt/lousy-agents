import Chance from "chance";
import { describe, expect, it } from "vitest";
import { runProgram, stopLiveRuns } from "./__tests__/engine.js";

const chance = new Chance();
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

describe("D1 parity runner when the test process is stopped", () => {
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
