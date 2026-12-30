---
name: nestjs
description: NestJS rules for {{PROJECT_NAME}} (modules, controllers and DTO validation, providers, guards, errors, configuration, persistence and transactions, async code). Read before a task that writes or reviews a module, controller, provider, guard, pipe or entity.
user-invocable: false
---

# NestJS

A stack skill: not loaded with any agent. Read it before a task that writes or
reviews NestJS code. The project's own conventions (folders, names, error
envelope) are in its standards documents and in the existing code, and they
win over this file. Do not upgrade NestJS, TypeScript or a library inside a
feature change.

## Modules and providers
- One module per feature, exporting only what other modules use. A circular
  import (`forwardRef`) is a design problem: move what both need to a third
  module.
- Constructor injection. A request-scoped provider makes everything that
  depends on it request-scoped: use one only when the change needs it.
- Clients (database, broker, HTTP) are created once, in a provider, and
  closed in `onModuleDestroy`; shutdown hooks stay enabled.

## Controllers and DTOs
- Controllers only translate HTTP: route, DTO, status. The rule is in a
  provider.
- Every input is a DTO validated by the global pipe, with unknown properties
  stripped or refused (`whitelist`, `forbidNonWhitelisted`), so a request can
  never set a field the DTO does not list. No `any`, no entity as a body.
- The response is a DTO or an explicit mapping; the ORM model never goes out
  as it is.
- When the project documents the API with decorators (`@nestjs/swagger`),
  they change with the DTO, in the same commit.

## Access and errors
- Authentication and authorization are guards, applied by default; a public
  route is marked as public. The check on the resource (this user, this
  record) is in the provider or a policy, not only in the route's guard.
- Errors leave through the project's exception filter, as the contract's
  envelope and status. A provider throws a domain error or an
  `HttpException`; it never returns an error as a successful body and never
  lets a database message reach the client.

## Configuration
- Through the configuration module, validated at startup. `process.env` is
  read in one place. A new variable gets a placeholder in `.env.example`.

## Persistence
- The schema changes only through migrations (`prisma migrate`, the ORM's
  migrations); never a schema push or `synchronize` against a database that
  holds data. A migration that ran is not edited.
- Select the fields the use case needs. A query inside a loop is an N+1: use
  the ORM's relation loading or one query with `in`.
- A use case that writes more than once runs in one transaction, short, with
  no HTTP call or message send inside it.
- Two writers on the same record: a version column or an atomic conditional
  update; a unique violation becomes the contract's conflict error.

## Async code and types
- Every promise is awaited or returned: a floating promise loses its error.
  No `async` callback in `forEach`; `Promise.all` only for independent work.
- `strict` stays on. No `any`, no cast (`as`) to silence the compiler, no
  `@ts-ignore`; the types of the contract are not the types of the ORM.

## Review checklist
- The rule is in a provider, the controller only translates.
- Each input is a validated DTO; each new route has a guard and its
  access-denied test.
- No N+1, no multi-write use case outside a transaction, no schema push.
- No floating promise, no `any`, no silenced type error.
- No new dependency or version bump the change did not ask for.
