import type { ArchetypeClassification } from "../entities/archetype.js";
import type { DeclaredIntentArtifact } from "../entities/declared-intent.js";
import type { InventoryRecord } from "../entities/edge-types.js";
import type { Finding } from "../entities/finding.js";
import type { IntentLoadReport } from "../entities/intent-load.js";
import { classifyArchetype } from "./classify-archetype.js";
import { CRITERIA } from "./criteria.js";
import {
    type AmbiguityQuestion,
    detectAmbiguities,
} from "./detect-ambiguities.js";
import {
    type DiscoveryDepthLimit,
    type DiscoveryDirectoryLimit,
    type DiscoveryEntryLimit,
    discoveryLimitFindings,
} from "./discovery-limit-finding.js";
import { evaluate } from "./evaluate-engine.js";
import { applyImportVerdicts } from "./import-edges.js";
import { checksItself } from "./import-judged.js";
import type { ImportVerdicts } from "./import-verdicts.js";
import {
    type McpConfigDefectNotice,
    mcpConfigFindings,
} from "./mcp-config-finding.js";
import type { PresenceVerdicts } from "./presence.js";
import {
    excludedFileFindings,
    type ImportLimitNotice,
    importLimitFindings,
    skippedSymlinkFindings,
    unreadFileFindings,
} from "./scan-notice-findings.js";

export interface LoadedIntent {
    intent: DeclaredIntentArtifact | null;
    report: IntentLoadReport;
}

export interface RepositoryScan {
    records: InventoryRecord[];
    /** Present when the scan stopped at its directory limit, so records may be missing */
    directoryLimit?: DiscoveryDirectoryLimit;
    /** Present when the scan left directories below its depth limit unentered */
    depthLimit?: DiscoveryDepthLimit;
    /** Present when the scan stopped at its entry budget, so records may be missing */
    entryLimit?: DiscoveryEntryLimit;
    /** Present when the scan skipped symbolic links that lead outside the repository */
    skippedOutsideRoot?: readonly string[];
    /** Present when some files had more `@` imports than the scan checks */
    importLimit?: ImportLimitNotice;
    /** Present when the scan could not read some instruction files */
    unreadFiles?: readonly string[];
    /**
     * Present when a recognized MCP config file was there but was not valid
     * JSON, failed the schema, or used a reserved server name. No server
     * record is invented for that file.
     */
    mcpConfigDefects?: readonly McpConfigDefectNotice[];
    /** Present when noshow judged the imports */
    imports?: ImportVerdicts;
    /** Present when noshow judged the presence criteria */
    presence?: PresenceVerdicts;
    /** Files claudeMdExcludes keeps Claude Code from loading */
    excludedFiles?: readonly string[];
}

export interface DoctorRunPorts {
    scanRepository(repoPath: string): Promise<RepositoryScan>;
    readIntent(repoPath: string): Promise<LoadedIntent>;
    elicitIntent?(questions: AmbiguityQuestion[]): Promise<void>;
}

export interface DoctorRunInput {
    repoPath: string;
    summaryOnly: boolean;
}

interface DoctorRunBase {
    records: InventoryRecord[];
    classification: ArchetypeClassification;
    /**
     * Advisory notes about the scan itself, such as stopping at the directory
     * limit. They are present on every kind of run and never block a run.
     */
    scanWarnings: Finding[];
}

export type DoctorRun =
    | (DoctorRunBase & { kind: "summary" })
    | (DoctorRunBase & { kind: "no-constructs" })
    | (DoctorRunBase & {
          kind: "evaluated";
          findings: Finding[];
          intentLoad: IntentLoadReport;
      });

async function loadIntent(
    repoPath: string,
    records: InventoryRecord[],
    classification: ArchetypeClassification,
    ports: DoctorRunPorts,
): Promise<LoadedIntent> {
    const loaded = await ports.readIntent(repoPath);
    if (loaded.report.status !== "absent" || !ports.elicitIntent) {
        return loaded;
    }
    const questions = detectAmbiguities(records, classification);
    if (questions.length === 0) {
        return loaded;
    }
    await ports.elicitIntent(questions);
    return ports.readIntent(repoPath);
}

/**
 * A step after the scan failed. It keeps the scan warnings, so a caller can
 * still say that the scan was cut short before it reports the failure, and
 * the original error as `cause`.
 */
export class DoctorRunFailure extends Error {
    readonly scanWarnings: Finding[];

    constructor(cause: unknown, scanWarnings: Finding[]) {
        super(cause instanceof Error ? cause.message : String(cause), {
            cause,
        });
        this.name = "DoctorRunFailure";
        this.scanWarnings = scanWarnings;
    }
}

async function completeRun(
    input: DoctorRunInput,
    ports: DoctorRunPorts,
    base: DoctorRunBase,
    scan: RepositoryScan,
): Promise<DoctorRun> {
    const { records, classification } = base;
    const configFindings = mcpConfigFindings(scan.mcpConfigDefects ?? []);

    if (input.summaryOnly) {
        return { kind: "summary", ...base };
    }
    if (classification.archetype === "none" && configFindings.length === 0) {
        return { kind: "no-constructs", ...base };
    }

    const loaded = await loadIntent(
        input.repoPath,
        records,
        classification,
        ports,
    );
    const findings = [
        ...evaluate(CRITERIA, {
            records,
            classification,
            intent: loaded.intent,
            intentLoadStatus: loaded.report.status,
            presence: scan.presence,
            imports: scan.imports,
        }),
        ...configFindings,
    ];
    return {
        kind: "evaluated",
        ...base,
        ...(scan.imports
            ? { records: applyImportVerdicts(records, scan.imports) }
            : {}),
        findings,
        intentLoad: loaded.report,
    };
}

/** noshow checks every import of the files it reads, whatever their number. */
function uncheckedImports(
    notice: ImportLimitNotice | undefined,
    verdicts: ImportVerdicts,
): ImportLimitNotice | undefined {
    const files =
        notice?.files.filter((file) => checksItself(file, verdicts)) ?? [];
    return notice && files.length > 0 ? { ...notice, files } : undefined;
}

export async function runDoctor(
    input: DoctorRunInput,
    ports: DoctorRunPorts,
): Promise<DoctorRun> {
    const scan = await ports.scanRepository(input.repoPath);
    const base: DoctorRunBase = {
        records: scan.records,
        classification: classifyArchetype(scan.records),
        scanWarnings: [
            ...discoveryLimitFindings(
                scan.directoryLimit,
                scan.depthLimit,
                scan.entryLimit,
            ),
            ...skippedSymlinkFindings(scan.skippedOutsideRoot ?? []),
            ...importLimitFindings(
                scan.imports
                    ? uncheckedImports(scan.importLimit, scan.imports)
                    : scan.importLimit,
            ),
            ...excludedFileFindings(scan.excludedFiles ?? []),
            ...unreadFileFindings(
                scan.unreadFiles ?? [],
                scan.imports !== undefined,
            ),
        ],
    };
    try {
        return await completeRun(input, ports, base, scan);
    } catch (error: unknown) {
        throw new DoctorRunFailure(error, base.scanWarnings);
    }
}
