// What an `Authorization` header written in a .http file stands for. One place
// for whoever sends the request and whoever writes it as code: they were two
// copies, only one of them was corrected, and a request copied as cURL carried
// half the password. No `vscode` here.

/**
 * `user:password` of a `Basic` header whose credentials are written in clear
 * (`Basic user:password` or `Basic user password`). `undefined` when they are
 * already in base64, and for any other scheme: the header goes as it is.
 *
 * The password may have colons and spaces inside: what separates is the FIRST
 * `:` of everything after the scheme, or the first space when there is none.
 */
export function basicCredential(authorization: string): string | undefined {
    const [scheme, user, ...rest] = authorization.split(/\s+/);
    if (scheme.toLowerCase() !== 'basic' || user === undefined) {
        return undefined;
    }
    const all = [user, ...rest].join(' ');
    if (all.includes(':')) {
        return all;
    }
    return rest.length > 0 ? `${user}:${rest.join(' ')}` : undefined;
}
