const WORKSPACE_SOURCE = /^packages\/[^/]+\/src\/.+\.tsx?$/;
const NOT_PRODUCTION = /\.(?:d|test|spec)\.tsx?$/;

/**
 * Whether a tracked path is TypeScript that ships from a workspace package's
 * `src` folder: the files the layering policy has to account for. Tests and
 * declaration files are not production code, and scaffold templates live
 * outside `src`.
 */
export function isProductionSourceFile(path: string): boolean {
    return WORKSPACE_SOURCE.test(path) && !NOT_PRODUCTION.test(path);
}

const TEST_FOLDER = /\/(?:__tests__|__mocks__)\//;

/**
 * Whether a production source file sits in a `__tests__` or `__mocks__`
 * folder. Coach 0.15.0 takes any file there for a test and, under the gate's
 * default `--scope production`, does not check its imports, while this repo
 * counts it as production and the layer prefixes still claim it.
 */
export function isProductionFileCoachTreatsAsTest(path: string): boolean {
    return isProductionSourceFile(path) && TEST_FOLDER.test(path);
}

const SOURCE_FOLDER = /^packages\/[^/]+\/src\//;
// tsc and Biome take any letter case for a script extension, and the layer
// checks place only the lowercase `.ts` and `.tsx`, so the match is
// case-insensitive and the exception is not.
const SCRIPT_EXTENSION = /\.[cm]?[jt]sx?$/i;
const READ_BY_COACH = /\.tsx?$/;

/**
 * Whether a tracked path is a script under a workspace package's `src` folder
 * that is not `.ts` or `.tsx`: `.mts`, `.cts`, `.js`, `.mjs`, `.cjs` or
 * `.jsx`, or any of them in another letter case (`.TS`, `.mJs`). Coach 0.15.0
 * does not analyze JavaScript, and it reads `.mts` and `.cts` but the policy
 * tests here only place `.ts` and `.tsx` in layers. tsc and Biome accept such
 * a file, so it could hide its imports. Only script extensions
 * count: a JSON or markdown asset under `src` is no script, and a declaration
 * file (`.d.ts`) ends in `.ts`.
 */
export function isScriptCoachDoesNotRead(path: string): boolean {
    return (
        SOURCE_FOLDER.test(path) &&
        SCRIPT_EXTENSION.test(path) &&
        !READ_BY_COACH.test(path)
    );
}
