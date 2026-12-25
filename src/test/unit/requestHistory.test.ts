import * as assert from 'assert';
import { EOL } from 'os';
import type { IRestClientSettings } from '../../models/configurationSettings';
import { HistoricalHttpRequest, HttpRequest } from '../../models/httpRequest';
import { HttpRequestParser } from '../../utils/httpRequestParser';

// The parser reads only the default headers of the settings.
const settings = { defaultHeaders: {} } as unknown as IRestClientSettings;
const parse = (text: string): Promise<HttpRequest> => new HttpRequestParser(text, settings).parseHttpRequest();

// The history file is JSON: what is read back from it is a plain object.
const throughHistory = (request: HttpRequest) => JSON.parse(JSON.stringify(HistoricalHttpRequest.convertFromHttpRequest(request, 1)));

const graphQlRequest = [
    'POST https://example.com/graphql',
    'Content-Type: application/json',
    'X-Request-Type: GraphQL',
    '',
    'query Item($id: ID) { item(id: $id) { name } }',
    '',
    '{ "id": 7 }',
].join(EOL);

describe('request history', () => {
    // #155. The parser takes X-Request-Type out and the variables out of the
    // body; the history keeps the request as written, so replaying it sends
    // the same thing as the first time.
    it('replaying a GraphQL request from the history keeps its header and variables', async () => {
        const sent = await parse(graphQlRequest);
        const replayed = HistoricalHttpRequest.toHttpText(throughHistory(sent));

        assert.ok(replayed.includes('X-Request-Type: GraphQL'), replayed);
        assert.ok(replayed.includes('{ "id": 7 }'), replayed);

        const again = await parse(replayed);
        assert.strictEqual(again.method, 'POST');
        assert.strictEqual(again.url, 'https://example.com/graphql');
        assert.strictEqual(again.body, sent.body);
        assert.deepStrictEqual(JSON.parse(again.body as string), {
            query: 'query Item($id: ID) { item(id: $id) { name } }',
            operationName: 'Item',
            variables: { id: 7 },
        });
    });

    it('an entry from before the request was kept is replayed from its method, url, headers and body', async () => {
        const old = {
            method: 'POST',
            url: 'https://example.com/a',
            headers: { 'Content-Type': 'application/json' },
            body: '{ "a": 1 }',
            startTime: 1,
        };
        const again = await parse(HistoricalHttpRequest.toHttpText(old));
        assert.strictEqual(again.method, 'POST');
        assert.strictEqual(again.url, 'https://example.com/a');
        assert.strictEqual(again.body, '{ "a": 1 }');
        assert.strictEqual(again.headers['Content-Type'], 'application/json');
    });
});
