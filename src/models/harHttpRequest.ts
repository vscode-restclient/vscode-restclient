import { queryParameters } from '../core/urls';

export interface HARNameValue {
    name: string;
    value: string;
}

export class HARHeader implements HARNameValue {
    public constructor(public name: string, public value: string) {
    }
}

export class HARCookie implements HARNameValue {
    public constructor(public name: string, public value: string) {
    }
}

export class HARParam implements HARNameValue {
    public constructor(public name: string, public value: string) {
    }
}

export class HARPostData {
    public params?: HARParam[];
    public constructor(public mimeType: string, public text: string) {
        if (mimeType === 'application/x-www-form-urlencoded' && text) {
            try {
                // Split first and decode each piece after: a `%26` inside a
                // value is an `&` of that value, not the end of it.
                this.params = text.split('&').map(pair => {
                    const [key, ...values] = pair.split('=');
                    return new HARParam(decodeFormText(key), decodeFormText(values.join('=')));
                });
            } catch {
                // Not UTF-8 (`%E9`): there is no text to give, so the body goes as it is written.
                this.mimeType = 'text/plain';
            }
        }
    }
}

function decodeFormText(text: string): string {
    return decodeURIComponent(text.replace(/\+/g, '%20'));
}

export class HARHttpRequest {
    public queryString: HARParam[];

    public constructor(public method: string, public url: string, public headers: HARHeader[], public cookies: HARCookie[], public postData?: HARPostData) {
        this.queryString = queryParameters(url).map(([name, value]) => new HARParam(name, value));
    }
}