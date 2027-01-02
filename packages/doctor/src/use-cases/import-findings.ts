/** Doctor's import findings, made from what noshow judged and doctor's own edges. */

import { externalImportMessage } from "@lousy-agents/core/entities/external-import-message.js";
import type { InventoryRecord } from "../entities/edge-types.js";
import type { Finding } from "../entities/finding.js";
import { COMMAND_OR_SKILL, checksItself } from "./import-judged.js";
import type {
    ImportVerdicts,
    JudgedImport,
    SilentFailure,
} from "./import-verdicts.js";

const MAX_PLACES = 10;

type GroupedId =
    | "unread-claude-import"
    | "suspect-claude-import"
    | "broken-claude-mention"
    | "shadowed-claude-import"
    | "too-deep-claude-import"
    | "malformed-claude-import";

interface Place {
    readonly path: string;
    readonly line: number;
    readonly text: string;
}

const GROUPED: Readonly<
    Record<
        GroupedId,
        Pick<Finding, "severity" | "classification"> & { lead: string }
    >
> = {
    "malformed-claude-import": {
        severity: "high",
        classification: "defect",
        lead: "A Claude @import reference points to a file inside the repository that does not exist.",
    },
    "too-deep-claude-import": {
        severity: "high",
        classification: "defect",
        lead: "Claude Code follows imports only four hops deep, so it never loads these.",
    },
    "shadowed-claude-import": {
        severity: "high",
        classification: "defect",
        lead: "Claude Code takes these imports for loaded already and never loads them.",
    },
    "broken-claude-mention": {
        severity: "high",
        classification: "defect",
        lead: "Claude Code loads nothing for these @ mentions.",
    },
    "suspect-claude-import": {
        severity: "medium",
        classification: "advisory",
        lead: "These @ paths name no file that Claude Code can load, and they may not be meant as imports.",
    },
    "unread-claude-import": {
        severity: "medium",
        classification: "advisory",
        lead: "These Claude @imports point to files that doctor does not read, so nothing here checks their content.",
    },
};

/** The file an edge names: noshow leaves a `#section` out of a path. */
export function fileOf(target: string): string {
    return target.replace(/#.*$/, "");
}

function key(path: string, target: string | undefined): string {
    return JSON.stringify([path, target]);
}

const OUTSIDE_REASONS: readonly string[] = [
    "home",
    "absolute",
    "path-traversal",
    "symlink-outside",
];

const UNREAD_REASONS: readonly string[] = [
    "hard-link",
    "not-regular",
    "too-large",
    "unreadable",
];

/** The imports doctor's own parser finds to name a file that is not there. */
function ownFailures(records: readonly InventoryRecord[]) {
    return records
        .filter((record) => record.harness === "claude")
        .flatMap((record) =>
            record.edges
                .filter(
                    (edge) =>
                        edge.type === "hard-import" &&
                        edge.malformed &&
                        (edge.reason ?? "missing-target") === "missing-target",
                )
                .map((edge) => ({
                    path: record.path,
                    target: fileOf(edge.target),
                })),
        );
}

function groupOf(
    judged: JudgedImport,
    failsToday: (path: string) => boolean,
): GroupedId | undefined {
    if (judged.rule === "external" || judged.rule === "outside-notice") {
        return undefined;
    }
    if (judged.rule === "unread") {
        return "unread-claude-import";
    }
    if (judged.places.some((place) => failsToday(place.path))) {
        return "malformed-claude-import";
    }
    if (judged.rule === "too-deep" && judged.blocking) {
        return "too-deep-claude-import";
    }
    if (judged.rule === "shadowed" && judged.blocking) {
        return "shadowed-claude-import";
    }
    if (judged.rule === "mention" && judged.blocking) {
        return "broken-claude-mention";
    }
    const newlyFails = judged.rule === "malformed" && judged.blocking;
    if (newlyFails) {
        return "malformed-claude-import";
    }
    return judged.blocking ? undefined : "suspect-claude-import";
}

/** noshow's wording without its name, and with a way out of a failing finding. */
function advice(judged: JudgedImport, fails: boolean): string {
    const text = `${judged.problem} ${judged.remediation}`
        .replaceAll("Noshow", "Doctor")
        .replaceAll("noshow", "doctor");
    return fails
        ? text.replace(
              /the mention can stay:[^.]*\./,
              "write it without the @ or put it in a code span.",
          )
        : text;
}

function placesOf(judged: JudgedImport, fails: boolean): Place[] {
    return judged.places.map(({ path, line }) => ({
        path,
        line: line ?? 0,
        text: `${path}${line === undefined ? "" : `:${line}`} ${judged.written}: ${advice(judged, fails)}`,
    }));
}

function grouped(
    id: GroupedId,
    places: readonly Place[],
    leftOut: number,
): Finding {
    const { lead, severity, classification } = GROUPED[id];
    const ordered = [...places].sort(
        (a, b) => a.path.localeCompare(b.path) || a.line - b.line,
    );
    const more = leftOut + Math.max(0, ordered.length - MAX_PLACES);
    return {
        id: `${id}:claude:malformed`,
        criterionId: id,
        targetId: "claude:malformed",
        severity,
        category: "malformed-reference",
        classification,
        intentGated: false,
        assumedIntent: false,
        description: [
            lead,
            ...ordered.slice(0, MAX_PLACES).map((place) => place.text),
            ...(more > 0 ? [`and ${more} more`] : []),
        ].join(" "),
    };
}

/**
 * One finding for each outside location: noshow's, else doctor's own check of
 * a command or skill, else the notice noshow leaves.
 */
function externalFindings(
    verdicts: ImportVerdicts,
    records: readonly InventoryRecord[],
): Finding[] {
    const found = new Map<string, Finding>();
    const report = (path: string, target: string, line?: number) => {
        const id = `external-claude-import:claude:${path}:${target}`;
        if (found.has(id)) {
            return;
        }
        found.set(id, {
            id,
            criterionId: "external-claude-import",
            targetId: `claude:${path}:${target}`,
            severity: "medium",
            category: "malformed-reference",
            classification: "advisory",
            intentGated: false,
            assumedIntent: false,
            description: `${line === undefined ? path : `${path}:${line}`} ${externalImportMessage(
                target,
                target.startsWith("~") ? "home" : "outside-working-directory",
            )}`,
        });
    };
    const judged = (rule: "external" | "outside-notice") => {
        for (const item of verdicts.judged.filter(
            (each) => each.rule === rule,
        )) {
            for (const { path, line } of item.places) {
                report(path, item.subject, line);
            }
        }
    };

    judged("external");
    for (const record of records.filter((r) => r.harness === "claude")) {
        if (
            !(
                checksItself(record.path, verdicts) ||
                COMMAND_OR_SKILL.test(record.path)
            )
        ) {
            continue;
        }
        for (const edge of record.edges) {
            if (
                edge.type === "hard-import" &&
                OUTSIDE_REASONS.includes(edge.reason ?? "")
            ) {
                report(record.path, edge.target);
            }
        }
    }
    judged("outside-notice");
    return [...found.values()];
}

/** The advisory for a failure doctor would otherwise drop without a word. */
function silentPlace(silent: SilentFailure): Place {
    const { path, line, written, endsInLineNumber } = silent;
    const advice = endsInLineNumber
        ? "This path ends in a line number, so it names no file that Claude Code can load. Write the path without the number, or put it in a code span."
        : "This @ mention names a file that is not there from the repository's root, where Claude Code reads it, so nothing is loaded for it. If the file should be read, fix the path; if it is installed or built later, the mention can stay; if it is not meant as a file, put it in a code span.";
    return {
        path,
        line: line ?? 0,
        text: `${path}${line === undefined ? "" : `:${line}`} ${written}: ${advice}`,
    };
}

export function importFindings(
    verdicts: ImportVerdicts,
    records: readonly InventoryRecord[],
): Finding[] {
    const own = ownFailures(records);
    const ownKeys = new Set(own.map((e) => key(e.path, e.target)));
    const covered = new Set<string>();
    const groups = new Map<GroupedId, { places: Place[]; leftOut: number }>();
    const add = (id: GroupedId, places: Place[], leftOut: number) => {
        const group = groups.get(id) ?? { places: [], leftOut: 0 };
        group.places.push(...places);
        group.leftOut += leftOut;
        groups.set(id, group);
    };

    for (const judged of verdicts.judged) {
        for (const place of judged.places) {
            covered.add(key(place.path, judged.resolved));
        }
        const id = groupOf(judged, (path) =>
            ownKeys.has(key(path, judged.resolved)),
        );
        if (id !== undefined) {
            add(
                id,
                placesOf(judged, GROUPED[id].classification === "defect"),
                judged.placesLeftOut,
            );
        }
    }
    for (const silent of verdicts.silent ?? []) {
        const { path, target } = silent;
        // noshow leaves punctuation after a line number out of the path.
        const named = fileOf(target).replace(/(?<=:\d+)[^\p{L}\p{N}/]+$/u, "");
        if (
            !covered.has(key(path, fileOf(target))) &&
            !covered.has(key(path, named)) &&
            !checksItself(path, verdicts)
        ) {
            add("suspect-claude-import", [silentPlace(silent)], 0);
        }
    }
    for (const { path, target } of own) {
        if (!covered.has(key(path, target)) && checksItself(path, verdicts)) {
            add(
                "malformed-claude-import",
                [
                    {
                        path,
                        line: 0,
                        text: `${path} @${target}: path not found.`,
                    },
                ],
                0,
            );
        }
    }

    for (const record of records) {
        if (
            record.harness !== "claude" ||
            !checksItself(record.path, verdicts)
        ) {
            continue;
        }
        for (const edge of record.edges) {
            if (edge.malformed && UNREAD_REASONS.includes(edge.reason ?? "")) {
                add(
                    "unread-claude-import",
                    [
                        {
                            path: record.path,
                            line: 0,
                            text: `${record.path} @${edge.target}: not read.`,
                        },
                    ],
                    0,
                );
            }
        }
    }

    return [
        ...[...groups].map(([id, group]) =>
            grouped(id, group.places, group.leftOut),
        ),
        ...externalFindings(verdicts, records),
    ];
}
