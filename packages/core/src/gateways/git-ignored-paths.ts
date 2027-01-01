/**
 * Reads which paths below a directory Git ignores, so discovery leaves out
 * what the repository itself says is not part of it (build output, caches,
 * local scratch files) instead of reporting findings about it.
 *
 * Git is the only reader of ignore rules here. It already applies nested
 * `.gitignore` files, negations, `.git/info/exclude` and the user's global
 * excludes, which a hand-written parser would only approximate. When the
 * directory is not in a Git work tree, or Git is not installed, nothing is
 * ignored and discovery behaves as it always did. When Git is there but
 * fails (a timeout, output over the buffer, an unsafe-ownership refusal),
 * discovery also proceeds without ignore rules and the reader reports why, so
 * the false positives that come back are not a silent surprise.
 *
 * Known limits:
 * - Git is only asked when the scan root is itself the top of a repository
 *   (it has a `.git` directory with a `HEAD`, or a `.git` file). A root below one, or inside an unrelated
 *   repository such as a dotfiles repository in a home directory, is not
 *   filtered, because that repository's rules say nothing about what this
 *   project ignores.
 * - Ignore rules come from the scanned directory's own `.gitignore` files and
 *   repository config, so a tree someone else prepared decides what is
 *   skipped. Callers that audit untrusted trees should not use filtering.
 * - A nested repository or submodule is a separate repository: its own
 *   `.gitignore` is not applied from the parent.
 * - A scan root that itself sits inside an ignored directory gets no
 *   filtering, because Git refuses to list from there.
 * - Names are compared as Unicode NFC; case-insensitive file systems that
 *   return a different case than Git prints are not reconciled.
 */

import { execFile } from "node:child_process";
import { lstat, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consola } from "consola";
import { escapeControlCharacters } from "../entities/terminal-escape.js";

export interface GitIgnoredPaths {
    /** Repository-relative POSIX paths of directories Git ignores whole */
    readonly directories: ReadonlySet<string>;
    /** Repository-relative POSIX paths of individual files Git ignores */
    readonly files: ReadonlySet<string>;
}

export type GitIgnoredPathsLoader = (
    directory: string,
) => Promise<GitIgnoredPaths>;

/** The option every discovery entry point takes to opt in to ignore rules. */
export interface GitIgnoreOptions {
    readonly loadGitIgnoredPaths?: GitIgnoredPathsLoader | undefined;
}

export const NO_GIT_IGNORED_PATHS: GitIgnoredPaths = {
    directories: new Set<string>(),
    files: new Set<string>(),
};

/** What running Git in a directory produced. */
export type GitRunResult =
    | { readonly status: "ok"; readonly stdout: string }
    | { readonly status: "unavailable" }
    | { readonly status: "failed"; readonly reason: string };

export type GitRunner = (directory: string) => Promise<GitRunResult>;

export interface GitIgnoredPathsReaderOptions {
    /** Runs Git; defaults to the installed `git` */
    readonly runGit?: GitRunner;
    /**
     * Called once per directory when Git ran and failed for a reason other
     * than the directory not being a work tree. Defaults to `consola.warn`.
     */
    readonly onUnavailable?: (reason: string) => void;
    /** How long the installed `git` may run. Default 30 seconds */
    readonly timeoutMs?: number;
    /** How much output the installed `git` may write. Default 64 MiB */
    readonly maxOutputBytes?: number;
}

const DEFAULT_GIT_TIMEOUT_MS = 30_000;
const DEFAULT_GIT_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

interface GitRunLimits {
    readonly timeoutMs: number;
    readonly maxOutputBytes: number;
}

/**
 * `core.fsmonitor=false` keeps a repository that configures an fsmonitor hook
 * from running that command while it is only being read, and
 * `--no-optional-locks` keeps a read from writing to the index.
 */
const GIT_IGNORED_ARGUMENTS = [
    "-c",
    "core.fsmonitor=false",
    "--no-optional-locks",
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
];

/**
 * Messages (with `LC_ALL=C`) that mean there is nothing to read rather than
 * that reading failed. The second is what Git says when the scan root itself
 * sits inside an ignored directory, the third when the directory is gone.
 */
const NOT_A_WORK_TREE_MESSAGES = [
    "not a git repository",
    "not superset of prefix",
    "cannot change to",
];

/**
 * The environment Git runs with: the caller's, minus every `GIT_*` variable
 * (`GIT_DIR`, `GIT_INDEX_FILE`, `GIT_WORK_TREE`, `GIT_CONFIG_*`), which a
 * git hook sets and which would point Git at another index or work tree, and
 * with a fixed locale so its messages can be told apart.
 */
function gitEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const kept = Object.entries(source).filter(
        ([name]) => !name.toUpperCase().startsWith("GIT_"),
    );
    return Object.fromEntries([...kept, ["LC_ALL", "C"]]);
}

interface GitExecError {
    readonly code?: string | number;
    readonly killed?: boolean;
    readonly message: string;
}

function classifyGitError(
    error: GitExecError,
    stderr: string,
    limits: GitRunLimits,
): GitRunResult {
    if (error.code === "ENOENT") {
        return { status: "unavailable" };
    }
    if (NOT_A_WORK_TREE_MESSAGES.some((text) => stderr.includes(text))) {
        return { status: "unavailable" };
    }
    if (error.killed === true) {
        return {
            status: "failed",
            reason: `git did not finish within ${limits.timeoutMs} ms`,
        };
    }
    if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        return {
            status: "failed",
            reason: `git wrote more than ${limits.maxOutputBytes} bytes of ignored paths`,
        };
    }
    const detail = stderr.trim() === "" ? error.message : stderr.trim();
    return { status: "failed", reason: detail };
}

/**
 * True when `directory/.git` is a repository: a directory holding `HEAD`
 * (also through a symbolic link), or the file a worktree or submodule keeps
 * there. An empty or half-deleted `.git` directory is not one, so Git is not
 * left to find an unrelated repository above it.
 */
async function isRepositoryRoot(directory: string): Promise<boolean> {
    try {
        const marker = join(directory, ".git");
        const entry = await stat(marker);
        if (entry.isFile()) {
            return true;
        }
        await lstat(join(marker, "HEAD"));
        return true;
    } catch {
        return false;
    }
}

function createInstalledGitRunner(limits: GitRunLimits): GitRunner {
    return async (directory) => {
        if (!(await isRepositoryRoot(directory))) {
            return { status: "unavailable" };
        }
        return runGitIn(directory, limits);
    };
}

/**
 * The directory is passed as `git -C <directory>` and the process runs from
 * the temporary directory, not from the scanned one: on Windows a program
 * named `git` is looked up in the process's working directory first, so a
 * repository must not be able to supply its own.
 */
function runGitIn(
    directory: string,
    limits: GitRunLimits,
): Promise<GitRunResult> {
    return new Promise((resolve) => {
        execFile(
            "git",
            ["-C", directory, ...GIT_IGNORED_ARGUMENTS],
            {
                cwd: tmpdir(),
                encoding: "utf8",
                env: gitEnvironment(process.env),
                timeout: limits.timeoutMs,
                maxBuffer: limits.maxOutputBytes,
                windowsHide: true,
            },
            (error, stdout, stderr) => {
                resolve(
                    error === null
                        ? { status: "ok", stdout }
                        : classifyGitError(error, stderr, limits),
                );
            },
        );
    });
}

/**
 * Splits `git ls-files -z --directory` output. An entry ending in `/` is a
 * whole directory Git ignores; any other entry is one ignored file.
 */
function parseGitIgnoredOutput(output: string): GitIgnoredPaths {
    const directories = new Set<string>();
    const files = new Set<string>();
    for (const raw of output.split("\0")) {
        const entry = raw.normalize("NFC");
        if (entry === "") {
            continue;
        }
        if (entry.endsWith("/")) {
            directories.add(entry.slice(0, -1));
        } else {
            files.add(entry);
        }
    }
    return { directories, files };
}

/**
 * A reader that asks Git once per directory and gives every later caller the
 * same answer, so one run that walks many catalogs does not start Git for
 * each. Create one per run and hand it to every walk in that run: it holds
 * its answers in the instance, so a later run reads the tree afresh.
 */
export function createGitIgnoredPathsReader(
    options: GitIgnoredPathsReaderOptions = {},
): GitIgnoredPathsLoader {
    const runGit =
        options.runGit ??
        createInstalledGitRunner({
            timeoutMs: options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS,
            maxOutputBytes:
                options.maxOutputBytes ?? DEFAULT_GIT_MAX_OUTPUT_BYTES,
        });
    const onUnavailable =
        options.onUnavailable ??
        ((reason: string) =>
            consola.warn(describeGitIgnoreUnavailable(reason)));
    const answers = new Map<string, Promise<GitIgnoredPaths>>();

    async function read(directory: string): Promise<GitIgnoredPaths> {
        const result = await runGit(directory);
        if (result.status === "ok") {
            return parseGitIgnoredOutput(result.stdout);
        }
        if (result.status === "failed") {
            onUnavailable(result.reason);
        }
        return NO_GIT_IGNORED_PATHS;
    }

    return (directory) => {
        const known = answers.get(directory);
        if (known !== undefined) {
            return known;
        }
        const pending = read(directory);
        answers.set(directory, pending);
        return pending;
    };
}

function describeGitIgnoreUnavailable(reason: string): string {
    return `Could not read Git's ignore rules (${escapeControlCharacters(reason)}), so git-ignored files and directories were not left out.`;
}

/** The ignore rules in force when filtering is off: nothing is ignored. */
export const loadNoGitIgnoredPaths: GitIgnoredPathsLoader = async () =>
    NO_GIT_IGNORED_PATHS;

/**
 * The loader a composition root hands to discovery: one reader for the run,
 * or none when the caller turned filtering off. `warn` receives the one
 * message for a Git failure; without it the reader's default sink is used.
 */
export function createGitIgnoredPathsLoader(options: {
    readonly respectGitIgnore?: boolean | undefined;
    readonly warn?: ((message: string) => void) | undefined;
}): GitIgnoredPathsLoader {
    if (options.respectGitIgnore === false) {
        return loadNoGitIgnoredPaths;
    }
    const { warn } = options;
    return createGitIgnoredPathsReader(
        warn === undefined
            ? {}
            : {
                  onUnavailable: (reason) =>
                      warn(describeGitIgnoreUnavailable(reason)),
              },
    );
}

/** True when Git ignores the path itself or a directory above it. */
export function isGitIgnoredPath(
    ignored: GitIgnoredPaths,
    relativePath: string,
): boolean {
    return (
        ignored.files.has(relativePath.normalize("NFC")) ||
        isUnderIgnoredDirectory(ignored, relativePath)
    );
}

/** True when the path is an ignored directory or sits below one. */
export function isUnderIgnoredDirectory(
    ignored: GitIgnoredPaths,
    relativePath: string,
): boolean {
    if (ignored.directories.size === 0) {
        return false;
    }
    const segments = relativePath
        .normalize("NFC")
        .split("/")
        .filter((s) => s !== "");
    let prefix = "";
    for (const segment of segments) {
        prefix = prefix === "" ? segment : `${prefix}/${segment}`;
        if (ignored.directories.has(prefix)) {
            return true;
        }
    }
    return false;
}
