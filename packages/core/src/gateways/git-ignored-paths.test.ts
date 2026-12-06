import { execFileSync } from "node:child_process";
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
import { delimiter, join } from "node:path";
import Chance from "chance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    createGitIgnoredPathsReader,
    type GitIgnoredPaths,
    type GitRunResult,
    isUnderIgnoredDirectory,
} from "./git-ignored-paths.js";

const chance = new Chance();

const IGNORED_DIRECTORY = "build";
const IGNORED_FILE = "notes/scratch.md";
const EMPTY_OUTPUT: GitRunResult = { status: "ok", stdout: "" };

async function readFrom(stdout: string): Promise<GitIgnoredPaths> {
    return createGitIgnoredPathsReader({
        runGit: async () => ({ status: "ok", stdout }),
    })(chance.word());
}

function environmentWithoutGit(): NodeJS.ProcessEnv {
    return Object.fromEntries(
        Object.entries(process.env).filter(
            ([name]) => !name.startsWith("GIT_"),
        ),
    );
}

function countOf(paths: {
    directories: ReadonlySet<string>;
    files: ReadonlySet<string>;
}): number {
    return paths.directories.size + paths.files.size;
}

describe("the paths read from Git's output", () => {
    describe("when Git lists an ignored directory and an ignored file", () => {
        const output = `${IGNORED_DIRECTORY}/\0${IGNORED_FILE}\0`;

        it("should report the directory without its trailing slash", async () => {
            const ignored = await readFrom(output);

            expect([...ignored.directories]).toEqual([IGNORED_DIRECTORY]);
        });

        it("should report the file as an ignored file", async () => {
            const ignored = await readFrom(output);

            expect([...ignored.files]).toEqual([IGNORED_FILE]);
        });
    });

    describe("when Git lists nothing", () => {
        it("should report no ignored paths", async () => {
            const ignored = await readFrom("");

            expect(countOf(ignored)).toBe(0);
        });
    });

    describe("when Git prints a name in composed Unicode", () => {
        const composedName = "caf\u00e9";
        const decomposedName = "cafe\u0301";

        it("should match the same name in decomposed Unicode", async () => {
            const ignored = await readFrom(`${composedName}/\0`);

            expect(isUnderIgnoredDirectory(ignored, decomposedName)).toBe(true);
        });
    });
});

describe("isUnderIgnoredDirectory", () => {
    let ignored: GitIgnoredPaths;

    beforeEach(async () => {
        ignored = await readFrom(`${IGNORED_DIRECTORY}/\0`);
    });

    it("should treat the ignored directory itself as ignored", () => {
        expect(isUnderIgnoredDirectory(ignored, IGNORED_DIRECTORY)).toBe(true);
    });

    it("should treat a path below the ignored directory as ignored", () => {
        expect(
            isUnderIgnoredDirectory(ignored, `${IGNORED_DIRECTORY}/out/deep`),
        ).toBe(true);
    });

    it("should not treat a sibling with a shared name prefix as ignored", () => {
        expect(
            isUnderIgnoredDirectory(ignored, `${IGNORED_DIRECTORY}-tools`),
        ).toBe(false);
    });
});

describe("createGitIgnoredPathsReader", () => {
    describe("when Git succeeds", () => {
        it("should return the ignored paths Git listed", async () => {
            const read = createGitIgnoredPathsReader({
                runGit: async () => ({
                    status: "ok",
                    stdout: `${IGNORED_DIRECTORY}/\0`,
                }),
            });

            const ignored = await read(chance.word());

            expect([...ignored.directories]).toEqual([IGNORED_DIRECTORY]);
        });
    });

    describe("when the same directory is read repeatedly", () => {
        it("should start Git once and give every caller the same answer", async () => {
            const runGit = vi.fn(async () => EMPTY_OUTPUT);
            const read = createGitIgnoredPathsReader({ runGit });
            const directory = chance.word();

            const answers = await Promise.all([
                read(directory),
                read(directory),
                read(directory),
            ]);

            expect(runGit).toHaveBeenCalledTimes(1);
            expect(answers[1]).toBe(answers[0]);
            expect(answers[2]).toBe(answers[0]);
        });
    });

    describe("when different directories are read", () => {
        it("should start Git once for each", async () => {
            const runGit = vi.fn(async () => EMPTY_OUTPUT);
            const read = createGitIgnoredPathsReader({ runGit });

            await read("first");
            await read("second");

            expect(runGit).toHaveBeenCalledTimes(2);
        });
    });

    describe("when two readers read the same directory", () => {
        it("should ask Git again for the second reader", async () => {
            const runGit = vi.fn(async () => EMPTY_OUTPUT);
            const directory = chance.word();

            await createGitIgnoredPathsReader({ runGit })(directory);
            await createGitIgnoredPathsReader({ runGit })(directory);

            expect(runGit).toHaveBeenCalledTimes(2);
        });
    });

    describe("when there is nothing to read", () => {
        it("should report no ignored paths and no warning", async () => {
            const onUnavailable = vi.fn();
            const read = createGitIgnoredPathsReader({
                runGit: async () => ({ status: "unavailable" }),
                onUnavailable,
            });

            const ignored = await read(chance.word());

            expect(countOf(ignored)).toBe(0);
            expect(onUnavailable).not.toHaveBeenCalled();
        });
    });

    describe("when Git ran and failed", () => {
        const reason = chance.sentence();

        it("should report no ignored paths and name the reason once per directory", async () => {
            const onUnavailable = vi.fn();
            const read = createGitIgnoredPathsReader({
                runGit: async () => ({ status: "failed", reason }),
                onUnavailable,
            });
            const directory = chance.word();

            const ignored = await read(directory);
            await read(directory);

            expect(countOf(ignored)).toBe(0);
            expect(onUnavailable).toHaveBeenCalledTimes(1);
            expect(onUnavailable).toHaveBeenCalledWith(reason);
        });
    });
});

describe("createGitIgnoredPathsReader with the installed Git", () => {
    let workspace: string;
    let repository: string;

    beforeEach(async () => {
        workspace = await mkdtemp(join(await realpath(tmpdir()), "ignored-"));
        repository = join(workspace, "repository");
        await mkdir(repository);
        vi.stubEnv("HOME", workspace);
        vi.stubEnv("XDG_CONFIG_HOME", join(workspace, "config"));
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await rm(workspace, { recursive: true, force: true });
    });

    describe("when the directory is not in a Git work tree", () => {
        it("should report no ignored paths and no warning", async () => {
            const onUnavailable = vi.fn();

            const ignored = await createGitIgnoredPathsReader({
                onUnavailable,
            })(repository);

            expect(countOf(ignored)).toBe(0);
            expect(onUnavailable).not.toHaveBeenCalled();
        });
    });

    describe("when the directory sits inside another repository that ignores everything", () => {
        beforeEach(async () => {
            execFileSync("git", ["init", "--quiet"], {
                cwd: workspace,
                env: environmentWithoutGit(),
            });
            await writeFile(join(workspace, ".gitignore"), "*\n!*/\n");
            await writeFile(join(repository, "AGENTS.md"), "x");
        });

        it("should report no ignored paths, because that repository's rules say nothing about this project", async () => {
            const ignored = await createGitIgnoredPathsReader()(repository);

            expect(countOf(ignored)).toBe(0);
        });
    });

    describe("when the directory has a stub .git directory inside a repository that ignores everything", () => {
        beforeEach(async () => {
            execFileSync("git", ["init", "--quiet"], {
                cwd: workspace,
                env: environmentWithoutGit(),
            });
            await writeFile(join(workspace, ".gitignore"), "*\n!*/\n");
            await mkdir(join(repository, ".git"));
        });

        it("should report no ignored paths, because the stub is not a repository", async () => {
            const ignored = await createGitIgnoredPathsReader()(repository);

            expect(countOf(ignored)).toBe(0);
        });
    });

    describe("when the directory is a linked worktree whose .git is a file", () => {
        const worktree = () => join(workspace, "linked");

        beforeEach(async () => {
            const environment = environmentWithoutGit();
            execFileSync("git", ["init", "--quiet"], {
                cwd: repository,
                env: environment,
            });
            execFileSync(
                "git",
                [
                    "-c",
                    "user.name=tester",
                    "-c",
                    "user.email=tester@example.com",
                    "commit",
                    "--quiet",
                    "--allow-empty",
                    "-m",
                    "initial",
                ],
                { cwd: repository, env: environment },
            );
            execFileSync("git", ["worktree", "add", "--quiet", worktree()], {
                cwd: repository,
                env: environment,
            });
            await writeFile(
                join(worktree(), ".gitignore"),
                `${IGNORED_DIRECTORY}/\n`,
            );
            await mkdir(join(worktree(), IGNORED_DIRECTORY));
            await writeFile(join(worktree(), IGNORED_DIRECTORY, "a.md"), "x");
        });

        it("should list the ignored directory", async () => {
            const ignored = await createGitIgnoredPathsReader()(worktree());

            expect([...ignored.directories]).toEqual([IGNORED_DIRECTORY]);
        });
    });

    describe("when the directory does not exist", () => {
        it("should report no ignored paths and no warning", async () => {
            const onUnavailable = vi.fn();

            const ignored = await createGitIgnoredPathsReader({
                onUnavailable,
            })(join(workspace, "gone"));

            expect(countOf(ignored)).toBe(0);
            expect(onUnavailable).not.toHaveBeenCalled();
        });
    });

    describe("when the work tree ignores a directory", () => {
        beforeEach(async () => {
            execFileSync("git", ["init", "--quiet"], {
                cwd: repository,
                env: environmentWithoutGit(),
            });
            await writeFile(
                join(repository, ".gitignore"),
                `${IGNORED_DIRECTORY}/\n`,
            );
            await mkdir(join(repository, IGNORED_DIRECTORY));
            await writeFile(join(repository, IGNORED_DIRECTORY, "a.md"), "x");
        });

        it("should list the ignored directory", async () => {
            const ignored = await createGitIgnoredPathsReader()(repository);

            expect([...ignored.directories]).toEqual([IGNORED_DIRECTORY]);
        });

        describe("and a git hook environment points Git at an empty index", () => {
            const trackedFile = "kept.md";

            beforeEach(async () => {
                await writeFile(
                    join(repository, ".gitignore"),
                    `${IGNORED_DIRECTORY}/\n${trackedFile}\n`,
                );
                await writeFile(join(repository, trackedFile), "x");
                execFileSync("git", ["add", "--force", trackedFile], {
                    cwd: repository,
                    env: environmentWithoutGit(),
                });
                vi.stubEnv("GIT_INDEX_FILE", join(workspace, "empty-index"));
            });

            it("should still read the work tree's own index, so a tracked file is not reported ignored", async () => {
                const ignored = await createGitIgnoredPathsReader()(repository);

                expect([...ignored.files]).not.toContain(trackedFile);
            });
        });
    });

    describe("when Git is replaced by a program that fails", () => {
        const binDirectory = () => join(workspace, "bin");

        beforeEach(async () => {
            await mkdir(join(repository, ".git"));
            await writeFile(join(repository, ".git", "HEAD"), "ref: x\n");
        });

        async function installFakeGit(script: string): Promise<void> {
            await mkdir(binDirectory(), { recursive: true });
            const path = join(binDirectory(), "git");
            await writeFile(path, `#!/bin/sh\n${script}\n`);
            await chmod(path, 0o755);
            vi.stubEnv(
                "PATH",
                `${binDirectory()}${delimiter}${process.env.PATH ?? ""}`,
            );
        }

        it("should warn with Git's message when Git refuses for another reason than a missing work tree", async () => {
            const refusal = "fatal: detected dubious ownership in repository";
            await installFakeGit(`echo "${refusal}" >&2; exit 128`);
            const onUnavailable = vi.fn();

            const ignored = await createGitIgnoredPathsReader({
                onUnavailable,
            })(repository);

            expect(countOf(ignored)).toBe(0);
            expect(onUnavailable).toHaveBeenCalledWith(refusal);
        });

        it("should stay silent when Git says the directory is not a repository", async () => {
            await installFakeGit(
                'echo "fatal: not a git repository" >&2; exit 128',
            );
            const onUnavailable = vi.fn();

            await createGitIgnoredPathsReader({ onUnavailable })(repository);

            expect(onUnavailable).not.toHaveBeenCalled();
        });

        it("should stay silent when the scan root sits inside an ignored directory", async () => {
            await installFakeGit(
                'echo "fatal: git ls-files: internal error - directory entry not superset of prefix" >&2; exit 128',
            );
            const onUnavailable = vi.fn();

            await createGitIgnoredPathsReader({ onUnavailable })(repository);

            expect(onUnavailable).not.toHaveBeenCalled();
        });

        it("should run Git from outside the scanned directory and point it there with -C", async () => {
            const record = join(workspace, "invocation.log");
            await installFakeGit(`pwd > "${record}"; echo "$@" >> "${record}"`);

            await createGitIgnoredPathsReader()(repository);

            const [workingDirectory, argumentsLine] = (
                await readFile(record, "utf8")
            )
                .trim()
                .split("\n");
            expect(workingDirectory).not.toBe(repository);
            expect(argumentsLine).toContain(`-C ${repository}`);
        });

        it("should warn that Git timed out when it does not finish in time", async () => {
            await installFakeGit("sleep 5");
            const onUnavailable = vi.fn();

            await createGitIgnoredPathsReader({
                onUnavailable,
                timeoutMs: 100,
            })(repository);

            expect(onUnavailable).toHaveBeenCalledWith(
                expect.stringContaining("did not finish"),
            );
        });

        it("should warn that the output was too large when Git writes more than the limit", async () => {
            await installFakeGit("printf 'aaaaaaaaaaaaaaaaaaaa/\\0'");
            const onUnavailable = vi.fn();

            await createGitIgnoredPathsReader({
                onUnavailable,
                maxOutputBytes: 4,
            })(repository);

            expect(onUnavailable).toHaveBeenCalledWith(
                expect.stringContaining("more than 4 bytes"),
            );
        });
    });
});
