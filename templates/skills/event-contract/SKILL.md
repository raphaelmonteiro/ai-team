---
name: event-contract
description: Event and message contract rules for {{PROJECT_NAME}} (schema, key, compatibility, producer and consumer duties, tests). Read before a task that publishes or consumes a message, or changes the schema of one.
user-invocable: false
---

# Event contract

A stack skill: not loaded with any agent. Read it before a task that publishes
or consumes a message or event (topic, queue, stream) or changes the schema of
one. A rule in the project's standards documents wins over this file.

## The contract
Per event, in `{{OPENSPEC_DIR}}/changes/<id>/design.md` (and in the schema
registry or AsyncAPI document the project keeps, when there is one):
- topic or queue, who produces, who consumes;
- the key: what it is and the order it guarantees;
- the payload: fields with type, required or optional, unit and time zone;
- the envelope: event id, event type, schema version, occurred-at, correlation
  or trace id;
- delivery: at least once unless the change proves otherwise.

## Schema evolution
- Compatible: a new optional field with a default. Consumers ignore fields
  they do not know (configure the deserializer for it).
- Breaking: removing or renaming a field, changing a type or a meaning, making
  a field required, changing the key, reusing a field name. It becomes a new
  version or a new topic, with both published while consumers migrate, and
  the decision goes to the proposal.
- With a schema registry: the subject keeps its compatibility mode; never
  relax it to get a schema registered.

## Producer
- An event states a fact that happened, in the past tense, with what a
  consumer needs to act without calling back, and nothing internal (no
  persistence entity, no secret, no personal data the consumer has no use for).
- The event goes out only for a committed state: an outbox (the event is
  written in the same transaction and a relay publishes it) or a recorded
  decision to accept the loss of a dual write. Never publish inside the
  database transaction and assume both succeed.
- The event id is created once, with the fact; a retry sends the same id.

## Consumer
- Idempotent: the same event delivered twice has one effect (the event id is
  remembered, or the write is a natural upsert). There is a test for it.
- Out of order and replayed: decide by the version or time in the payload, not
  by arrival.
- A message that cannot be processed: a bounded number of retries, then a
  dead-letter destination with the cause. Never an endless retry that blocks
  the partition or the queue, never a silent skip.
- An unknown type or version: skipped with a log and a metric, or sent to the
  dead letter; decided in the contract, not by accident.

## Tests
- unit: mapping and handler logic, no broker.
- contract: the producer's serialized output against the schema; the consumer
  reading a recorded sample of every version it supports.
- integration: against a real broker in a container: publish and consume, the
  same message twice (one effect), a failing message (dead letter).

## Review checklist
- The schema in `design.md`, the registry and the code agree.
- No breaking change without its decision; the key did not change silently.
- The producer does not publish before the commit; the consumer is idempotent
  and its failure path ends somewhere visible.
- No payload with personal data or secrets written to a log.
