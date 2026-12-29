import { AsyncLocalStorage } from 'async_hooks';
import * as path from 'path';
import { TextDocument, window, workspace } from 'vscode';

/**
 * The document a request is being sent from, when that is not a question of
 * which editor is in front: the tools for agents send a file by name while
 * the focus is wherever the agent left it (the chat, the Output panel, another
 * file). It holds for the whole asynchronous chain started inside
 * `sendingFrom`, and for nothing else going on at the same time.
 */
const documentBeingSent = new AsyncLocalStorage<TextDocument>();

/** Runs `work` with `document` as the current document, whatever editor is active. */
export function sendingFrom<T>(document: TextDocument, work: () => Promise<T>): Promise<T> {
    return documentBeingSent.run(document, work);
}

export function getWorkspaceRootPath(): string | undefined {
    const document = getCurrentTextDocument();
    if (document) {
        const fileUri = document.uri;
        const workspaceFolder = workspace.getWorkspaceFolder(fileUri);
        if (workspaceFolder) {
            return workspaceFolder.uri.toString();
        }
    }
}

export function getCurrentHttpFileName(): string | undefined {
    const document = getCurrentTextDocument();
    if (document) {
        const filePath = document.fileName;
        return path.basename(filePath, path.extname(filePath));
    }
}

export function getCurrentHttpFilePath(): string | undefined {
    return getCurrentTextDocument()?.fileName;
}

/**
 * The document the variables, the settings and the relative paths of a
 * request are read against: the one being sent by name, if any; otherwise the
 * one of the active editor.
 */
export function getCurrentTextDocument(): TextDocument | undefined {
    return documentBeingSent.getStore() ?? window.activeTextEditor?.document;
}
