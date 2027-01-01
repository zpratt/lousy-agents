import { z } from "zod";
import { type Entry, STREAMS, type Transcript } from "./transcript.js";

export const ENGINES = ["typescript", "noshow"] as const;

export const ExceptionsSchema = z.array(
    z.strictObject({
        engine: z.enum(ENGINES),
        tree: z.string().min(1),
        invocation: z.string().min(1),
        stream: z.enum(STREAMS),
        actual: z.union([z.number(), z.array(z.string())]),
        reason: z.string().min(1),
        approvedBy: z.literal("zach"),
    }),
);

export type ParityException = z.infer<typeof ExceptionsSchema>[number];

export interface Comparison {
    readonly differences: string[];
    readonly unused: ParityException[];
}

function same(left: Entry[keyof Entry], right: Entry[keyof Entry]): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
}

export function compareTranscripts(
    engine: string,
    tree: string,
    expected: Transcript,
    actual: Transcript,
    exceptions: readonly ParityException[],
): Comparison {
    const unused = new Set(
        exceptions.filter(
            (item) => item.engine === engine && item.tree === tree,
        ),
    );
    const differences: string[] = [];
    const names = new Set(
        [...expected, ...actual].map((entry) => entry.invocation),
    );
    for (const name of names) {
        const [before, ...moreBefore] = expected.filter(
            (entry) => entry.invocation === name,
        );
        const [after, ...moreAfter] = actual.filter(
            (entry) => entry.invocation === name,
        );
        if (
            before === undefined ||
            after === undefined ||
            moreBefore.length + moreAfter.length > 0
        ) {
            differences.push(`${name}: not exactly once in both transcripts`);
            continue;
        }
        for (const stream of STREAMS) {
            if (same(before[stream], after[stream])) {
                continue;
            }
            const approved = [...unused].find(
                (item) =>
                    item.invocation === name &&
                    item.stream === stream &&
                    same(item.actual, after[stream]),
            );
            if (approved) {
                unused.delete(approved);
            } else {
                differences.push(`${name}: ${stream} differs`);
            }
        }
    }
    return { differences, unused: [...unused] };
}
