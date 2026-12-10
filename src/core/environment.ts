import * as path from 'path';
import * as fs from 'fs';

/**
 * The only thing the core needs from the outside world.
 *
 * In VS Code the extension implements it; in the terminal, the runner. The
 * parser and the HTTP client are already pure code, so with this the same
 * `.http` file runs in the editor and on a continuous integration server.
 */
export interface EnvironmentData {
    /** Warnings for the user: a dialog in the editor, a line on stderr outside it. */
    warn(message: string): void;
    /** A mistake in the settings that is ignored, not interrupting: the REST output channel in the editor, stderr outside it. */
    logError?(message: string): void;
    /** Root that relative paths are resolved against. */
    root(): string | undefined;
    /** The .http file in play, if any: the last resort for relative paths. */
    currentFile(): string | undefined;
}

/** Terminal environment: warnings go to stderr so they do not pollute the output. */
export function terminalEnvironment(root: string, currentFile?: string): EnvironmentData {
    return {
        warn: (message: string) => process.stderr.write(`warning: ${message}\n`),
        logError: (message: string) => process.stderr.write(`error: ${message}\n`),
        root: () => path.resolve(root),
        currentFile: () => currentFile
    };
}

/**
 * Resolves a relative path against the root first and the directory of the
 * current .http file second, the order the user guide promises (Request Body,
 * docs/guide/requests.md). Returns the first
 * candidate that exists, so a miss in the root no longer hides a hit next to the file.
 */
export function resolveRelativePath(relativePath: string, environment: Pick<EnvironmentData, 'root' | 'currentFile'>): string | undefined {
    const root = environment.root();
    const currentFile = environment.currentFile();
    const candidates = [
        root ? path.join(root, relativePath) : undefined,
        currentFile ? path.join(path.dirname(currentFile), relativePath) : undefined
    ];
    return candidates.find((candidate): candidate is string => candidate !== undefined && fs.existsSync(candidate));
}
