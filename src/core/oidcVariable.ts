// What is written after `$oidcAccessToken`: `new` and `name:value` pairs,
// separated by spaces, in any order. No vscode here: the editor resolves the
// variable with it, and explains with it why one did not resolve.

/** The parameters the variable takes, in the order the guide lists them. */
export const OIDC_PARAMETERS = ['clientId', 'issuer', 'callbackDomain', 'callbackPort', 'authorizeEndpoint', 'tokenEndpoint', 'scopes', 'audience'] as const;

export type OidcParameter = typeof OIDC_PARAMETERS[number];

/** Without these three there is no sign-in to start. */
export const OIDC_REQUIRED: readonly OidcParameter[] = ['clientId', 'authorizeEndpoint', 'tokenEndpoint'];

export interface OidcVariable {
    /** `new` was written: the token kept from an earlier sign-in is not used. */
    forceNew: boolean;
    values: Partial<Record<OidcParameter, string>>;
    /** The words that could not be read, as written and in their order. */
    notUnderstood: string[];
    /** The required parameters that were not given. */
    missing: OidcParameter[];
}

const NAME = '$oidcAccessToken';
const FORCE_NEW = 'new';

/**
 * Reads the text of the variable, `$oidcAccessToken` included. A word is
 * `new`, or `name:value` with one of the names above and a value; anything
 * else is kept in `notUnderstood`, and so is a name given a second time.
 *
 * `scopes:` is a list separated by commas, with no space: a space ends the
 * value, and the scope after it is a word that is not understood. Empty items
 * of the list are dropped.
 */
export function readOidcVariable(text: string): OidcVariable {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words[0] === NAME) {
        words.shift();
    }
    const result: OidcVariable = { forceNew: false, values: {}, notUnderstood: [], missing: [] };
    for (const word of words) {
        if (word === FORCE_NEW && !result.forceNew) {
            result.forceNew = true;
            continue;
        }
        const colon = word.indexOf(':');
        const name = colon > 0 ? word.slice(0, colon) as OidcParameter : undefined;
        let value = colon > 0 ? word.slice(colon + 1) : '';
        if (name === 'scopes') {
            value = value.split(',').filter(Boolean).join(',');
        }
        const readable = name !== undefined
            && OIDC_PARAMETERS.includes(name)
            && value !== ''
            && result.values[name] === undefined
            && (name !== 'callbackPort' || /^[0-9]+$/.test(value));
        if (!readable) {
            result.notUnderstood.push(word);
            continue;
        }
        result.values[name!] = value;
    }
    result.missing = OIDC_REQUIRED.filter(name => result.values[name] === undefined);
    return result;
}
