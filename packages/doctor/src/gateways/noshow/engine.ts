import { execFile } from "node:child_process";
import { lstat, readlink, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, parse } from "node:path";
import { escapeControlCharacters } from "@lousy-agents/core/entities/terminal-escape.js";
import { type Report, ScanAnswerSchema } from "./report.js";
import type { ScanRequest } from "./request.js";

export type ScanOutcome =
    | { readonly status: "ok"; readonly report: Report }
    | {
          readonly status: "failed";
          readonly cause: string;
          readonly nextStep: string;
      };

export interface EngineLimits {
    readonly timeoutMs: number;
    readonly maxOutputBytes: number;
}

export const DEFAULT_ENGINE_LIMITS: EngineLimits = {
    timeoutMs: 120_000,
    maxOutputBytes: 256 * 1024 * 1024,
};

const REINSTALL = "reinstall the package that holds the noshow engine";

function failed(cause: string, nextStep: string): ScanOutcome {
    return { status: "failed", cause, nextStep };
}

/** The engine reads no variable. Windows needs SystemRoot to start a program. */
function engineEnvironment(): NodeJS.ProcessEnv {
    return process.platform === "win32"
        ? Object.fromEntries([["SystemRoot", process.env.SystemRoot]])
        : {};
}

function parseAnswer(stdout: string): ScanOutcome {
    let body: unknown;
    try {
        body = JSON.parse(stdout);
    } catch {
        body = undefined;
    }
    const answer = ScanAnswerSchema.safeParse(body);
    return answer.success
        ? { status: "ok", report: answer.data.report }
        : failed(
              "the answer of the noshow engine could not be read",
              REINSTALL,
          );
}

function describeFailure(
    error: Error & { code?: unknown; killed?: boolean },
    stderr: string,
    limits: EngineLimits,
): ScanOutcome {
    if (error.code === "ENOENT") {
        return failed("the noshow engine is not there", REINSTALL);
    }
    if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        return failed(
            `the noshow engine wrote more than ${limits.maxOutputBytes} bytes`,
            "scan a smaller folder",
        );
    }
    if (error.killed === true) {
        return failed(
            `the noshow engine did not finish within ${limits.timeoutMs} ms`,
            "scan a smaller folder, or run again on a less busy machine",
        );
    }
    const detail = stderr.trim() === "" ? error.message : stderr.trim();
    return failed(
        `the noshow engine failed: ${escapeControlCharacters(detail)}`,
        "fix the cause it names, then run again",
    );
}

/** As many links as Linux follows in one path. */
const MAX_LINKS = 40;

function namesOf(path: string): string[] {
    return path.split(process.platform === "win32" ? /[\\/]/ : "/");
}

/**
 * Follows the path one name at a time, as the system would, and gives the
 * program it ends at. `inside` means that the way there enters the scanned
 * folder, so a file or link of that folder could choose the program. Folders
 * are compared by identity, whatever name or letter case reaches them.
 */
async function followOutside(
    path: string,
    root: string,
): Promise<{ readonly program: string } | "inside"> {
    const scanned = await stat(root, { bigint: true }).catch(() => undefined);
    let current = parse(path).root;
    const names = namesOf(path.slice(current.length));
    let links = 0;
    while (names.length > 0) {
        const name = names.shift();
        if (name === undefined || name === "" || name === ".") {
            continue;
        }
        if (name === "..") {
            current = dirname(current);
            continue;
        }
        const next = join(current, name);
        const entry = await lstat(next, { bigint: true });
        if (entry.dev === scanned?.dev && entry.ino === scanned.ino) {
            return "inside";
        }
        if (!entry.isSymbolicLink()) {
            current = next;
            continue;
        }
        links += 1;
        if (links > MAX_LINKS) {
            throw new Error("too many links");
        }
        const target = await readlink(next);
        const from = parse(target).root;
        current = from === "" ? current : from;
        names.unshift(...namesOf(target.slice(from.length)));
    }
    return { program: current };
}

/**
 * The program to run, or why none must be. A relative path would be looked up
 * from the working directory or PATH.
 */
async function checkedProgram(
    binaryPath: string,
    root: string,
): Promise<{ readonly program: string } | ScanOutcome> {
    if (!isAbsolute(binaryPath)) {
        return failed(
            "the path of the noshow engine is not absolute",
            "give its full path",
        );
    }
    const followed = await followOutside(binaryPath, root).catch(
        () => undefined,
    );
    if (followed === undefined) {
        return failed("the noshow engine is not there", REINSTALL);
    }
    return followed === "inside"
        ? failed(
              "the noshow engine is inside the scanned folder",
              "use an engine from outside it",
          )
        : followed;
}

/** Runs the engine once: no shell, no argument, the request on stdin. */
export async function runNoshowScan(
    binaryPath: string,
    request: ScanRequest,
    limits: Partial<EngineLimits> = {},
): Promise<ScanOutcome> {
    const applied = { ...DEFAULT_ENGINE_LIMITS, ...limits };
    const checked = await checkedProgram(binaryPath, request.root);
    if (!("program" in checked)) {
        return checked;
    }
    return new Promise((resolve) => {
        // The path comes from doctor's own package or from the operator's
        // environment, never from the scanned repository; no shell and no argument.
        const child = execFile(
            checked.program, // nosemgrep: detect-child-process
            [],
            {
                cwd: tmpdir(),
                encoding: "utf8",
                env: engineEnvironment(),
                timeout: applied.timeoutMs,
                killSignal: "SIGKILL",
                maxBuffer: applied.maxOutputBytes,
                windowsHide: true,
            },
            (error, stdout, stderr) => {
                resolve(
                    error === null
                        ? parseAnswer(stdout)
                        : describeFailure(error, stderr, applied),
                );
            },
        );
        // An engine that exits before reading closes the pipe; the exit says why.
        child.stdin?.on("error", () => {});
        child.stdin?.end(JSON.stringify(request));
    });
}
