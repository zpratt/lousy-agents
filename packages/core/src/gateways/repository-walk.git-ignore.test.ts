import {
    chmod,
    mkdir,
    mkdtemp,
    readFile,
    realpath,
    rm,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discoverInstructionLocations } from "./agentic-artifact-discovery.js";
import {
    createGitIgnoredPathsReader,
    type GitIgnoredPathsLoader,
} from "./git-ignored-paths.js";
import { walkRepository } from "./repository-walk.js";

const MARKDOWN_FILE = "note.md";
const KEPT_DIRECTORY = "docs";
const IGNORED_DIRECTORY = "build";
const IGNORED_FILE = `${KEPT_DIRECTORY}/scratch.md`;
const KEPT_FILE = `${KEPT_DIRECTORY}/${MARKDOWN_FILE}`;

function ignoring(...entries: string[]): GitIgnoredPathsLoader {
    return createGitIgnoredPathsReader({
        runGit: async () => ({
            status: "ok",
            stdout: entries.map((entry) => `${entry}\0`).join(""),
        }),
    });
}

describe("walkRepository with Git's ignore rules", () => {
    let root: string;

    async function writeFiles(...relativePaths: string[]): Promise<void> {
        for (const relativePath of relativePaths) {
            await mkdir(dirname(join(root, relativePath)), {
                recursive: true,
            });
            await writeFile(join(root, relativePath), "x");
        }
    }

    async function walkedPaths(
        loadGitIgnoredPaths: GitIgnoredPathsLoader,
        startRelativePath = "",
    ): Promise<string[]> {
        const walked = await walkRepository(root, {
            startRelativePath,
            includeFile: (name) => name.endsWith(".md"),
            loadGitIgnoredPaths,
        });
        return walked.files.map((file) => file.relativePath);
    }

    beforeEach(async () => {
        root = await realpath(await mkdtemp(join(tmpdir(), "walk-ignore-")));
        await writeFiles(
            KEPT_FILE,
            IGNORED_FILE,
            `${IGNORED_DIRECTORY}/${MARKDOWN_FILE}`,
            `${IGNORED_DIRECTORY}/deep/${MARKDOWN_FILE}`,
            `${IGNORED_DIRECTORY}-tools/${MARKDOWN_FILE}`,
        );
    });

    afterEach(async () => {
        await rm(root, { recursive: true, force: true });
    });

    describe("when a directory is ignored", () => {
        it("should leave out every file below it", async () => {
            const paths = await walkedPaths(ignoring(`${IGNORED_DIRECTORY}/`));

            expect(paths).not.toContain(
                `${IGNORED_DIRECTORY}/${MARKDOWN_FILE}`,
            );
            expect(paths).not.toContain(
                `${IGNORED_DIRECTORY}/deep/${MARKDOWN_FILE}`,
            );
        });

        it("should keep a sibling whose name only starts with the ignored name", async () => {
            const paths = await walkedPaths(ignoring(`${IGNORED_DIRECTORY}/`));

            expect(paths).toContain(
                `${IGNORED_DIRECTORY}-tools/${MARKDOWN_FILE}`,
            );
        });
    });

    describe("when one file is ignored", () => {
        it("should leave out only that file", async () => {
            const paths = await walkedPaths(ignoring(IGNORED_FILE));

            expect(paths).not.toContain(IGNORED_FILE);
            expect(paths).toContain(KEPT_FILE);
        });
    });

    describe("when the walk starts in an ignored directory", () => {
        it("should walk nothing", async () => {
            const paths = await walkedPaths(
                ignoring(`${IGNORED_DIRECTORY}/`),
                IGNORED_DIRECTORY,
            );

            expect(paths).toEqual([]);
        });
    });

    describe("when the walk starts in a directory below an ignored one", () => {
        it("should walk nothing", async () => {
            const paths = await walkedPaths(
                ignoring(`${IGNORED_DIRECTORY}/`),
                `${IGNORED_DIRECTORY}/deep`,
            );

            expect(paths).toEqual([]);
        });
    });

    describe("when the walk starts in a directory that is not ignored", () => {
        it("should walk it as usual", async () => {
            const paths = await walkedPaths(
                ignoring(`${IGNORED_DIRECTORY}/`),
                KEPT_DIRECTORY,
            );

            expect(paths).toEqual([IGNORED_FILE, KEPT_FILE].sort());
        });
    });

    describe("when nothing is ignored", () => {
        it("should walk every directory", async () => {
            const paths = await walkedPaths(ignoring());

            expect(paths).toContain(`${IGNORED_DIRECTORY}/${MARKDOWN_FILE}`);
        });
    });

    describe("when the reader is asked about the walk's root", () => {
        it("should receive the real path of the root", async () => {
            const loader = vi.fn(ignoring());

            await walkedPaths(loader);

            expect(loader).toHaveBeenCalledWith(root);
        });
    });
});

describe("discoverInstructionLocations with one shared reader", () => {
    let root: string;

    beforeEach(async () => {
        root = await realpath(
            await mkdtemp(join(tmpdir(), "discover-ignore-")),
        );
        await mkdir(join(root, ".github", "instructions"), { recursive: true });
        await writeFile(join(root, "AGENTS.md"), "x");
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await rm(root, { recursive: true, force: true });
    });

    it("should start Git once however many catalogs the discovery walks", async () => {
        const runGit = vi.fn(async () => ({
            status: "ok" as const,
            stdout: "",
        }));

        await discoverInstructionLocations(root, {
            rootDirectoryName: "repository",
            loadGitIgnoredPaths: createGitIgnoredPathsReader({ runGit }),
        });

        expect(runGit).toHaveBeenCalledTimes(1);
    });

    it("should not start Git when the caller supplies no reader", async () => {
        const binDirectory = join(root, ".bin");
        const startsLog = join(binDirectory, "starts.log");
        await mkdir(join(root, ".git"));
        await writeFile(join(root, ".git", "HEAD"), "ref: x\n");
        await mkdir(binDirectory, { recursive: true });
        await writeFile(
            join(binDirectory, "git"),
            `#!/bin/sh\necho started >> "${startsLog}"\n`,
        );
        await chmod(join(binDirectory, "git"), 0o755);
        vi.stubEnv(
            "PATH",
            `${binDirectory}${delimiter}${process.env.PATH ?? ""}`,
        );

        await discoverInstructionLocations(root, {
            rootDirectoryName: "repository",
        });

        await expect(readFile(startsLog, "utf8")).rejects.toThrow();
    });
});
