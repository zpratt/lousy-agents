import { externalImportMessage } from "@lousy-agents/core/entities/external-import-message.js";
import type { ArchetypeClassification } from "../entities/archetype.js";
import type {
    Criterion,
    EdgePresentArgs,
    ExternalImportArgs,
    FileExistsArgs,
} from "../entities/criteria-schema.js";
import type { DeclaredIntentArtifact } from "../entities/declared-intent.js";
import type {
    Edge,
    EdgeMalformedReason,
    InventoryRecord,
} from "../entities/edge-types.js";
import type { Finding } from "../entities/finding.js";
import {
    type IntentLoadStatus,
    isIntentRejected,
} from "../entities/intent-load.js";
import { importFindings } from "./import-findings.js";
import type { ImportVerdicts } from "./import-verdicts.js";
import {
    NOSHOW_DESCRIPTIONS,
    OWN_RULE_NOTE,
    type PresenceVerdicts,
} from "./presence.js";

interface EvaluationContext {
    records: InventoryRecord[];
    classification: ArchetypeClassification;
    intent: DeclaredIntentArtifact | null;
    /** How the intent file load went; omitted means absent when intent is null. */
    intentLoadStatus?: IntentLoadStatus;
    /** Present when noshow judged the imports */
    imports?: ImportVerdicts | undefined;
    /** Present when noshow judged the presence criteria */
    presence?: PresenceVerdicts | undefined;
}

/**
 * The artifact is authoritative: a parsed intent means loaded, and a null
 * intent can never be loaded. The status only refines why intent is null.
 */
function resolveIntentLoadStatus(ctx: EvaluationContext): IntentLoadStatus {
    if (ctx.intent !== null) return "loaded";
    const status = ctx.intentLoadStatus;
    return status === undefined || status === "loaded" ? "absent" : status;
}

function makeIntentFinding(criterion: Criterion): Finding {
    return {
        id: makeId(criterion.id, "all:intent"),
        criterionId: criterion.id,
        targetId: "all:intent",
        severity: criterion.severity,
        category: criterion.category,
        classification: criterion.classification,
        intentGated: false,
        assumedIntent: true,
        description: criterion.description,
    };
}

function makeId(criterionId: string, targetId: string): string {
    return `${criterionId}:${targetId}`;
}

function pathCoversRecord(
    recordPath: string,
    required: string,
    matchBasename: boolean,
): boolean {
    if (recordPath === required) {
        return true;
    }
    const prefix = required.endsWith("/") ? required : `${required}/`;
    if (recordPath.startsWith(prefix)) {
        return true;
    }
    return (
        matchBasename &&
        !required.includes("/") &&
        recordPath.endsWith(`/${required}`)
    );
}

/** The finding that one of doctor's harness files is not there. */
function makeMissingFinding(
    criterion: Criterion,
    harness: string,
    description: string,
): Finding {
    return {
        id: makeId(criterion.id, `${harness}:all`),
        criterionId: criterion.id,
        targetId: `${harness}:all`,
        severity: criterion.severity,
        category: criterion.category,
        classification: criterion.classification,
        intentGated: false,
        assumedIntent: false,
        description,
    };
}

function checkFileExists(
    criterion: Criterion,
    args: FileExistsArgs,
    ctx: EvaluationContext,
): Finding[] {
    const { harness, paths } = args;
    const matchBasename = args.matchBasename === true;

    const anyMatch = ctx.records.some((r) =>
        paths.some((p) => pathCoversRecord(r.path, p, matchBasename)),
    );

    if (!anyMatch) {
        return [makeMissingFinding(criterion, harness, criterion.description)];
    }

    return [];
}

function checkIntentArtifactAbsent(
    criterion: Criterion,
    ctx: EvaluationContext,
): Finding[] {
    const hasRecords = ctx.records.length > 0;
    const isAbsent = resolveIntentLoadStatus(ctx) === "absent";

    return hasRecords && isAbsent ? [makeIntentFinding(criterion)] : [];
}

function checkIntentArtifactRejected(
    criterion: Criterion,
    ctx: EvaluationContext,
): Finding[] {
    const hasRecords = ctx.records.length > 0;
    const isRejected = isIntentRejected(resolveIntentLoadStatus(ctx));

    return hasRecords && isRejected ? [makeIntentFinding(criterion)] : [];
}

/** Reasons an import resolves outside the working directory rather than being missing. */
const EXTERNAL_IMPORT_REASONS: readonly EdgeMalformedReason[] = [
    "home",
    "absolute",
    "path-traversal",
    "symlink-outside",
];

/** An edge with no reason counts as a missing target. */
function hasMalformedReason(
    edge: Edge,
    reasons: readonly EdgeMalformedReason[] | undefined,
): boolean {
    return (
        reasons === undefined ||
        reasons.includes(edge.reason ?? "missing-target")
    );
}

function isExternalImport(edge: Edge): boolean {
    return (
        edge.type === "hard-import" &&
        edge.malformed &&
        edge.reason !== undefined &&
        EXTERNAL_IMPORT_REASONS.includes(edge.reason)
    );
}

function externalImportFinding(
    criterion: Criterion,
    harness: string,
    sourcePath: string,
    edge: Edge,
): Finding {
    const targetId = `${harness}:${sourcePath}:${edge.target}`;
    return {
        id: makeId(criterion.id, targetId),
        criterionId: criterion.id,
        targetId,
        severity: criterion.severity,
        category: criterion.category,
        classification: criterion.classification,
        intentGated: false,
        assumedIntent: false,
        description: externalImportMessage(
            edge.target,
            edge.reason === "home" ? "home" : "outside-working-directory",
        ),
    };
}

/** One finding per import that resolves outside the working directory. */
function checkExternalImports(
    criterion: Criterion,
    args: ExternalImportArgs,
    ctx: EvaluationContext,
): Finding[] {
    return ctx.records
        .filter((r) => r.harness === args.fromHarness)
        .flatMap((record) =>
            record.edges
                .filter(isExternalImport)
                .map((edge) =>
                    externalImportFinding(
                        criterion,
                        args.fromHarness,
                        record.path,
                        edge,
                    ),
                ),
        );
}

function checkEdgePresent(
    criterion: Criterion,
    args: EdgePresentArgs,
    ctx: EvaluationContext,
): Finding[] {
    const fromRecords = ctx.records.filter(
        (r) => r.harness === args.fromHarness,
    );

    const hasMalformedEdges = fromRecords.some((r) =>
        r.edges.some(
            (e) =>
                e.malformed &&
                (args.edgeType === undefined || e.type === args.edgeType) &&
                hasMalformedReason(e, args.malformedReasons),
        ),
    );

    if (hasMalformedEdges) {
        return [
            {
                id: makeId(criterion.id, `${args.fromHarness}:malformed`),
                criterionId: criterion.id,
                targetId: `${args.fromHarness}:malformed`,
                severity: criterion.severity,
                category: criterion.category,
                classification: criterion.classification,
                intentGated: false,
                assumedIntent: false,
                description: criterion.description,
            },
        ];
    }

    return [];
}

function checkEdgeDirection(
    criterion: Criterion,
    args: EdgePresentArgs,
    ctx: EvaluationContext,
): Finding[] {
    const fromRecords = ctx.records.filter(
        (r) => r.harness === args.fromHarness,
    );
    const toRecords = ctx.records.filter((r) => r.harness === args.toHarness);
    const toPaths = new Set(toRecords.map((r) => r.path));

    const hasDirectedEdge = fromRecords.some((r) =>
        r.edges.some(
            (e) =>
                !e.malformed &&
                (args.edgeType === undefined || e.type === args.edgeType) &&
                typeof e.direction.to === "string" &&
                toPaths.has(e.direction.to),
        ),
    );

    if (!hasDirectedEdge) {
        return [
            {
                id: makeId(
                    criterion.id,
                    `${args.fromHarness}:${args.toHarness}`,
                ),
                criterionId: criterion.id,
                targetId: `${args.fromHarness}:${args.toHarness}`,
                severity: criterion.severity,
                category: criterion.category,
                classification: criterion.classification,
                intentGated: false,
                assumedIntent: false,
                description: criterion.description,
            },
        ];
    }

    return [];
}

function checkArchetypeIs(
    criterion: Criterion,
    ctx: EvaluationContext,
): Finding[] {
    return [
        {
            id: makeId(criterion.id, `all:${ctx.classification.archetype}`),
            criterionId: criterion.id,
            targetId: `all:${ctx.classification.archetype}`,
            severity: criterion.severity,
            category: criterion.category,
            classification: criterion.classification,
            intentGated: false,
            assumedIntent: false,
            description: criterion.description,
        },
    ];
}

function checkEdgeDirectionExists(
    criterion: Criterion,
    args: EdgePresentArgs,
    ctx: EvaluationContext,
): Finding[] {
    const fromRecords = ctx.records.filter(
        (r) => r.harness === args.fromHarness,
    );
    const toRecords = ctx.records.filter((r) => r.harness === args.toHarness);
    const toPaths = new Set(toRecords.map((r) => r.path));

    const hasEdge = fromRecords.some((r) =>
        r.edges.some(
            (e) =>
                !e.malformed &&
                (args.edgeType === undefined || e.type === args.edgeType) &&
                typeof e.direction.to === "string" &&
                toPaths.has(e.direction.to),
        ),
    );

    if (hasEdge) {
        return [
            {
                id: makeId(
                    criterion.id,
                    `${args.fromHarness}:${args.toHarness}`,
                ),
                criterionId: criterion.id,
                targetId: `${args.fromHarness}:${args.toHarness}`,
                severity: criterion.severity,
                category: criterion.category,
                classification: criterion.classification,
                intentGated: false,
                assumedIntent: false,
                description: criterion.description,
            },
        ];
    }

    return [];
}

function checkCapabilityDeclared(
    criterion: Criterion,
    ctx: EvaluationContext,
): Finding[] {
    if (!criterion.capability || ctx.intent === null) return [];

    const isDeclared = ctx.intent.desiredCapabilities.includes(
        criterion.capability,
    );
    if (!isDeclared) {
        return [
            {
                id: makeId(criterion.id, `all:${criterion.capability}`),
                criterionId: criterion.id,
                targetId: `all:${criterion.capability}`,
                severity: criterion.severity,
                category: criterion.category,
                classification: criterion.classification,
                intentGated: true,
                assumedIntent: false,
                description: criterion.description,
            },
        ];
    }

    return [];
}

export function evaluate(
    criteria: readonly Criterion[],
    ctx: EvaluationContext,
): Finding[] {
    const findings: Finding[] = [];

    for (const criterion of criteria) {
        if (
            criterion.appliesToArchetype &&
            criterion.appliesToArchetype !== "all" &&
            ctx.classification.archetype !== criterion.appliesToArchetype
        ) {
            continue;
        }

        // Not behind the harness check: noshow says which files it judged.
        if (ctx.imports && criterion.id === "malformed-claude-import") {
            findings.push(...importFindings(ctx.imports, ctx.records));
            continue;
        }

        if (
            ctx.imports &&
            (criterion.id === "unread-claude-import" ||
                criterion.id === "external-claude-import")
        ) {
            continue;
        }

        const verdict = ctx.presence?.get(criterion.id);
        if (verdict === "present" || verdict === "not-in-use") {
            continue;
        }

        const harnesses = new Set(ctx.records.map((r) => r.harness));
        if (
            criterion.appliesToHarness !== "all" &&
            !harnesses.has(criterion.appliesToHarness)
        ) {
            continue;
        }

        // After the harness check: noshow also counts files doctor does not
        // read, such as a Git hook, and one of those alone must not fail a run.
        if (verdict === "missing") {
            findings.push(
                makeMissingFinding(
                    criterion,
                    criterion.appliesToHarness,
                    NOSHOW_DESCRIPTIONS.get(criterion.id) ??
                        criterion.description,
                ),
            );
            continue;
        }

        switch (criterion.checkMethod) {
            case "inventory.fileExists": {
                const own = checkFileExists(
                    criterion,
                    criterion.checkArgs as FileExistsArgs,
                    ctx,
                );
                findings.push(
                    ...(ctx.presence?.get(criterion.id) === "undecided"
                        ? own.map((finding) => ({
                              ...finding,
                              description: `${finding.description} ${OWN_RULE_NOTE}`,
                          }))
                        : own),
                );
                break;
            }
            case "intent.artifactAbsent": {
                findings.push(...checkIntentArtifactAbsent(criterion, ctx));
                break;
            }
            case "inventory.edgePresent": {
                findings.push(
                    ...checkEdgePresent(
                        criterion,
                        criterion.checkArgs as EdgePresentArgs,
                        ctx,
                    ),
                );
                break;
            }
            case "inventory.externalImport": {
                findings.push(
                    ...checkExternalImports(
                        criterion,
                        criterion.checkArgs as ExternalImportArgs,
                        ctx,
                    ),
                );
                break;
            }
            case "inventory.edgeDirection": {
                findings.push(
                    ...checkEdgeDirection(
                        criterion,
                        criterion.checkArgs as EdgePresentArgs,
                        ctx,
                    ),
                );
                break;
            }
            case "inventory.archetypeIs": {
                findings.push(...checkArchetypeIs(criterion, ctx));
                break;
            }
            case "inventory.edgeDirectionExists": {
                findings.push(
                    ...checkEdgeDirectionExists(
                        criterion,
                        criterion.checkArgs as EdgePresentArgs,
                        ctx,
                    ),
                );
                break;
            }
            case "intent.capabilityDeclared": {
                findings.push(...checkCapabilityDeclared(criterion, ctx));
                break;
            }
            case "intent.artifactRejected": {
                findings.push(...checkIntentArtifactRejected(criterion, ctx));
                break;
            }
            default:
                break;
        }
    }

    return findings;
}
