const NAMED_ESCAPES: Readonly<Record<string, string>> = {
    "\n": "\\n",
    "\r": "\\r",
    "\t": "\\t",
    "\\": "\\\\",
};

const FORMAT_CHARACTER = /\p{Cf}/u;
const BASIC_MULTILINGUAL_PLANE_END = 0xffff;

function escapeCharacter(character: string, code: number): string {
    const named = NAMED_ESCAPES[character];
    if (named !== undefined) {
        return named;
    }
    const hex = code.toString(16);
    return code > BASIC_MULTILINGUAL_PLANE_END
        ? `\\u{${hex}}`
        : `\\u${hex.padStart(4, "0")}`;
}

function isControlOrFormat(character: string, code: number): boolean {
    const isC0Control = code <= 0x1f;
    const isDeleteOrC1Control = code >= 0x7f && code <= 0x9f;
    const isUnicodeLineSeparator = code === 0x2028 || code === 0x2029;
    return (
        isC0Control ||
        isDeleteOrC1Control ||
        isUnicodeLineSeparator ||
        FORMAT_CHARACTER.test(character)
    );
}

function escapeWhere(
    text: string,
    needsEscape: (character: string, code: number) => boolean,
): string {
    return Array.from(text, (character) => {
        const code = character.codePointAt(0) ?? 0;
        return needsEscape(character, code)
            ? escapeCharacter(character, code)
            : character;
    }).join("");
}

/** For one value on its own: backslashes are doubled, so nothing is ambiguous. */
export function escapeForTerminal(text: string): string {
    return escapeWhere(
        text,
        (character, code) =>
            character === "\\" || isControlOrFormat(character, code),
    );
}

/**
 * For a whole line of output: backslashes stay, so Windows paths and prose read
 * as written. Line breaks are escaped, so a file name cannot start a new line.
 */
export function escapeControlCharacters(text: string): string {
    return escapeWhere(text, isControlOrFormat);
}

// JSON.stringify already escapes C0 controls, and the line breaks it adds
// between values must stay.
const UNESCAPED_BY_JSON = /[\u007f-\u009f\u2028\u2029]|\p{Cf}/gu;

/** Rewrites serialized JSON so that it parses to the same value. */
export function escapeJsonForTerminal(json: string): string {
    return json.replace(UNESCAPED_BY_JSON, (character) =>
        Array.from(
            { length: character.length },
            (_, index) =>
                `\\u${character.charCodeAt(index).toString(16).padStart(4, "0")}`,
        ).join(""),
    );
}

function messagesOf(error: unknown): string[] {
    return error instanceof Error
        ? [error.message, ...messagesOf(error.cause)]
        : [String(error ?? "")];
}

// The mark keeps a later line from being read as output of its own, such as a
// workflow command, which the Actions runner accepts after leading spaces.
const CONTINUATION = "\n  | ";

function escapeLines(text: string): string {
    return text.split(/\r?\n/).map(escapeControlCharacters).join(CONTINUATION);
}

/**
 * The error to hand to whatever prints an uncaught failure. It is the original
 * when its text is safe, and otherwise an escaped copy without its causes.
 */
export function toTerminalSafeError(error: unknown): unknown {
    const isSafe = messagesOf(error).every(
        (message) => escapeControlCharacters(message) === message,
    );
    if (isSafe) {
        return error;
    }
    if (!(error instanceof Error)) {
        return new Error(escapeLines(String(error)));
    }
    const safe = new Error(escapeLines(error.message));
    const stack = error.stack ?? "";
    const messageAt = stack.indexOf(error.message);
    const frames =
        messageAt === -1 ? "" : stack.slice(messageAt + error.message.length);
    safe.stack = `${escapeControlCharacters(error.name)}: ${safe.message}${frames}`;
    return safe;
}
