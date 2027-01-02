/** What a scan of noshow says about the `@` imports and mentions of a repository. */

export type ImportRule =
    | "malformed"
    | "too-deep"
    | "shadowed"
    | "mention"
    | "unread"
    | "external"
    | "outside-notice";

export interface ImportPlace {
    readonly path: string;
    readonly line?: number | undefined;
}

export interface JudgedImport {
    readonly rule: ImportRule;
    readonly blocking: boolean;
    /** Every place the finding is about, the one it was made at first */
    readonly places: readonly ImportPlace[];
    /** Places noshow counted and did not list */
    readonly placesLeftOut: number;
    /** The `@` text as written */
    readonly written: string;
    /** The path the text names */
    readonly subject: string;
    /** The repository path the text leads to from the importer's real folder */
    readonly resolved?: string | undefined;
    readonly problem: string;
    readonly remediation: string;
}

/** A broken import doctor's parser finds that noshow may say nothing of. */
export interface SilentFailure {
    readonly path: string;
    readonly target: string;
    readonly line?: number | undefined;
    /** The `@` text as written */
    readonly written: string;
    readonly endsInLineNumber: boolean;
}

export interface ImportVerdicts {
    readonly judged: readonly JudgedImport[];
    /** Files an import of the scan leads from or to, so noshow read them */
    readonly loaded: ReadonlySet<string>;
    /** Added once doctor has read the inventory */
    readonly silent?: readonly SilentFailure[];
}
