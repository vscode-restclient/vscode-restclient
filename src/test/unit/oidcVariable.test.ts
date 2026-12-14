import * as assert from 'assert';
import { readOidcVariable } from '../../core/oidcVariable';

const ENDPOINTS = 'authorizeEndpoint:https://login.example.com/authorize tokenEndpoint:https://login.example.com/token';

// #118: the variable was read with one regular expression, in a fixed order.
// A list of scopes stopped at its first comma, and whatever came after a
// parameter that did not match was dropped without a word.
describe('what is written after $oidcAccessToken', () => {
    it('P-118 · a list of scopes separated by commas arrives whole, and the audience after it too', () => {
        const read = readOidcVariable(`$oidcAccessToken clientId:abc ${ENDPOINTS} scopes:openid,profile,email audience:api://x`);
        assert.strictEqual(read.values.scopes, 'openid,profile,email');
        assert.strictEqual(read.values.audience, 'api://x');
        assert.strictEqual(read.values.clientId, 'abc');
        assert.deepStrictEqual(read.notUnderstood, []);
        assert.deepStrictEqual(read.missing, []);
    });

    it('P-118 · the parameters are read in any order, and `new` wherever it is', () => {
        const read = readOidcVariable(`$oidcAccessToken audience:api://x scopes:openid ${ENDPOINTS} callbackPort:8123 callbackDomain:login.example.test new clientId:abc`);
        assert.strictEqual(read.forceNew, true);
        assert.deepStrictEqual(read.values, {
            audience: 'api://x',
            scopes: 'openid',
            authorizeEndpoint: 'https://login.example.com/authorize',
            tokenEndpoint: 'https://login.example.com/token',
            callbackPort: '8123',
            callbackDomain: 'login.example.test',
            clientId: 'abc',
        });
        assert.deepStrictEqual(read.notUnderstood, []);
    });

    it('P-118 · what the old expression read is read the same: its order, `new` first, `issuer:` kept', () => {
        const read = readOidcVariable('$oidcAccessToken new clientId:my-app_1 issuer:https://login.example.com callbackDomain:login.example.test callbackPort:7778 authorizeEndpoint:https://login.example.com/authorize tokenEndpoint:https://login.example.com/token scopes:api://x/.default audience:api://x');
        assert.strictEqual(read.forceNew, true);
        assert.deepStrictEqual(read.values, {
            clientId: 'my-app_1',
            issuer: 'https://login.example.com',
            callbackDomain: 'login.example.test',
            callbackPort: '7778',
            authorizeEndpoint: 'https://login.example.com/authorize',
            tokenEndpoint: 'https://login.example.com/token',
            scopes: 'api://x/.default',
            audience: 'api://x',
        });
        assert.deepStrictEqual(read.notUnderstood, []);
        assert.deepStrictEqual(read.missing, []);
    });

    it('P-118 · a value keeps what the old expression cut it at: a query in an endpoint, a colon, an equals sign', () => {
        const read = readOidcVariable('$oidcAccessToken clientId:abc authorizeEndpoint:https://login.example.com/authorize?tenant=a&x=1 tokenEndpoint:https://login.example.com:8443/token');
        assert.strictEqual(read.values.authorizeEndpoint, 'https://login.example.com/authorize?tenant=a&x=1');
        assert.strictEqual(read.values.tokenEndpoint, 'https://login.example.com:8443/token');
        assert.deepStrictEqual(read.notUnderstood, []);
    });

    it('P-118 · a scope after a space is not understood, and it is named', () => {
        const read = readOidcVariable(`$oidcAccessToken clientId:abc ${ENDPOINTS} scopes:openid profile audience:api://x`);
        assert.deepStrictEqual(read.notUnderstood, ['profile']);
        assert.strictEqual(read.values.scopes, 'openid');
        assert.strictEqual(read.values.audience, 'api://x');
    });

    it('P-118 · not understood: an unknown name, a name with no value, a name in another case, a second `new`, a name given twice, a port that is not a number', () => {
        const read = readOidcVariable(`$oidcAccessToken new new clientId:abc clientId:def ${ENDPOINTS} scope:openid scopes: ClientId:x callbackPort:80a :x loose`);
        assert.deepStrictEqual(read.notUnderstood, ['new', 'clientId:def', 'scope:openid', 'scopes:', 'ClientId:x', 'callbackPort:80a', ':x', 'loose']);
        assert.strictEqual(read.values.clientId, 'abc', 'the first one stays');
        assert.strictEqual(read.values.scopes, undefined);
        assert.strictEqual(read.values.callbackPort, undefined);
    });

    it('P-118 · a value with a brace is not understood: a {{variable}} inside the parameters is not expanded, and its halves are not values', () => {
        // What the reader gets of `{{$oidcAccessToken clientId:{{clientId}} …}}`: the text up to the first `}}`.
        assert.deepStrictEqual(readOidcVariable('$oidcAccessToken clientId:{{clientId').notUnderstood, ['clientId:{{clientId']);
        const read = readOidcVariable(`$oidcAccessToken clientId:abc ${ENDPOINTS} audience:{{aud`);
        assert.deepStrictEqual(read.notUnderstood, ['audience:{{aud']);
        assert.strictEqual(read.values.audience, undefined);
        assert.deepStrictEqual(readOidcVariable(`$oidcAccessToken clientId:abc ${ENDPOINTS} scopes:a}`).notUnderstood, ['scopes:a}']);
    });

    it('P-118 · callbackPort is a port a server can listen on: from 1 to 65535', () => {
        const port = (value: string) => readOidcVariable(`$oidcAccessToken clientId:abc ${ENDPOINTS} callbackPort:${value}`);
        assert.strictEqual(port('1').values.callbackPort, '1');
        assert.strictEqual(port('65535').values.callbackPort, '65535');
        for (const wrong of ['0', '65536', '99999', '123456', '-1', '80.0']) {
            assert.deepStrictEqual(port(wrong).notUnderstood, [`callbackPort:${wrong}`], wrong);
        }
    });

    it('P-118 · empty items of the list of scopes are dropped, and a list of nothing but commas is not a value', () => {
        assert.strictEqual(readOidcVariable(`$oidcAccessToken clientId:abc ${ENDPOINTS} scopes:openid,,profile,`).values.scopes, 'openid,profile');
        assert.deepStrictEqual(readOidcVariable(`$oidcAccessToken clientId:abc ${ENDPOINTS} scopes:,,`).notUnderstood, ['scopes:,,']);
    });

    it('P-118 · the three parameters without which there is no sign-in are reported when missing, in the order of the guide', () => {
        assert.deepStrictEqual(readOidcVariable('$oidcAccessToken').missing, ['clientId', 'authorizeEndpoint', 'tokenEndpoint']);
        assert.deepStrictEqual(readOidcVariable('$oidcAccessToken new tokenEndpoint:https://login.example.com/token').missing, ['clientId', 'authorizeEndpoint']);
        assert.deepStrictEqual(readOidcVariable(`  $oidcAccessToken   clientId:abc\t${ENDPOINTS}  `).missing, []);
    });
});
