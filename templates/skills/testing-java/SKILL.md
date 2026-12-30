---
name: testing-java
description: Test rules for the JVM code of {{PROJECT_NAME}} (which test belongs to which level, JUnit and Spring test slices, Testcontainers, naming that keeps unit and integration apart, what never to do to get a green gate). Read before writing, fixing or reviewing a test.
user-invocable: false
---

# Testing on the JVM

A stack skill: not loaded with any agent. Read it before writing, fixing or
reviewing a test. The levels themselves are in `.claude/project-context.md`
("Test levels"). A rule in the project's standards documents wins over this
file.

## Which test is which level
- **unit**: JUnit with the project's assertion and mocking libraries, no
  Spring context, no network, no database. Rules, mapping, validation,
  state machines. A `@WebMvcTest` with the service mocked is a unit test of
  the HTTP layer.
- **integration**: the code against the real dependency in a container:
  `@DataJpaTest` or `@SpringBootTest` with Testcontainers (the database of
  production, the broker). Repositories, migrations, transactions, producers
  and consumers.
- **contract**: the serialized response or event against the contract
  (`MockMvc` or the project's HTTP test client asserting status, fields and
  error envelope; the event's bytes against its schema).
- **e2e**: the application running, called through HTTP on a random port, a
  real user's flow only.

Commands of this project: unit `{{BACKEND_CMD_TEST}}`{{#if BACKEND_CMD_INTEGRATION}}; integration
`{{BACKEND_CMD_INTEGRATION}}`{{else}}; no integration command is configured
(`BACKEND_CMD_INTEGRATION` in `.claude/ai-team.conf`): say so when the change
needs the level{{/if}}.

## Unit first
- The rule lives in a class or a method that takes values and returns a value
  or a decision. The test calls it with no mock, the cases in one
  `@ParameterizedTest`: normal, limit, invalid. A new case is a new row.
- To test one rule you have to mock three repositories or start the context:
  the rule is in the wrong place. Extract it from the code your change writes
  or alters, and test the class.
- What stays for the service: the order of the steps and what is saved, a test
  per path and not per case of the rule. What stays for the controller: status,
  body, authorization.
- One rule, one level. Before writing a test, look for the one that already
  covers the rule.
- Not written: `contextLoads`, a derived query such as `findById`, a getter, a
  builder, that Bean Validation or the mapper library works, that a mock
  returns what it was told to.

## Keeping the levels apart
- Follow the split the build already has. Maven: Surefire runs `*Test` in
  `test`, Failsafe runs `*IT` in `verify`. Gradle: a separate source set or
  test suite (`integrationTest`). A test that needs a container never goes
  into the unit run.
- No split in the build and the change needs integration tests: creating it
  is a task of the change (section 0), not something to work around.

## Containers
- The same engine and major version as production. Never an in-memory
  database in place of the real one (`@AutoConfigureTestDatabase(replace =
  NONE)` with a container; no H2 standing in for PostgreSQL).
- One container per suite, shared (static, or the project's base class),
  wired with `@ServiceConnection` or `@DynamicPropertySource`.
- No Docker on the machine: the level is `skipped` with that reason in the
  `tests` line. It is never swapped for a mock and recorded as `passed`.
- Containers only: no test reaches a shared, staging or production resource.

## Writing the test
- It asserts behavior a caller can see (result, state, message published),
  not which internal method was called. One reason to fail per test.
- No dependence on order, on the wall clock (inject a `Clock`), on
  randomness or on the network. No `Thread.sleep`: wait on a condition with
  a timeout.
- Reuse the project's builders and fixtures before writing new ones.
- HTTP tests assert status, body fields and the error envelope, and include
  the unauthenticated and the forbidden case of each new route.
- Keep the Spring context cacheable: the same configuration across tests; a
  different set of mocked beans or `@DirtiesContext` starts a new context
  each time.

## Never, to get a green gate
- `@Disabled`, a deleted test or a weakened assertion for a scenario of the
  spec.
- A catch that hides the failure, an assertion on a mock of the class under
  test, a test that only verifies calls.
- A lowered coverage threshold or a rule turned off in the build.

## Review checklist
- Each rule and edge case of the change has a unit test; each query with logic
  of its own, migration, producer or consumer touched has an integration test.
- No rule tested at two levels, or through the context when a class could be
  called; no test of the framework.
- The tests would fail without the change (read them against the parent
  commit).
- No test was removed or weakened; nothing was moved between levels to hide
  a slow or failing test.
