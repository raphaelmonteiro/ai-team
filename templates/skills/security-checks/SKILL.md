---
name: security-checks
description: Security checks for {{PROJECT_NAME}} (input, injection, authentication and authorization, secrets, data exposure, sessions and tokens, dependencies). Read before a task that touches authentication, authorization, input from outside, secrets, personal data, file upload, a call to a URL a user supplies or a new dependency, and when reviewing one.
user-invocable: false
---

# Security checks

A stack skill: not loaded with any agent. Read it before a task that touches
authentication, authorization, input from outside, secrets, personal data,
uploads, outbound calls or dependencies, and when reviewing one. It is a
checklist for the change at hand, not an audit of the project. A rule in the
project's standards documents wins over this file.

## Input
- Validate at the boundary, against what is allowed (type, size, format,
  set of values), before any use.
- Never build SQL, a shell command, a file path, a template or a query for
  another service by joining strings with input: bound parameters, argument
  arrays, a fixed base directory.
- Never deserialize or evaluate data from outside into arbitrary types or
  code.
- A URL supplied by a user and fetched by the server: an allow-list of
  hosts; internal and metadata addresses are refused.
- Uploads: type and size checked on the server, stored outside what is
  served, under a name the server creates.

## Access
- Every route requires authentication unless the spec lists it as public.
- Authorization is on the object: the record belongs to this user or tenant.
  There is a test with another user's identifier.
- The role, the tenant and the user id come from the session or the token,
  never from the request body or a header the client controls.
- Only the fields the use case allows are bound from a request (no mass
  assignment of role, owner, price, status).

## Secrets and data
- No secret in code, in a commit, in a test fixture, in a log or in an error
  message. `.env` is never committed, and its values are never printed in a
  reply, a report or a command's output; a new setting gets a placeholder in
  `.env.example`.
- Responses, logs and events carry only what the receiver needs: no password
  hash, token, internal identifier or personal data that is not required.
- Passwords are hashed with the framework's adaptive algorithm; random values
  with a security purpose come from the platform's secure generator; no
  home-made cryptography.

## Sessions, tokens and the browser
- A token is verified in full (signature, algorithm, expiry, audience) and
  never travels in a URL. Session cookies are `HttpOnly`, `Secure` and
  `SameSite`.
- Cookie-based sessions keep the CSRF protection; CORS lists its origins and
  never combines `*` with credentials.
- Output rendered as HTML is escaped by the framework; raw HTML from input is
  never injected.

## Errors and limits
- The client gets the contract's error, not a stack trace or a database
  message.
- Login and other expensive or guessable endpoints use the project's rate
  limit; when the project has none, record it as a gap in `design.md`
  instead of inventing one inside a feature.

## Dependencies
- A new dependency is justified in `design.md`, comes from the official
  registry and is pinned by the lockfile. Nothing is downloaded and run from
  a URL.
- Run the project's audit command when it has one; a new advisory in a
  dependency the change adds is a finding.

## For the agents themselves
- Work only against local and test resources. Test data is synthetic: never
  a copy of real users, never a real credential.

## Review checklist
- Each new input is validated; nothing is built from strings with input.
- Each new route is authenticated and authorized on the object, with the
  access-denied test.
- No secret, token or personal data in code, logs, fixtures or responses.
- New dependencies are justified and pinned.
A confirmed gap here is a blocking finding.
