---
name: testing-typescript
description: Test rules for the TypeScript and JavaScript code of {{PROJECT_NAME}} (which test belongs to which level, mocks and stubs built from the contract, component and browser tests, what never to do to get a green gate). Read before writing, fixing or reviewing a test.
user-invocable: false
---

# Testing TypeScript

A stack skill: not loaded with any agent. Read it before writing, fixing or
reviewing a test. The levels themselves are in `.claude/project-context.md`
("Test levels"). A rule in the project's standards documents wins over this
file.

## Which test is which level
- **unit**: functions, services with their dependencies replaced, components
  rendered with the project's testing library. No network, no database.
- **integration**: the code against the real dependency in a container (the
  database of production, the broker): repositories, migrations,
  transactions, producers and consumers.
- **contract**: on the backend, the response that goes out (status, body,
  error envelope) against the contract; on the frontend, the API client and
  the screens that use it against a stub built from `design.md`, never from
  what the backend answers today.
- **e2e**: the base flow through the boundary: HTTP against the running
  application, or one browser script per screen.

Commands of this project:
{{#if HAS_BACKEND}}
- backend: unit `{{BACKEND_CMD_TEST}}`{{#if BACKEND_CMD_INTEGRATION}}; integration `{{BACKEND_CMD_INTEGRATION}}`{{/if}}{{#if BACKEND_CMD_E2E}}; e2e `{{BACKEND_CMD_E2E}}`{{/if}}
{{/if}}
{{#if HAS_FRONTEND}}
{{#unless SAME_DIR}}
- frontend: unit `{{FRONTEND_CMD_TEST}}`{{#if FRONTEND_CMD_INTEGRATION}}; integration `{{FRONTEND_CMD_INTEGRATION}}`{{/if}}{{#if FRONTEND_CMD_E2E}}; browser scripts `{{FRONTEND_CMD_E2E}}`{{/if}}
{{/unless}}
{{/if}}
A level with no command here and that the change needs: say so, and record
the level as `skipped` with that reason; creating the command is a task.
The unit commands already carry this machine's worker limit: do not change it.

## Writing the test
- It asserts what a caller or a user can see: the returned value, the stored
  state, the request sent, the text on screen. Not which private function
  ran.
- Components are found the way a user finds them (role, label, text), and
  interactions go through the user-event API. A snapshot of a whole tree is
  not an assertion.
- Async: await the result (`findBy…`, `waitFor`, the framework's own
  waiting). No fixed sleep; time is controlled with fake timers.
- A unit test makes no real request: an unexpected request fails the test
  (the stub library's strict mode), it is not silently answered.
- Mocks are reset between tests; a test does not depend on another's order
  or data. Reuse the project's factories and fixtures.
- Test code is typed like the rest: no `any` to make a mock fit.

## Containers
- The same engine and major version as production; never an in-memory
  database standing in for the real one.
- No Docker on the machine: the level is `skipped` with that reason. It is
  never swapped for a mock and recorded as `passed`.
- Containers and the local stack only: no test reaches a shared, staging or
  production resource.

## Browser scripts
- Locators by role, label or the project's test id; assertions that wait by
  themselves; no fixed timeout.
- Each script creates the data it needs and runs against the local stack.
- One base flow per screen; edge cases are unit tests.

## Never, to get a green gate
- `.skip`, `.only`, a deleted test or a weakened assertion for a scenario of
  the spec; a flag that lets a run with no tests pass.
- A longer timeout to hide a race; a retry to hide a flaky test.
- A mock of the unit under test; `@ts-ignore` or `eslint-disable` in a test
  to get past a real error.

## Review checklist
- Each rule and edge case of the change has a unit test; each query,
  migration, producer or consumer touched has an integration test; the API
  client is tested against the contract.
- The tests would fail without the change (read them against the parent
  commit).
- No test removed, skipped or weakened; no `.only` left.
