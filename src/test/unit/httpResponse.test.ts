import * as assert from 'assert';
import { ResponseHeaders } from '../../models/base';
import { HttpRequest } from '../../models/httpRequest';
import { HttpResponse } from '../../models/httpResponse';
import { MimeUtility } from '../../utils/mimeUtility';

const responseWith = (headers: ResponseHeaders) => new HttpResponse(
    200, 'OK', '1.1', headers, '<p>hi</p>', 9, 0, Buffer.from('<p>hi</p>'), {} as HttpResponse['timingPhases'],
    new HttpRequest('GET', 'http://localhost/', {}, undefined));

// The headers of a response keep the spelling the server sent, and servers do
// not agree on one: github.com sends `Content-Type`, httpbin.org and
// wikipedia.org `content-type`. HTML Preview and Raw were offered only for
// the first spelling (#108).
describe('the content type of a response', () => {
    it('P-113 · a response is HTML whatever the spelling of its content-type header', () => {
        for (const name of ['Content-Type', 'content-type', 'CONTENT-TYPE', 'Content-type']) {
            const response = responseWith({ [name]: 'text/html; charset=utf-8', 'x-other': 'text/plain' });
            assert.strictEqual(response.contentType, 'text/html; charset=utf-8', name);
            assert.strictEqual(MimeUtility.isHtml(response.contentType), true, name);
        }
    });

    it('P-113 · and is not when it is something else, or says nothing', () => {
        assert.strictEqual(MimeUtility.isHtml(responseWith({ 'content-type': 'application/json' }).contentType), false);
        assert.strictEqual(MimeUtility.isHtml(responseWith({ 'content-type': 'application/xhtml+xml' }).contentType), false);
        assert.strictEqual(MimeUtility.isHtml(responseWith({ 'x-content-type': 'text/html' }).contentType), false);
        assert.strictEqual(MimeUtility.isHtml(responseWith({}).contentType), false);
    });
});
