import { Assertion } from '../core/assertions';
import { Capture } from '../core/captures';
import { RequestMetadata } from './requestMetadata';

export interface SelectedRequest {
    text: string;

    metadatas: Map<RequestMetadata, string | undefined>;

    /** The `# @assert` lines of the block, to be checked against the response. */
    assertions: Assertion[];

    /** The `# @set` lines: what to take from the response for later requests. */
    captures: Capture[];

    /** Where those values go: the document and the environment it was resolved with. */
    captureScope: string;

    /**
     * What the text was resolved with: the answers to `# @prompt` and the
     * variables put in place, each once. A `<@ file` of the body resolves
     * with the same, so that `@id = {{$guid}}` is one id in both.
     */
    resolvedVariables?: Map<string, string>;
}