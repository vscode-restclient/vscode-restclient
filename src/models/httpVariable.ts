import { HttpResponse } from './httpResponse';

export type HttpVariableValue = string | {} | HttpResponse;

export interface HttpVariable {
    name: string;
    value?: HttpVariableValue;
    error?: any;
    warning?: any;
    /** What the comment lines right above a file variable say about it (hover, completion). */
    description?: string;
    /**
     * The value came from a server (a value `# @set` took): it is used as it
     * is, never searched again for `{{…}}`.
     */
    literal?: boolean;
}

export interface HttpVariableContext {
    rawRequest: string;
    parsedRequest: string;
    /**
     * Shared by every reference of one request: each file variable is
     * resolved once for it, so `@id = {{$guid}}` is one id wherever it ends up.
     */
    request?: { fileVariables?: (name: string) => Promise<string | undefined> };
    /**
     * The text is only to be shown (the outline): a sign-in or a secret in it
     * is left as written instead of resolved (#123).
     */
    display?: boolean;
}
