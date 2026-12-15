import * as crypto from 'crypto';
import fs from 'fs';
import * as http from "http";
import * as https from "https";
import * as jws from 'jws';
import fetch from 'node-fetch';
import path from 'path';
import sanitizeHtml from 'sanitize-html';
import { SecureContextOptions } from 'tls';
import { v4 as uuid } from 'uuid';
import { env, l10n, Uri, window } from "vscode";
import { IRestClientSettings, SystemSettings } from '../../models/configurationSettings';
import { MemoryCache } from '../memoryCache';
import { resolveRelativePath } from '../../core/environment';
import { findCallbackCertificate, HostCertificateConflictError, HostCertificateSettings } from '../../core/hostCertificateMatcher';
import { getCurrentHttpFilePath, getWorkspaceRootPath } from '../workspaceUtility';

type ServerAuthorizationCodeResponse = {
  // Success case
  code?: string;
  client_info?: string;
  state?: string;
  cloud_instance_name?: string;
  cloud_instance_host_name?: string;
  cloud_graph_host_name?: string;
  msgraph_host?: string;
  // Error case
  error?: string;
  error_uri?: string;
  error_description?: string;
  suberror?: string;
  timestamp?: string;
  trace_id?: string;
  correlation_id?: string;
  claims?: string;
  // Native Account ID
  accountId?: string;
};

/** The sign-in waiting on each port: a new one on the same port takes its place. */
const waitingOnPort = new Map<number, CodeLoopbackClient>();

export class CodeLoopbackClient {
  /** The port the provider sends the callback to. */
  port: number;
  private server!: http.Server | https.Server;
  /** Ends the wait of this sign-in, with why. */
  private abandon: ((error: Error) => void) | undefined;
  /** Where the certificate of this server is, by its `callbackDomain`; nothing when no entry is for it. */
  private certificatePaths: HostCertificateSettings | undefined;
  /** The keys of the setting written with a port: none of them can be for this server. */
  private keysWithPort: string[] = [];

  private constructor(private callbackDomain: string, port: number) {
    this.port = port;
  }

  /**
   * The server of the callback, on the port the provider was given. The
   * certificate is looked up here, before the browser is opened: entries in
   * conflict stop the sign-in now, not once the user has signed in and the
   * callback fails.
   */
  static async initialize(callbackDomain: string, port: number): Promise<CodeLoopbackClient> {
    const loopbackClient = new CodeLoopbackClient(callbackDomain, port);
    loopbackClient.certificatePaths = loopbackClient.findCertificatePaths();
    return loopbackClient;
  }

  /** What the callback brings, once it arrives. */
  private codeListener: Promise<ServerAuthorizationCodeResponse & { url: string }> | undefined;

  /**
   * Starts the server of the callback, and resolves once it listens. It is
   * started before the browser is opened (#120): what keeps it from starting
   * (no certificate for the domain, one that does not load, the port taken)
   * ends the sign-in here, with the reason. Before, the browser was opened, a
   * warning was shown and the sign-in waited for a callback that could never
   * arrive.
   */
  async listen(successTemplate?: string, errorTemplate?: string): Promise<void> {
    if (this.server) {
      throw new Error('Loopback server already exists. Cannot create another.');
    }

    // A sign-in still waiting on this port (the tab closed, a second Send) gives way
    // to this one: otherwise the port is taken by the extension itself for minutes.
    const before = waitingOnPort.get(this.port);
    if (before) {
      await before.giveWay();
    }

    let settle!: { resolve: (value: ServerAuthorizationCodeResponse & { url: string }) => void; reject: (error: Error) => void };
    this.codeListener = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    this.abandon = settle.reject;
    // Nobody waits for it until the browser is open: a rejection before that is not one nobody handles.
    this.codeListener.catch(() => undefined);

    const handler = async (req: http.IncomingMessage, res: http.ServerResponse) => {
      const url = req.url;
      if (!url) {
        res.end(errorTemplate || "Error occurred loading redirectUrl");
        settle.reject(new Error('Loopback server callback was invoked without a url. This is unexpected.'));
        return;
      } else if (url === "/") {
        res.end(successTemplate || "Auth code was successfully acquired. You can close this window now.");
        return;
      }

      const authCodeResponse = CodeLoopbackClient.getDeserializedQueryString(url);
      if (authCodeResponse.code) {
        const redirectUri = this.getRedirectUri();
        res.writeHead(302, { location: redirectUri }); // Prevent auth code from being saved in the browser history
        res.end();
      } else {
        res.end(`Authorization Server Error:${sanitizeHtml(JSON.stringify(authCodeResponse))}`);
        settle.reject(new Error(`Authorization Server Error:${JSON.stringify(authCodeResponse)}`));
      }
      settle.resolve({ url, ...authCodeResponse });
    };

    const certificate = this.getSslCertificate();
    let server: http.Server | https.Server;
    try {
      server = certificate ? https.createServer(certificate, handler) : http.createServer(handler);
    } catch (ex) {
      throw new Error(l10n.t('The server for the callback of the sign-in did not start: {0}', ex instanceof Error ? ex.message : String(ex)));
    }
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', (ex: NodeJS.ErrnoException) => reject(new Error(l10n.t('The server for the callback of the sign-in did not start: {0}',
        ex.code === 'EADDRINUSE' ? l10n.t('port {0} is taken; the provider sends the callback to that one', this.port) : ex.message))));
      server.once('listening', () => resolve());
      server.listen(this.port);
    });
    waitingOnPort.set(this.port, this);
  }

  /** Ends the wait of this sign-in for a newer one on the same port, and frees the port. */
  private async giveWay(): Promise<void> {
    this.abandon?.(new Error(l10n.t('A newer sign-in took the place of this one.')));
    await new Promise<void>(resolve => this.server ? this.server.close(() => resolve()) : resolve());
    if (waitingOnPort.get(this.port) === this) {
      waitingOnPort.delete(this.port);
    }
  }

  /**
   * The callback, or an error once `ms` have passed without it: the browser
   * closed, the sign-in left halfway, a provider that never sends it back.
   * Before, the wait had no end.
   */
  async waitForCode(ms: number): Promise<ServerAuthorizationCodeResponse & { url: string }> {
    if (!this.codeListener) {
      throw new Error('The server for the callback is not listening.');
    }
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(ms >= 60000
        ? l10n.t('The sign-in was not completed in the browser within {0} minutes.', Math.round(ms / 60000))
        : l10n.t('The sign-in was not completed in the browser within {0} seconds.', Math.round(ms / 1000)))), ms);
    });
    try {
      return await Promise.race([this.codeListener, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The entry of rest-client.oidcCertificates for the `callbackDomain`. The keys
   * are those of rest-client.certificates (#26): any case, `*.` and `**.`. As
   * there, entries in conflict are an error and no other entry is used instead.
   */
  private findCertificatePaths(): HostCertificateSettings | undefined {
    if (!this.callbackDomain) {
      // No domain: the callback goes to http://localhost, and no certificate is looked up.
      return undefined;
    }
    const settings = SystemSettings.Instance as IRestClientSettings;
    try {
      return findCallbackCertificate(
        this.callbackDomain, settings.oidcCertificates,
        key => warnInvalidCertificateKey(key),
        key => this.keysWithPort.push(key))?.value ?? undefined;
    } catch (ex) {
      if (ex instanceof HostCertificateConflictError) {
        const message = l10n.t('Conflicting entries in {0}: {1}. Case-equivalent keys must have identical cert, key, pfx and passphrase settings.', ex.setting, ex.keys.map(key => JSON.stringify(key)).join(', '));
        remoteOutput.appendLine(`Error: ${message}`);
        throw new Error(message);
      }
      throw ex;
    }
  }

  /**
   * The certificate of an `https` callback, or `null` when the callback is
   * `http://localhost` (no `callbackDomain`). With a domain the callback is
   * `https`, so a certificate that is missing or does not load is an error:
   * a server over plain HTTP could never receive it (#120).
   */
  private getSslCertificate(): SecureContextOptions | null {
    if (!this.callbackDomain) {
      return null;
    }
    const { cert: certPath, key: keyPath, pfx: pfxPath, passphrase } = this.certificatePaths ?? {};
    if (!certPath && !keyPath && !pfxPath) {
      // Whoever knows rest-client.certificates writes the port, as there: say why that key was not it.
      const hint = this.keysWithPort.length > 0
        ? ' ' + l10n.t('A key of rest-client.oidcCertificates is written without a port: {0} cannot match.', this.keysWithPort.map(key => JSON.stringify(key)).join(', '))
        : '';
      const message = l10n.t('No certificates found for {0} in rest-client.oidcCertificates: the callback goes to https://{0}, and its server cannot receive it without one.', this.callbackDomain) + hint;
      remoteOutput.appendLine(`Error: ${message}`);
      throw new Error(message);
    }
    let certificate: SecureContextOptions;
    try {
      certificate = { cert: this.resolveCertificate(certPath), key: this.resolveCertificate(keyPath), pfx: this.resolveCertificate(pfxPath), passphrase };
    } catch (ex) {
      throw new Error(l10n.t('The certificate for {0} could not be read: {1}', this.callbackDomain, ex instanceof Error ? ex.message : String(ex)));
    }
    if (!(certificate.cert && certificate.key || certificate.pfx)) {
      throw new Error(l10n.t('The certificate for {0} could not be read: {1}', this.callbackDomain, l10n.t('a file it names does not exist')));
    }
    return certificate;
  }

  private resolveCertificate(absoluteOrRelativePath: string | undefined): Buffer | undefined {
    if (absoluteOrRelativePath === undefined) {
      return undefined;
    }

    if (path.isAbsolute(absoluteOrRelativePath)) {
      if (!fs.existsSync(absoluteOrRelativePath)) {
        reportError(`Certificate path ${absoluteOrRelativePath} doesn't exist, please make sure it exists.`);
        return undefined;
      } else {
        return fs.readFileSync(absoluteOrRelativePath);
      }
    }

    const rootPath = getWorkspaceRootPath();
    const resolved = resolveRelativePath(absoluteOrRelativePath, {
      root: () => rootPath ? Uri.parse(rootPath).fsPath : undefined,
      currentFile: getCurrentHttpFilePath
    });
    if (resolved) {
      return fs.readFileSync(resolved);
    }

    window.showWarningMessage(`Certificate path ${absoluteOrRelativePath} doesn't exist, please make sure it exists.`);
    return undefined;
  }

  /**
   * Get the redirect uri for the loopback server
   * @returns
   */
  getRedirectUri(): string {
    if (!this.server) {
      throw new Error('No loopback server exists yet.');
    }

    const address = this.server.address();
    if (!address || typeof address === "string" || !address.port) {
      this.closeServer();
      throw new Error('Loopback server address is not type string. This is unexpected.');
    }

    const port = address && address.port;

    return `${this.callbackDomain ? 'https' : 'http'}://${this.callbackDomain ?? 'localhost'}:${port}`;
  }

  /**
   * Close the loopback server
   */
  closeServer(): void {
    if (waitingOnPort.get(this.port) === this) {
      waitingOnPort.delete(this.port);
    }
    if (!!this.server) {
      this.server.close();
    }
  }

  /**
   * Returns URL query string as server auth code response object.
   */
  static getDeserializedQueryString(
    query: string
  ): ServerAuthorizationCodeResponse {
    // Check if given query is empty
    if (!query) {
      return {};
    }
    // Strip the ? symbol if present
    const parsedQueryString = this.parseQueryString(query);
    // If ? symbol was not present, above will return empty string, so give original query value
    const deserializedQueryString: ServerAuthorizationCodeResponse =
      this.queryStringToObject(
        parsedQueryString || query
      );
    // Check if deserialization didn't work
    if (!deserializedQueryString) {
      throw "Unable to deserialize query string";
    }
    return deserializedQueryString;
  }

  /**
   * Parses query string from given string. Returns empty string if no query symbol is found.
   * @param queryString
   */
  static parseQueryString(queryString: string): string {
    const queryIndex1 = queryString.indexOf("?");
    const queryIndex2 = queryString.indexOf("/?");
    if (queryIndex2 > -1) {
      return queryString.substring(queryIndex2 + 2);
    } else if (queryIndex1 > -1) {
      return queryString.substring(queryIndex1 + 1);
    }
    return "";
  }
  /**
   * Parses string into an object.
   *
   * @param query
   */
  static queryStringToObject(query: string): ServerAuthorizationCodeResponse {
    const obj: { [key: string]: string } = {};
    const params = query.split("&");
    const decode = (s: string) => decodeURIComponent(s.replace(/\+/g, " "));
    params.forEach((pair) => {
      if (pair.trim()) {
        const [key, value] = pair.split(/=(.+)/g, 2); // Split on the first occurence of the '=' character
        if (key && value) {
          obj[decode(key)] = decode(value);
        }
      }
    });
    return obj as ServerAuthorizationCodeResponse;
  }
}

export const CALLBACK_PORT = 7777;

/**
 * How long the sign-in waits for the browser to come back: five minutes, time
 * enough for a password and a second factor. The tests shorten it through the
 * environment, which they share with the extension.
 */
function signInWaitMs(): number {
  const forTests = Number(process.env.RC_TEST_OIDC_WAIT_MS);
  return forTests > 0 && forTests <= 5 * 60 * 1000 ? forTests : 5 * 60 * 1000;
}

export const remoteOutput = window.createOutputChannel('REST-OIDC');

const reportError = (msg: string, ex: Error | null = null ) => {
  window.showWarningMessage(`Message: ${msg} Exception: ${ex?.message}`);
  remoteOutput.appendLine(`Error: ${msg} Exception: ${ex?.message} Stack:${ex?.stack}`);
};

const warnedInvalidCertificateKeys = new Set<string>();

/** Once per key and session, in the REST-OIDC channel and without a popup, as rest-client.certificates does in its own. */
const warnInvalidCertificateKey = (key: string) => {
  if (warnedInvalidCertificateKeys.has(key)) {
    return;
  }
  warnedInvalidCertificateKeys.add(key);
  remoteOutput.appendLine(`Error: Ignoring invalid key ${JSON.stringify(key)} in rest-client.oidcCertificates. A wildcard must be a leading "*." or "**." label.`);
};

interface TokenInformation {
  access_token: string;
  refresh_token: string;
}

export class OidcClient {
  private _tokenInformation: TokenInformation | undefined;
  private _pendingStates: string[] = [];
  private _codeVerfifiers = new Map<string, string>();
  private _scopes = new Map<string, string[]>();

  constructor(private clientId: string,
    private callbackDomain: string,
    private callbackPort: number,
    private authorizeEndpoint: string,
    private tokenEndpoint: string,
    private scopes: string,
    private audience: string,
  ) {
  }

  public static async getAccessToken(forceNew: boolean, clientId: string, callbackDomain: string, callbackPort: number,
    authorizeEndpoint: string,
    tokenEndpoint: string,
    scopes: string,
    audience: string): Promise<string | undefined> {
    const key = `${clientId}--${callbackDomain}-${callbackPort}-${authorizeEndpoint}-${tokenEndpoint}-${scopes}-${audience}`;
    const cache = MemoryCache.createOrGet<OidcClient>('oidc');

    const client = cache.get(key) ?? new OidcClient(clientId, callbackDomain, callbackPort, authorizeEndpoint, tokenEndpoint, scopes, audience);
    cache.set(key, client);
    if (forceNew) {
      client.cleanupTokenCache();
    }

    return client.getAccessToken();
  }

  public cleanupTokenCache() {
    this._tokenInformation = undefined;
  }

  get redirectUri() {
    return `${this.callbackDomain ? 'https' : 'http'}://${this.callbackDomain ?? 'localhost'}:${this.callbackPort}`;
  }

  public async getAccessToken(): Promise<string | undefined> {
    const tryDecode = (token: string): any => {
      try {
        const { payload } = jws.decode(token) ?? {};
        return JSON.parse(payload);
      } catch (ex) {
        reportError('Faild to decode access token', ex);
        return null;
      }
    };
    if (this._tokenInformation?.access_token) {
      const payloadJson = tryDecode(this._tokenInformation.access_token);
      if (payloadJson === null || payloadJson.exp && payloadJson.exp > Date.now() / 1000) {
        return this._tokenInformation.access_token;
      }
      // Expired. Without a refresh token, or when refreshing fails, the user signs in again
      // instead of every request failing until `new` is written.
      const held = this._tokenInformation;
      this._tokenInformation = undefined;
      if (held.refresh_token) {
        try {
          this._tokenInformation = await this.getAccessTokenByRefreshToken(held.refresh_token, this.clientId);
          return this._tokenInformation.access_token;
        } catch (ex) {
          remoteOutput.appendLine(`Error: refreshing the token failed, signing in again: ${ex instanceof Error ? ex.message : String(ex)}`);
        }
      }
    }

    const nonceId = uuid();

    // Retrieve all required scopes
    const scopes = this.getScopes((this.scopes ?? "").split(','));

    const codeVerifier = toBase64UrlEncoding(crypto.randomBytes(32));
    const codeChallenge = toBase64UrlEncoding(sha256(codeVerifier));

    let callbackUri = await env.asExternalUri(Uri.parse(this.redirectUri));

    remoteOutput.appendLine(`Callback URI: ${callbackUri.toString(true)}`);

    const callbackQuery = new URLSearchParams(callbackUri.query);
    const stateId = callbackQuery.get('state') || nonceId;

    remoteOutput.appendLine(`State ID: ${stateId}`);
    remoteOutput.appendLine(`Nonce ID: ${nonceId}`);

    callbackQuery.set('state', encodeURIComponent(stateId));
    callbackQuery.set('nonce', encodeURIComponent(nonceId));
    callbackUri = callbackUri.with({
      query: callbackQuery.toString()
    });

    this._pendingStates.push(stateId);
    this._codeVerfifiers.set(stateId, codeVerifier);
    this._scopes.set(stateId, scopes);

    const params = [
      ['response_type', "code"],
      ['client_id', this.clientId],
      ['redirect_uri', this.redirectUri],
      ['state', stateId],
      ['scope', scopes.join(' ')],
      ['prompt', "login"],
      ['code_challenge_method', 'S256'],
      ['code_challenge', codeChallenge],
    ];

    if (this.audience) {
      params.push(['resource', this.audience]);
    }

    const searchParams = new URLSearchParams(params as [string, string][]);

    // An endpoint may come with a query of its own (a tenant, a policy): ours is added to it.
    const uri = Uri.parse(`${this.authorizeEndpoint}${this.authorizeEndpoint.includes('?') ? '&' : '?'}${searchParams.toString()}`);

    remoteOutput.appendLine(`Login URI: ${uri.toString(true)}`);

    let loopbackClient: CodeLoopbackClient | undefined;

    try {
      // Inside the `try`: if it throws, what was noted above for this sign-in is still cleaned up.
      loopbackClient = await CodeLoopbackClient.initialize(this.callbackDomain, this.callbackPort);
      // Listening before the browser is opened: a server that cannot start says so, and nobody signs in for nothing.
      await loopbackClient.listen();
      if (!await env.openExternal(uri)) {
        // Declined in the dialog VS Code shows for an address it does not trust: nothing will come back.
        throw new Error(l10n.t('The browser was not opened for the sign-in.'));
      }
      const callBackResp = await loopbackClient.waitForCode(signInWaitMs());

      let timer: NodeJS.Timeout | undefined;
      const resp = await Promise.race([
        this._handleCallback(Uri.parse(callBackResp.url)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(l10n.t('The provider did not answer the exchange of the code within a minute.'))), 60000);
        }),
      ]).finally(() => clearTimeout(timer));
      this._tokenInformation = resp;
      return resp.access_token;
    } finally {
      loopbackClient?.closeServer();
      this._pendingStates = this._pendingStates.filter(n => n !== stateId);
      this._codeVerfifiers.delete(stateId);
      this._scopes.delete(stateId);
    }
  }

  private async getAccessTokenByRefreshToken(refreshToken: string, clientId: string): Promise<TokenInformation> {
    const postData = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken
    }).toString();

    const response = await fetch(this.tokenEndpoint, {
      method: 'POST',
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        'Content-Length': postData.length.toString()
      },
      body: postData
    });

    const json: { access_token?: string; refresh_token?: string } | undefined = await response.json().catch(() => undefined);
    if (response.status !== 200 || !json?.access_token) {
      throw new Error(`Failed to retrieve access token: ${response.status} ${JSON.stringify(json ?? null)}`);
    }
    // A provider that does not rotate it sends none back: the one held still serves.
    return { access_token: json.access_token, refresh_token: json.refresh_token || refreshToken };
  }

  /** The token the code is exchanged for. A provider that gives none is an error: the request would go with an empty `Bearer`. */
  private async _handleCallback(uri: Uri): Promise<TokenInformation> {
    const query = new URLSearchParams(uri.query);
    const code = query.get('code');
    const stateId = query.get('state');

    if (!code) {
      throw new Error('No code');

    }
    if (!stateId) {
      throw new Error('No state');

    }

    const codeVerifier = this._codeVerfifiers.get(stateId);
    if (!codeVerifier) {
      throw new Error('No code verifier');
    }

    // Check if it is a valid auth request started by the extension
    if (!this._pendingStates.some(n => n === stateId)) {
      throw new Error('State not found');
    }

    const postData = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: this.clientId,
      code,
      code_verifier: codeVerifier,
      redirect_uri: this.redirectUri,
    }).toString();
    let status: number;
    let json: { access_token?: string; refresh_token?: string } | undefined;
    try {
      const response = await fetch(`${this.tokenEndpoint}`, {
        method: 'POST',
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          'Content-Length': postData.length.toString()
        },
        body: postData
      });
      status = response.status;
      json = await response.json().catch(() => undefined);
    } catch (ex) {
      throw new Error(l10n.t('The exchange of the code at {0} failed: {1}', this.tokenEndpoint, ex instanceof Error ? ex.message : String(ex)));
    }
    if (!json?.access_token) {
      const detail = `${status} ${JSON.stringify(json ?? null)}`;
      remoteOutput.appendLine(`Error: Failed to retrieve access token: ${detail}`);
      throw new Error(l10n.t('The provider gave no access token: {0}', detail));
    }
    return { access_token: json.access_token, refresh_token: json.refresh_token ?? '' };
  }

  /**
   * Get all required scopes
   * @param scopes
   */
  private getScopes(scopes: string[] = []): string[] {
    const settings = SystemSettings.Instance as IRestClientSettings;

    // Without `scopes:` in the variable the list arrives as one empty text,
    // which is no scope: it used to put a space before those of the setting.
    const modifiedScopes = [...(settings.oidcScopes ?? []), ...scopes].filter(scope => scope !== '');
    return Array.from(new Set(modifiedScopes.sort()));
  }
}

export function toBase64UrlEncoding(buffer: Buffer) {
  return buffer.toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

export function sha256(buffer: string | Uint8Array): Buffer {
  return crypto.createHash('sha256').update(buffer).digest();
}
