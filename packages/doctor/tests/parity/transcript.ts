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

export function toEntry(
    invocation: Invocation,
    result: EngineResult,
    base: string,
): Entry {
    const lines = (text: string) => text.replaceAll(base, "<tmp>").split("\n");
    return {
        invocation: describeInvocation(invocation),
        exitCode: result.exitCode,
        stdout: lines(result.stdout),
        stderr: lines(result.stderr),
    };
}
