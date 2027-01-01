import Chance from "chance";
import { describe, expect, it } from "vitest";
import { runCommand } from "./__tests__/engine.js";
import { type Entry, requireRecordable } from "./__tests__/transcript.js";

const chance = new Chance();
const SHELL_PROMPT = `${chance.word()}?`;

function entry(overrides: Partial<Entry> = {}): Entry {
    return {
        invocation: `doctor --${chance.word()}`,
        exitCode: 0,
        stdout: [chance.sentence()],
        stderr: [""],
        ...overrides,
    };
}

function run(script: string, terminal?: { prompt: string; keys: string }) {
    return runCommand(["sh", "-c", script], {
        args: [],
        cwd: process.cwd(),
        baseEnvironment: process.env,
        ...(terminal ? { terminal } : {}),
    });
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
    ])("when a run ends with $crash", ({ change }) => {
        it("should refuse it", () => {
            expect(() => requireRecordable([entry(change)])).toThrow(
                "refusing to record a crash",
            );
        });
    });
});

describe("D1 parity runner with a program that is not Node", () => {
    describe("when it asks a question on a terminal", () => {
        it("should see a terminal and send it the keys", async () => {
            const result = await run(
                `test -t 0 && test -t 1 && printf '%s' '${SHELL_PROMPT}' && read -r answer && echo "got $answer"`,
                { prompt: SHELL_PROMPT, keys: "y\r" },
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
                terminal: { prompt: SHELL_PROMPT, keys: "y" },
            },
        ])("should reject the run $name", async ({ terminal }) => {
            await expect(run("kill -9 $$", terminal)).rejects.toThrow(
                "was stopped by",
            );
        });
    });
});
