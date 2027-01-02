// biome-ignore-all lint/style/useNamingConvention: noshow's wire names
import { z } from "zod";

const NoticeSchema = z.looseObject({
    code: z.string(),
    path: z.string(),
    incomplete: z.boolean(),
    detail: z
        .looseObject({
            limit: z.string().optional(),
            rule_id: z.string().optional(),
            assumption: z.string().optional(),
            reason: z.string().optional(),
            line: z.number().optional(),
            column: z.number().optional(),
            fix: z.string().optional(),
        })
        .optional(),
});

export type Notice = z.infer<typeof NoticeSchema>;

export const ScanAnswerSchema = z.object({
    schema_version: z.literal("1"),
    report: z.looseObject({
        spec_version: z.string(),
        notices: z.array(NoticeSchema),
        findings: z.array(z.looseObject({ rule_id: z.string() })),
        facts: z.looseObject({
            files: z.array(z.string()),
            edges: z
                .array(
                    z.looseObject({
                        status: z.string(),
                        to: z.string().optional(),
                        target: z.looseObject({ text: z.string() }),
                    }),
                )
                .optional(),
        }),
    }),
});

export type Report = z.infer<typeof ScanAnswerSchema>["report"];
