import { execFile } from "node:child_process";
import {
    chmod,
    cp,
    link,
    mkdir,
    mkdtemp,
    readdir,
    realpath,
    rm,
    stat,
    symlink,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import type { Invocation } from "./engine.js";

const execFileAsync = promisify(execFile);
const EMPTY_FILE_BATCH = 500;

export interface GitState {
    readonly tracked?: readonly string[];
    readonly infoExclude?: string;
    readonly globalExcludes?: string;
    readonly config?: string;
    /** A folder that is a repository of its own, recorded as a submodule */
    readonly submodule?: string;
}

export interface Tree {
    readonly name: string;
    readonly criterion: string;
    readonly fixture?: string;
    readonly siblings?: readonly string[];
    readonly dangling?: readonly string[];
    readonly directories?: readonly string[];
    readonly files?: Readonly<Record<string, string>>;
    readonly links?: Readonly<Record<string, string>>;
    readonly hardLinks?: Readonly<Record<string, string>>;
    /** Links written with the full path of a target in the tree */
    readonly absoluteLinks?: Readonly<Record<string, string>>;
    /** Directories that each get this many empty files */
    readonly emptyFiles?: Readonly<Record<string, number>>;
    readonly git?: GitState;
    readonly fifos?: readonly string[];
    readonly modes?: Readonly<Record<string, number>>;
    readonly workingDirectory?: string;
}

export interface ParityTree extends Tree {
    readonly invocations: readonly Invocation[];
}

export interface StagedTree {
    readonly base: string;
    readonly root: string;
    readonly environment: NodeJS.ProcessEnv;
    remove(): Promise<void>;
}

function environmentFor(base: string): NodeJS.ProcessEnv {
    return {
        // biome-ignore lint/style/useNamingConvention: env var
        PATH: process.env.PATH,
        // biome-ignore lint/style/useNamingConvention: env var
        HOME: join(base, "home"),
        // biome-ignore lint/style/useNamingConvention: env var
        XDG_CONFIG_HOME: join(base, "home", ".config"),
        // biome-ignore lint/style/useNamingConvention: env var
        GIT_CONFIG_NOSYSTEM: "1",
        // biome-ignore lint/style/useNamingConvention: env var
        GIT_CEILING_DIRECTORIES: base,
        // biome-ignore lint/style/useNamingConvention: env var
        NO_COLOR: "1",
    };
}

async function place(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
}

async function fillWithEmptyFiles(
    directory: string,
    count: number,
): Promise<void> {
    await mkdir(directory, { recursive: true });
    for (let start = 0; start < count; start += EMPTY_FILE_BATCH) {
        await Promise.all(
            Array.from(
                { length: Math.min(EMPTY_FILE_BATCH, count - start) },
                (_, index) =>
                    writeFile(join(directory, String(start + index)), ""),
            ),
        );
    }
}

async function linksBelow(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const found = await Promise.all(
        entries.map(async (entry) => {
            const path = join(directory, entry.name);
            if (entry.isSymbolicLink()) {
                return [path];
            }
            return entry.isDirectory() ? linksBelow(path) : [];
        }),
    );
    return found.flat();
}

async function requireResolvingLinks(
    root: string,
    dangling: readonly string[],
): Promise<void> {
    for (const path of await linksBelow(root)) {
        const name = relative(root, path);
        const resolves = await stat(path).then(
            () => true,
            () => false,
        );
        if (resolves === dangling.includes(name)) {
            throw new Error(
                `${name} ${resolves ? "resolves" : "dangles"}, which its tree does not declare`,
            );
        }
    }
}

async function initGit(
    root: string,
    environment: NodeJS.ProcessEnv,
    state: GitState,
): Promise<void> {
    const git = (...args: string[]) =>
        execFileAsync("git", args, { cwd: root, env: environment });
    await git("init", "--quiet");
    if (state.infoExclude !== undefined) {
        await place(join(root, ".git", "info", "exclude"), state.infoExclude);
    }
    if (state.globalExcludes !== undefined) {
        const excludes = join(String(environment.HOME), "excludes");
        await place(excludes, state.globalExcludes);
        await git("config", "--global", "core.excludesFile", excludes);
    }
    if (state.config !== undefined) {
        await writeFile(join(root, ".git", "config"), state.config);
    }
    if (state.submodule !== undefined) {
        const inSubmodule = (...args: string[]) =>
            git("-C", state.submodule ?? "", ...args);
        await inSubmodule("init", "--quiet");
        await inSubmodule(
            "-c",
            "user.name=parity",
            "-c",
            "user.email=parity@example.invalid",
            "commit",
            "--quiet",
            "--allow-empty",
            "-m",
            "empty",
        );
        await git("add", "--", state.submodule);
    }
    if (state.tracked !== undefined) {
        await git("add", "--force", "--", ...state.tracked);
    }
}

export async function stageTree(
    tree: Tree,
    fixturesDirectory: string,
): Promise<StagedTree> {
    const base = await realpath(await mkdtemp(join(tmpdir(), "parity-")));
    const root = join(base, tree.fixture ?? "repo");
    const environment = environmentFor(base);
    const remove = async () => {
        for (const path of Object.keys(tree.modes ?? {})) {
            await chmod(join(root, path), 0o700);
        }
        await rm(base, { recursive: true, force: true });
    };
    try {
        await populate(tree, fixturesDirectory, base, root, environment);
    } catch (error: unknown) {
        await remove();
        throw error;
    }
    return {
        base,
        root: join(root, tree.workingDirectory ?? "."),
        environment,
        remove,
    };
}

async function populate(
    tree: Tree,
    fixturesDirectory: string,
    base: string,
    root: string,
    environment: NodeJS.ProcessEnv,
): Promise<void> {
    await mkdir(join(base, "home"), { recursive: true });
    await mkdir(root, { recursive: true });
    const copyFixture = (fixture: string, to: string) =>
        cp(join(fixturesDirectory, fixture), to, {
            recursive: true,
            verbatimSymlinks: true,
        });
    if (tree.fixture !== undefined) {
        await copyFixture(tree.fixture, root);
    }
    for (const sibling of tree.siblings ?? []) {
        await copyFixture(sibling, join(base, sibling));
    }
    for (const path of tree.directories ?? []) {
        await mkdir(join(root, path), { recursive: true });
    }
    for (const [path, content] of Object.entries(tree.files ?? {})) {
        await place(join(root, path), content);
    }
    for (const [path, count] of Object.entries(tree.emptyFiles ?? {})) {
        await fillWithEmptyFiles(join(root, path), count);
    }
    for (const [path, target] of Object.entries(tree.links ?? {})) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await symlink(target, join(root, path));
    }
    for (const [path, target] of Object.entries(tree.absoluteLinks ?? {})) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await symlink(join(root, target), join(root, path));
    }
    for (const [path, existing] of Object.entries(tree.hardLinks ?? {})) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await link(join(root, existing), join(root, path));
    }
    await requireResolvingLinks(root, tree.dangling ?? []);
    if (tree.git !== undefined) {
        await initGit(root, environment, tree.git);
    }
    for (const path of tree.fifos ?? []) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await rm(join(root, path), { force: true });
        await execFileAsync("mkfifo", [join(root, path)]);
    }
    for (const [path, mode] of Object.entries(tree.modes ?? {})) {
        await chmod(join(root, path), mode);
    }
}
