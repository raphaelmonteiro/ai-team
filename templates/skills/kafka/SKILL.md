---
name: kafka
description: Kafka rules for {{PROJECT_NAME}} (keys and ordering, producer and consumer settings, offsets, retries and dead letters, serialization, tests). Read before a task that produces to or consumes from a Kafka topic, or changes a topic, a consumer group or their configuration.
user-invocable: false
---

# Kafka

A stack skill: not loaded with any agent. Read it before a task that touches a
producer, a consumer, a topic or their configuration; the schema and the
duties of each side are in the skill `event-contract`
(`.claude/skills/event-contract/SKILL.md`). A rule in the project's standards
documents wins over this file.

## Topics and keys
- Order exists only inside a partition, and the key picks the partition:
  events that must stay in order share a key (the aggregate's id). No key means
  no order.
- Changing the number of partitions changes where each key goes: it is a
  decision for the proposal, never a side effect.
- Topics are created by the project's infrastructure (script, migration,
  IaC), with partitions and retention stated; do not rely on automatic topic
  creation.

## Producer
- A business event is not sent and forgotten: `acks=all` with idempotence
  enabled, and the result of the send is handled (callback or future); a
  failure is logged with topic and key and follows the path the contract
  defines.
- Nothing is published from inside a database transaction that may still roll
  back (see the outbox in `event-contract`).
- Kafka transactions give exactly-once only between Kafka topics; an effect in
  a database or another service still needs an idempotent consumer.

## Consumer
- One group id per logical consumer; changing it rereads or skips the topic,
  so it is a decision, not a rename.
- The offset is committed after the message is processed. With automatic
  commit, a record handed to another thread can be committed before its work
  ends and is lost in a crash: commit manually or finish the work inside the
  poll loop.
- Processing a batch must fit in `max.poll.interval.ms`; slow work is taken
  out of the poll loop (pause and resume, or a smaller `max.poll.records`),
  otherwise the group rebalances in a loop.
- A rebalance redelivers: every handler is idempotent.
- `auto.offset.reset` is chosen on purpose for a new group (`earliest` to
  read the history, `latest` to start now).
- Failure: a bounded retry with backoff that does not block the partition for
  long, then a dead-letter topic with the cause in the headers. An error that
  will never pass (deserialization, validation) goes straight there.
{{#if SKILL_JAVA_SPRING_BOOT}}

## Spring for Apache Kafka
- Errors go through the container's error handler (`DefaultErrorHandler` with
  a `DeadLetterPublishingRecoverer`, or `@RetryableTopic` for retry topics),
  with the exceptions that must not be retried declared as such; a `try/catch`
  that swallows the exception in the listener commits the offset of a message
  that was not processed.
- Wrap the deserializer in `ErrorHandlingDeserializer`, so a record that
  cannot be read reaches the error handler instead of stopping the container.
- JSON: the trusted packages of `JsonDeserializer` are the project's own,
  never `*`; the type comes from configuration, not from a header a producer
  controls.
- A listener that also writes to the database: the database transaction
  commits before the offset; the handler is idempotent for the gap between
  them.
- Consumer and producer settings live in configuration (`application.yml`,
  `@ConfigurationProperties`), per environment, not in code.
{{/if}}
{{#if SKILL_NESTJS}}

## Node clients (kafkajs, NestJS microservices)
- The message handler resolves only when the work is done: a promise left
  floating lets the offset move past a message that was not processed.
- An exception thrown from the handler makes the client deliver the same
  message again: bound it (count the attempts, then publish to the
  dead-letter topic and return).
- Work longer than the session timeout takes the consumer out of the group
  and the message comes back: send the heartbeat during long work, or take
  smaller batches.
- One producer, connected once and reused; producer and consumer disconnect
  on shutdown (`onModuleDestroy`), so the group rebalances at once.
- The result of a send is awaited, with acknowledgement from all in-sync
  replicas (do not lower the client's `acks`).
- In NestJS, `@EventPattern` is for events (no reply) and `@MessagePattern`
  for request and reply; where a failing event handler ends is decided and
  tested.
- A Kafka message is outside input: parsed and validated with the project's
  schema library before use.
{{/if}}

## Serialization
- The serializer and the deserializer are explicit and the same contract on
  both sides; with a schema registry, the schema is registered by the build or
  the deploy, not on the first message in production.
- Trace or correlation id travels in the headers.

## Tests
- unit: the handler and the mapping with no broker.
- integration: a real broker in a container (Testcontainers) or the embedded
  broker the project already uses; a topic and a group per test; wait on a
  condition with a timeout, never on a fixed sleep; `auto.offset.reset=earliest`
  in tests.
- The cases that matter: the same record twice (one effect), a record that
  fails (retried, then dead letter), a record that cannot be deserialized.

## Review checklist
- Key, partitions and group id did not change without a decision.
- Offsets are committed after the work; no swallowed exception in a listener.
- A failure path ends in a dead letter or an explicit decision.
- No record value with personal data or secrets in a log.
