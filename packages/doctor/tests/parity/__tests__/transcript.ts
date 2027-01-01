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

const CLOCK = String.raw`\d{1,2}:\d{2}:\d{2}(?: [AP]M)?`;
const PADDED_CLOCK = new RegExp(` {2,}${CLOCK}$`, "u");
const LEADING_CLOCK = new RegExp(String.raw`^\[${CLOCK}\]`, "u");
const PADDED_LINE_LENGTH = 990;
const STACK_FRAME = /^\s+at .+:\d+:\d+\)?(?: \{)?$/;
const WARNING = /^(?: WARN |\[warn\]) /;
const DOCUMENTED_EXIT_CODES = [0, 1, 2];

function maskClock(output: string): string {
    return output
        .split("\n")
        .map((line) => {
            const text = line.replace(/\r$/u, "");
            if (text.length < PADDED_LINE_LENGTH) {
                return line;
            }
            return line
                .replace(text, () =>
                    text.replace(PADDED_CLOCK, `<clock ${text.length}>`),
                )
                .replace(LEADING_CLOCK, "[<clock>]");
        })
        .join("\n");
}

export function toEntry(
    invocation: Invocation,
    result: EngineResult,
    base: string,
): Entry {
    const lines = (text: string) =>
        (invocation.terminal ? maskClock(text) : text)
            .replaceAll(base, "<tmp>")
            .split("\n");
    return {
        invocation: describeInvocation(invocation),
        exitCode: result.exitCode,
        stdout: lines(result.stdout),
        stderr: lines(result.stderr),
    };
}

export function requireRecordable(transcript: Transcript): void {
    for (const entry of transcript) {
        const crashed =
            !DOCUMENTED_EXIT_CODES.includes(entry.exitCode) ||
            [...entry.stdout, ...entry.stderr].some((line) =>
                STACK_FRAME.test(line.replace(/\r$/u, "")),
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
