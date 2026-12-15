---
title: Authentication
parent: User guide
nav_order: 6
---
{% raw %}

# Authentication

We have supported some most common authentication schemes like _Basic Auth_, _Digest Auth_, _SSL Client Certificates_, _Azure Active Directory(Azure AD)_ and _AWS Signature v4_.

## Basic Auth

HTTP Basic Auth is a widely used protocol for simple username/password authentication. We support **three** formats of Authorization header to use Basic Auth.

1. Add the value of Authorization header in the raw value of `username:password`.
2. Add the value of Authorization header in the base64 encoding of `username:password`.
3. Add the value of Authorization header in the raw value of `username` and `password`, which is separated by space. REST Client extension will do the base64 encoding automatically.

The corresponding examples are as follows, they are equivalent:

```http
GET https://httpbin.org/basic-auth/user/passwd HTTP/1.1
Authorization: Basic user:passwd
```

and

```http
GET https://httpbin.org/basic-auth/user/passwd HTTP/1.1
Authorization: Basic dXNlcjpwYXNzd2Q=
```

and

```http
GET https://httpbin.org/basic-auth/user/passwd HTTP/1.1
Authorization: Basic user passwd
```

## Digest Auth

HTTP Digest Auth is also a username/password authentication protocol that aims to be slightly safer than Basic Auth. The format of Authorization header for Digest Auth is similar to Basic Auth. You just need to set the scheme to `Digest`, as well as the raw user name and password.

```http
GET https://httpbin.org/digest-auth/auth/user/passwd
Authorization: Digest user passwd
```

## SSL Client Certificates

We support `PFX`, `PKCS12`, and `PEM` certificates. Before using your certificates, set their paths (absolute, relative to the workspace, or relative to the current HTTP file) in `rest-client.certificates` for the expected host. For each host, you can specify `cert`, `key`, `pfx` and `passphrase`.

Host keys are case-insensitive, including exact keys:

| Host key | Matches |
| --- | --- |
| `example.com` | Only `example.com` with no port in the URL |
| `example.com:8443` | Only `example.com:8443` |
| `example.com:*` | `example.com` with any port or no port |
| `*.example.com` | Exactly one additional label, e.g. `a.example.com`, with no port |
| `**.example.com` | One or more additional labels, e.g. `a.example.com` or `a.b.example.com`, with no port |
| `**.example.com:*` | One or more additional labels, with any port or no port |

Neither `*.` nor `**.` matches `example.com` itself; add a separate key for it.
Host wildcards can also use a numeric port, e.g. `*.example.com:8443`.
An explicitly written default port still counts as a port: `https://example.com:443` does not match `example.com`.
Exact keys without `*` retain their existing opaque matching, apart from case-insensitivity (including IPv6 keys such as `[::1]:8443`).

When several entries match, host specificity takes precedence: exact host, then `*.`, then `**.`.
Among `**.` patterns, the longer suffix wins. Only at equal host specificity does the port decide: matching explicit port, then no port, then `:*`.
For example, `a.example.com:*` beats `*.example.com:8443` for `https://a.example.com:8443`, regardless of settings order.

Case-equivalent keys with identical `cert`, `key`, `pfx` and `passphrase` values are harmless duplicates.
If those fields differ (including different paths to files with identical contents), an affected request fails with an error naming the conflicting keys.
There is no fallback to a less-specific certificate or to sending without a certificate.
A more-specific, unambiguous match continues to work; conflicts in entries that do not match the request do not block it.
Error messages do not contain certificate values or passphrases.

Wildcards must be a whole leading label (`*.` or `**.`), a port (`:*`), or both.
Invalid wildcard keys such as `foo*.example.com` or `a.*.example.com` are flagged by the settings schema, ignored when sending, and logged as an error once per key per session to the REST output channel, without a popup.
Wildcard keys take the punycode form of internationalized names (`*.xn--mnchen-3ya.de`, not `*.münchen.de`), because the host is punycoded before matching.
Keys without `*` are not validated.

- `cert`: Path of public x509 certificate
- `key`: Path of private key
- `pfx`: Path of PKCS #12 or PFX certificate
- `passphrase`: Optional passphrase for the certificate if required
  You can add following piece of code in your setting file if your certificate is in `PEM` format:

```json
"rest-client.certificates": {
    "localhost:8081": {
        "cert": "/Users/demo/Certificates/client.crt",
        "key": "/Users/demo/Keys/client.key"
    },
    "example.com": {
        "cert": "/Users/demo/Certificates/client.crt",
        "key": "/Users/demo/Keys/client.key"
    }
}
```

Or if you have certificate in `PFX` or `PKCS12` format, setting code can be like this:

```json
"rest-client.certificates": {
    "localhost:8081": {
        "pfx": "/Users/demo/Certificates/clientcert.p12",
        "passphrase": "123456"
    }
}
```

### The certificate of the OIDC callback server

`rest-client.oidcCertificates` holds the certificate of the local server that receives the callback of `{{$oidcAccessToken}}`, with the same four fields. Its keys are matched against the `callbackDomain` given in the variable as the keys above are against a host: in any case, and with `*.` and `**.`, with the same precedence.

```json
"rest-client.oidcCertificates": {
    "*.example.com": {
        "cert": "/Users/demo/Certificates/local.crt",
        "key": "/Users/demo/Keys/local.key"
    }
}
```

One thing differs from `rest-client.certificates`: **a key has no port.** A `callbackDomain` has none, so the key is written without one, and a key with a numeric port matches nothing here.

As there, case-equivalent keys that are the best match for the domain and name different certificates are a conflict: the request fails with an error naming those keys, before the browser is opened. An invalid wildcard key is ignored, and logged once per key per session to the REST-OIDC output channel.

A domain for which no entry gives a certificate, or whose certificate cannot be read, stops the sign-in before the browser is opened: the callback goes to `https`, and a server without a certificate could never receive it. The error names the keys written with a port, when there are any.

## OpenID Connect

`{{$oidcAccessToken}}` signs in to an OpenID Connect or OAuth 2.0 provider in the browser, with the authorization code flow and PKCE, and gives the access token. The token is also copied to the clipboard.

```http
GET https://api.example.com/me
Authorization: Bearer {{$oidcAccessToken clientId:my-app authorizeEndpoint:https://login.example.com/authorize tokenEndpoint:https://login.example.com/token scopes:openid,profile,email audience:https://api.example.com}}
```

After the name come `new` and `name:value` pairs, separated by spaces, in any order. A value has no spaces, and it is taken as written: a `{{variable}}` inside it is not expanded.

| Written | What it is |
|---|---|
| `clientId:` | The client id registered with the provider. Required. |
| `authorizeEndpoint:` | Where the browser is sent to sign in. Required. It may carry a query of its own, which is kept. |
| `tokenEndpoint:` | Where the code is exchanged for the token. Required. |
| `scopes:` | The scopes to ask for, separated by commas and with no space: `scopes:openid,profile`. Those of `rest-client.oidcScopes` are added. |
| `audience:` | Sent to the provider as `resource`. |
| `callbackPort:` | The port of the local server that receives the callback, from 1 to 65535. `7777` when not given. |
| `callbackDomain:` | The host of the callback when it is not `localhost`. The callback is then `https`, with the certificate of [the section above](#the-certificate-of-the-oidc-callback-server). |
| `issuer:` | Accepted and not used: the two endpoints say where to go. |
| `new` | Signs in again, instead of using the token kept from an earlier sign-in. |

The redirect URI to register with the provider is `http://localhost:7777`; with `callbackPort:` it is `http://localhost:<callbackPort>`, and with `callbackDomain:` it is `https://<callbackDomain>:<callbackPort>`. The local server that receives it starts before the browser is opened, on that port: if the port is taken, the sign-in says so.

The sign-in waits five minutes for the browser to come back, and then ends with an error. A provider that answers the code with no access token is an error too: the request is not sent.

The token is kept in memory until VS Code is closed, for the exact parameters it was asked with, and refreshed when it expires. The variable is for the editor: the terminal runner does not resolve it.

With no `scopes:` and nothing in `rest-client.oidcScopes`, the sign-in carries an empty `scope`, and what the provider gives then is up to the provider.

A word that is not one of those, a name written twice, a `callbackPort` that is not a port, a value with a brace or a required parameter left out means no sign-in is started, and the variable stays unresolved. Send Request then does not send the request, and its message says which word was not understood or what is missing. A scope after a space is such a word: `scopes:openid profile` is not sent, because of `profile`.

## Azure Active Directory(Azure AD)

Azure AD is Microsoft’s multi-tenant, cloud-based directory and identity management service, you can refer to the [System Variables](variables.md#system-variables) section for more details.

## Microsoft Identity Platform(Azure AD V2)

Microsoft identity platform is an evolution of the Azure Active Directory (Azure AD) developer platform. It allows developers to build applications that sign in all Microsoft identities and get tokens to call Microsoft APIs such as Microsoft Graph or APIs that developers have built. Microsoft Identity platform supports OAuth2 scopes, incremental consent and advanced features like multi-factor authentication and conditional access.

## AWS Signature v4

AWS Signature version 4 authenticates requests to AWS services. To use it you need to set the Authorization header schema to `AWS` and provide your AWS credentials separated by spaces:

- `<accessId>`: AWS Access Key Id
- `<accessKey>`: AWS Secret Access Key
- `token:<sessionToken>`: AWS Session Token - required only for temporary credentials
- `region:<regionName>`: AWS Region - required only if region can't be deduced from URL
- `service:<serviceName>`: AWS Service - required only if service can't be deduced from URL

```http
GET https://httpbin.org/aws-auth HTTP/1.1
Authorization: AWS <accessId> <accessKey> [token:<sessionToken>] [region:<regionName>] [service:<serviceName>]
```

## AWS Cognito

Authenticate against an Amazon Cognito user pool and send the resulting access token as the `Authorization` header:

```http
Authorization: Cognito {{username}} {{password}} {{region}} {{userPoolId}} {{clientId}}
```

The flow used is `USER_PASSWORD_AUTH`, so the app client must have it enabled.

{% endraw %}
