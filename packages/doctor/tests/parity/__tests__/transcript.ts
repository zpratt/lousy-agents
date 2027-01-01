import { z } from "zod";
import type { EngineResult, Invocation } from "./engine.js";

export const STREAMS = ["exitCode", "stdout", "stderr"] as const;

export const TranscriptSchema = z.array(
    z.object({
        invocation: z.string(),
        exitCode: z.number(),
        stdout: z.array(z.string()),
        stderr: z.array(z.string()),
    }),
);

export type Transcript = z.infer<typeof TranscriptSchema>;
export type Entry = Transcript[number];

export function describeInvocation(invocation: Invocation): string {
    const environment = Object.entries(invocation.environment ?? {}).map(
        ([key, value]) => `${key}=${value}`,
    );
    const terminal = invocation.terminal
        ? [`(terminal, keys ${JSON.stringify(invocation.terminal.keys)})`]
        : [];
    return [...environment, "doctor", ...invocation.args, ...terminal].join(
        " ",
    );
}

const CURSOR_SEQUENCE = new RegExp(
    `${String.fromCharCode(27)}\\[(?:\\?25[hl]|\\d*[ABCDJK])`,
    "g",
);
const PROMPT_DRAWING = /^[○●] Yes \/ [○●] No$/u;
const ASKING = /^❯ /u;
const ANSWERED = /^✔ /u;
const TERMINAL_CLOCK = / {2,}\d{1,2}:\d{2}:\d{2}(?: [AP]M)?$/u;
const PADDED_LINE_LENGTH = 990;
const STACK_FRAME = /^\s+at .+:\d+:\d+\)?(?: \{)?$/;
const WARNING = /^(?: WARN |\[warn\]) /;
const DOCUMENTED_EXIT_CODES = [0, 1, 2];

function withoutClock(output: string): string {
    return output
        .replaceAll("\r", "")
        .split("\n")
        .map((line) =>
            line.length >= PADDED_LINE_LENGTH
                ? line.replace(TERMINAL_CLOCK, "")
                : line,
        )
        .join("\n");
}

function terminalFacts(output: string): string[] {
    const asked = new Set<string>();
    let prompting = false;
    return output
        .replaceAll("\r", "")
        .split("\n")
        .flatMap((raw) => {
            const line = raw.replace(CURSOR_SEQUENCE, "");
            if (ASKING.test(line)) {
                const question = line.replace(ASKING, "");
                asked.add(question);
                prompting = true;
                return [`asked: ${question}`];
            }
            if (ANSWERED.test(line) && asked.has(line.replace(ANSWERED, ""))) {
                prompting = false;
                return [];
            }
            const onlyMovedCursor = raw !== "" && line === "";
            const drawing =
                onlyMovedCursor ||
                PROMPT_DRAWING.test(line.trim()) ||
                (prompting && line === "");
            return drawing ? [] : [line];
        });
}

export function toEntry(
    invocation: Invocation,
    result: EngineResult,
    base: string,
): Entry {
    const lines = (text: string) => text.replaceAll(base, "<tmp>").split("\n");
    const { terminal } = invocation;
    const stdout = terminal
        ? terminalFacts(withoutClock(result.stdout))
        : result.stdout.split("\n");
    const stderr = terminal ? withoutClock(result.stderr) : result.stderr;
    return {
        invocation: describeInvocation(invocation),
        exitCode: result.exitCode,
        stdout: lines(stdout.join("\n")),
        stderr: lines(stderr),
    };
}

export function requireRecordable(transcript: Transcript): void {
    for (const entry of transcript) {
        const crashed =
            !DOCUMENTED_EXIT_CODES.includes(entry.exitCode) ||
            [...entry.stdout, ...entry.stderr].some((line) =>
                STACK_FRAME.test(line),
            ) ||
            entry.stderr.some(
                (line) => line.trim() !== "" && !WARNING.test(line),
            );
        if (crashed) {
            throw new Error(
                `refusing to record a crash of ${entry.invocation}: ${entry.stderr.join("\n")}`,
            );
        }
    }
}
