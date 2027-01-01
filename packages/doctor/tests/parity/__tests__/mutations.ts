import { isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";

export const BreaksSchema = z
    .array(
        z.strictObject({
            name: z.string().min(1),
            file: z.string().min(1),
            find: z.string().min(1),
            replace: z.string(),
        }),
    )
    .min(1);

export type Break = z.infer<typeof BreaksSchema>[number];

export const ReportSchema = z.object({
    success: z.boolean(),
    numFailedTests: z.number(),
});

export type Report = z.infer<typeof ReportSchema>;

export type Verdict = "caught" | "survived" | "did not run";

export function targetPath(root: string, file: string): string {
    const target = resolve(root, file);
    const inside = relative(root, target);
    if (inside.startsWith("..") || isAbsolute(inside)) {
        throw new Error(`${file} is outside the repository`);
    }
    return target;
}

export function applyBreak(source: string, change: Break): string {
    const parts = source.split(change.find);
    if (parts.length !== 2) {
        throw new Error(
            `${change.name}: expected the text once in ${change.file}, found it ${parts.length - 1} times`,
        );
    }
    return parts.join(change.replace);
}

export function verdictFor(report: Report | undefined): Verdict {
    if (report === undefined) {
        return "did not run";
    }
    if (report.numFailedTests > 0) {
        return "caught";
    }
    return report.success ? "survived" : "did not run";
}
