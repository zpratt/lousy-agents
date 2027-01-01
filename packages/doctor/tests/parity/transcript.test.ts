import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Chance from "chance";
import { describe, expect, it } from "vitest";
import { runProgram } from "./__tests__/engine.js";
import { record } from "./__tests__/record.js";
import {
    type Entry,
    requireRecordable,
    toEntry,
} from "./__tests__/transcript.js";

const chance = new Chance();
const PROGRAM_PROMPT = `${chance.word()}?`;
const SLEEPS_THROUGH_SIGTERM = [
    "import signal, sys, time",
    "signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))",
    "time.sleep(30)",
].join("\n");

function entry(overrides: Partial<Entry> = {}): Entry {
    return {
        invocation: `doctor --${chance.word()}`,
        exitCode: 0,
        stdout: [chance.sentence()],
        stderr: [""],
        ...overrides,
    };
}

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

function asked(stdout: string) {
    return toEntry(
        { args: [], terminal: { prompt: PROGRAM_PROMPT, keys: "y" } },
        { exitCode: 0, stdout, stderr: "" },
        chance.guid(),
    ).stdout;
}

describe("D1 parity recording", () => {
    describe.each([0, 1, 2])("when a run exits %i", (exitCode) => {
        it("should accept it", () => {
            expect(() =>
                requireRecordable([entry({ exitCode })]),
            ).not.toThrow();
        });
    });

    describe.each([
        { crash: "an undocumented exit code", change: { exitCode: 134 } },
        {
            crash: "a stack trace on stderr",
            change: {
                exitCode: 1,
                stderr: ["    at run (file:///cli.js:1:2)"],
            },
        },
        {
            crash: "a stack frame that opens its properties",
            change: {
                exitCode: 1,
                stderr: ["    at open (node:fs:1:2) {"],
            },
        },
        {
            crash: "a system error without frames",
            change: {
                exitCode: 1,
                stderr: ["[Error: EACCES: permission denied] {"],
            },
        },
    ])("when a run ends with $crash", ({ change }) => {
        it("should refuse it", () => {
            expect(() => requireRecordable([entry(change)])).toThrow(
                "refusing to record a crash",
            );
        });
    });
});

describe("D1 parity recording to a file", () => {
    describe("when the run crashed", () => {
        it("should refuse and leave the file alone", async () => {
            const directory = await mkdtemp(join(tmpdir(), "parity-"));
            const path = join(directory, "expected.json");
            const before = chance.sentence();
            await writeFile(path, before);

            const recording = record(path, [entry({ exitCode: 134 })]);

            await expect(recording).rejects.toThrow("refusing to record");
            expect(await readFile(path, "utf8")).toBe(before);
            await rm(directory, { recursive: true });
        });
    });
});

describe("D1 parity terminal facts", () => {
    const question = `${chance.sentence()} Is this intentional?`;
    const report = chance.sentence();
    const prompt = `❯ ${question}\r\n○ Yes / ● No\r\n✔ ${question}\r\n`;

    describe("when a question is drawn and answered", () => {
        it("should keep the whole question once, where it was asked", () => {
            expect(asked(`${prompt}${report}\r\n`)).toEqual([
                `asked: ${question}`,
                report,
            ]);
        });
    });

    describe("when the question changes or moves", () => {
        it.each([
            {
                change: "other words",
                output: `❯ ${chance.sentence()} Is this intentional?\n${report}\n`,
            },
            { change: "the report first", output: `${report}\n${prompt}` },
        ])("should differ for $change", ({ output }) => {
            expect(asked(output)).not.toEqual(asked(`${prompt}${report}\n`));
        });
    });

    describe("when a line starts with a check mark of its own", () => {
        it("should keep it", () => {
            expect(asked("✔ No findings.\n")).toEqual(["✔ No findings."]);
        });
    });
});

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
