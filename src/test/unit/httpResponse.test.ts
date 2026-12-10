import * as assert from 'assert';
import { ResponseHeaders } from '../../models/base';
import { MimeUtility } from '../../utils/mimeUtility';
import { getContentType } from '../../utils/misc';

// What the response panel asks to decide whether to offer HTML Preview and
// Raw: `response.contentType` is `getContentType(response.headers)`.
const isHtml = (headers: ResponseHeaders) => MimeUtility.isHtml(getContentType(headers));

// The headers of a response keep the spelling the server sent, and servers do
// not agree on one: github.com sends `Content-Type`, httpbin.org and
// wikipedia.org `content-type`. HTML Preview and Raw were offered only for
// the first spelling (#108).
describe('the content type of a response', () => {
    it('P-113 · a response is HTML whatever the spelling of its content-type header', () => {
        for (const name of ['Content-Type', 'content-type', 'CONTENT-TYPE', 'Content-type']) {
            const headers = { [name]: 'text/html; charset=utf-8', 'x-other': 'text/plain' };
            assert.strictEqual(getContentType(headers), 'text/html; charset=utf-8', name);
            assert.strictEqual(isHtml(headers), true, name);
        }
        assert.strictEqual(isHtml({ 'content-type': 'text/html' }), true);
        assert.strictEqual(isHtml({ 'content-type': 'text/html;charset=utf-8' }), true);
        // The type itself is compared without its case, too.
        assert.strictEqual(isHtml({ 'content-type': 'Text/HTML' }), true);
    });

    it('P-113 · and is not when it is something else, or says nothing', () => {
        assert.strictEqual(isHtml({ 'content-type': 'application/json' }), false);
        assert.strictEqual(isHtml({ 'content-type': 'application/xhtml+xml' }), false);
        assert.strictEqual(isHtml({ 'x-content-type': 'text/html' }), false);
        assert.strictEqual(isHtml({ 'content-type': '' }), false);
        assert.strictEqual(isHtml({}), false);
    });
});
