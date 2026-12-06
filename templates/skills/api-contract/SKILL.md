---
name: api-contract
description: HTTP API contract rules for {{PROJECT_NAME}} (what the contract records, what breaks a consumer, what every endpoint defines, contract tests). Read before a task that adds or alters an endpoint, its payloads, errors or authorization, to write, consume, review or validate it.
user-invocable: false
---

# API contract

A stack skill: not loaded with any agent. Read it before a task that adds or
alters an HTTP endpoint, its payloads, its errors or its authorization. A rule
in the project's standards documents wins over this file.

## The contract is a file, written first
- The contract of a change is `{{OPENSPEC_DIR}}/changes/<id>/design.md`: route,
  method, who may call, request (path, query, headers, body), each response by
  status, each error by status and code. The project's API specification
  (OpenAPI or the equivalent it already keeps) changes in the same commit as
  the code.
- Per field: type, required or optional, null allowed or not, format
  (date-time in ISO 8601 with offset; money in the representation the project
  already uses, never a binary float), the values of an enum.

## What breaks a consumer
- Compatible: a new endpoint; a new optional request field; a new response
  field.
- Breaking: removing or renaming a field; changing a type, a format or the
  meaning of a field; making a request field required; changing a status or an
  error code; narrowing the accepted values; a new enum value in a response
  the consumer switches on; changing pagination or the default order.
- A breaking change needs a decision recorded in the proposal: a new version
  of the endpoint, or both shapes for a stated period. "Only our frontend uses
  it" is not that decision: the consumer's task is in the same change.

## What every endpoint defines
- Access: 401 without credentials, 403 without permission, 404 when the
  existence of the resource is itself hidden. The authorization is on the
  resource (this user, this record), not only on the route.
- Bad input: 400 or 422 with the errors per field, in the project's error
  envelope; never a 500.
- A repeated write: what a second identical POST does (idempotency key or
  natural key); PUT and DELETE repeat without a second effect.
- Two writers: a version or ETag checked on update, answered with 409 or 412.
- Lists: bounded page size, stable order, filters named in the contract.
- Errors: one envelope, a stable machine-readable code, no stack trace, SQL or
  internal identifier.

## Contract tests
- Provider: per endpoint, the status, the shape of the serialized response and
  each documented error, checked against the contract (schema validation
  against the API specification when there is one; otherwise assertions on the
  JSON that goes out, not on the object before serialization).
- Consumer: its client against a stub built from the same contract, never from
  what the provider happens to answer today.
- A contract test changed in the same commit as the contract is read against
  the proposal: the test follows a decision, it does not create one.

## Review checklist
- `design.md`, the API specification and the code agree on route, status,
  fields and nullability.
- No breaking change without its recorded decision.
- The response is an output DTO or schema, never the persistence entity.
- Each new route has its access-denied test and its invalid-input test.
