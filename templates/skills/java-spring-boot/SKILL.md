---
name: java-spring-boot
description: Java and Spring Boot rules for {{PROJECT_NAME}} (layers, DTOs and validation, error handling, transactions, JPA, security, configuration, HTTP clients). Read before a task that writes or reviews controllers, services, repositories, entities or configuration.
user-invocable: false
---

# Java and Spring Boot

A stack skill: not loaded with any agent. Read it before a task that writes or
reviews Spring Boot code. It gives the rules that hold across versions; the
project's own conventions (packages, names, error envelope) are in its
standards documents and in the existing code, and they win over this file.
Do not upgrade Spring Boot, Java or a starter inside a feature change.

## Layers
- Controller: HTTP only (mapping, validation, status). Service: the use case
  and the transaction. Repository: persistence. No business rule in a
  controller, no HTTP type in a service, no repository called from a
  controller.
- Constructor injection with `final` fields; no field injection.
- Configuration is typed: `@ConfigurationProperties` validated at startup,
  not `@Value` spread through the code.

## Requests, responses and errors
- Request and response are DTOs (records); an `@Entity` never crosses the
  controller. Requests are validated with Bean Validation (`@Valid`), and the
  mapping between DTO and entity is explicit.
- One `@RestControllerAdvice` turns exceptions into the project's error
  envelope with the status the contract defines. No exception message, stack
  trace or SQL reaches the client.

## Transactions
- `@Transactional` on the public service method that is the use case, called
  from another bean: a call from inside the same class skips the proxy and
  runs with no transaction.
- `readOnly = true` on queries. A checked exception does not roll back unless
  `rollbackFor` says so.
- No HTTP call and no message send that must succeed inside the transaction:
  do it after the commit (`@TransactionalEventListener(phase = AFTER_COMMIT)`)
  or through an outbox.

## JPA
- `spring.jpa.open-in-view=false`: what the response needs is loaded inside
  the transaction (fetch join, `@EntityGraph` or a projection). A lazy
  association touched in a loop is an N+1.
- The schema belongs to the migrations: `ddl-auto` is `validate` or `none`,
  never `update` or `create` outside a throwaway test.
- `@Version` where two writers can meet. No `CascadeType.ALL` or
  `orphanRemoval` by reflex: each cascade is a decision.
- Lists use `Pageable` with a stable sort; no unbounded `findAll()`.
- `equals` and `hashCode` of an entity do not depend on a generated id that
  is null before the insert.

## Security
- The filter chain is explicit and denies by default; a public route is
  listed as public. Authorization on the resource (method security or a
  check in the service), not only on the path.
- Actuator endpoints are restricted. Tokens, passwords and personal data are
  never logged.
- Secrets come from the environment; nothing secret in a committed
  `application.yml`. A new setting gets a placeholder in `.env.example`.

## Calls to other services and background work
- Every HTTP client has connect and read timeouts. Retries only for
  idempotent calls, with backoff.
- `@Async` and schedulers run on bounded executors. A `@Scheduled` job is
  idempotent and, with more than one instance, takes a lock.

## Logging
- The project's logger with structured fields and the correlation id; no
  `System.out`, no `printStackTrace`.

## Review checklist
- Layers respected; DTOs at the boundary; errors through the advice.
- The transaction is on the use case and holds no remote call.
- No N+1, no unbounded query, no `ddl-auto` that writes the schema.
- New routes are denied by default and have their access-denied test.
- No new dependency or version bump the change did not ask for.
