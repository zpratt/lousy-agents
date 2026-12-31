import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cliBin = resolve(here, "..", "..", "..", "cli", "dist", "index.js");
const terminalPreload = pathToFileURL(resolve(here, "tty-preload.mjs")).href;
const RUN_TIMEOUT_MS = 60_000;

export interface TerminalScript {
    readonly prompt: string;
    readonly keys: string;
}

export interface Invocation {
    readonly args: readonly string[];
    readonly environment?: Readonly<Record<string, string>>;
    readonly terminal?: TerminalScript;
}

export interface EngineRun extends Invocation {
    readonly cwd: string;
    readonly baseEnvironment: NodeJS.ProcessEnv;
}

export interface EngineResult {
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
}

export interface DoctorEngine {
    readonly name: string;
    run(input: EngineRun): Promise<EngineResult>;
}

function runBuiltCli(input: EngineRun): Promise<EngineResult> {
    const { terminal } = input;
    const preload = terminal === undefined ? [] : ["--import", terminalPreload];
    const child = spawn(
        process.execPath,
        [...preload, cliBin, "doctor", ...input.args],
        {
            cwd: input.cwd,
            env: { ...input.baseEnvironment, ...input.environment },
            timeout: RUN_TIMEOUT_MS,
        },
    );
    let stdout = "";
    let stderr = "";
    let answered = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        if (terminal && !answered && stdout.includes(terminal.prompt)) {
            answered = true;
            child.stdin.end(terminal.keys);
        }
    });
    child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
    });
    if (terminal === undefined) {
        child.stdin.end();
    }
    return new Promise((resolveResult, reject) => {
        child.on("error", reject);
        child.on("close", (exitCode, signal) => {
            if (exitCode === null) {
                reject(new Error(`doctor was stopped by ${signal}: ${stderr}`));
                return;
            }
            resolveResult({ exitCode, stdout, stderr });
        });
    });
}

export const currentEngine: DoctorEngine = {
    name: "typescript",
    run: runBuiltCli,
};
