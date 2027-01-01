import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, resolve as resolvePath } from "node:path";
import { escapeControlCharacters } from "@lousy-agents/core/entities/terminal-escape.js";
import { isPathWithinRoot } from "@lousy-agents/core/gateways/file-system-utils.js";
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

/**
 * Why the program must not be run, if so. A relative path would be looked up
 * from the working directory or PATH, and the scanned folder must never choose
 * what runs, whether the program lies in it or is only linked from it.
 */
async function refusal(
    binaryPath: string,
    root: string,
): Promise<ScanOutcome | undefined> {
    if (!isAbsolute(binaryPath)) {
        return failed(
            "the path of the noshow engine is not absolute",
            "give its full path",
        );
    }
    let candidates: string[];
    try {
        candidates = [
            resolvePath(binaryPath),
            await realpath(dirname(binaryPath)),
            await realpath(binaryPath),
        ];
    } catch {
        return failed("the noshow engine is not there", REINSTALL);
    }
    return candidates.some((path) => isPathWithinRoot(root, path))
        ? failed(
              "the noshow engine is inside the scanned folder",
              "use an engine from outside it",
          )
        : undefined;
}

/** Runs the engine once: no shell, no argument, the request on stdin. */
export async function runNoshowScan(
    binaryPath: string,
    request: ScanRequest,
    limits: Partial<EngineLimits> = {},
): Promise<ScanOutcome> {
    const applied = { ...DEFAULT_ENGINE_LIMITS, ...limits };
    const refused = await refusal(binaryPath, request.root);
    if (refused !== undefined) {
        return refused;
    }
    return new Promise((resolve) => {
        const child = execFile(
            binaryPath,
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
