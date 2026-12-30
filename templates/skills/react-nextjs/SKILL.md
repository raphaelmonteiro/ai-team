---
name: react-nextjs
description: React{{#if STACK_HAS_NEXTJS}} and Next.js{{/if}} rules for {{PROJECT_NAME}} (components and state, data from the API and its states, forms, accessibility, types{{#if STACK_HAS_NEXTJS}}, Server and Client Components, Server Actions, caching, environment variables{{/if}}). Read before a task that writes or reviews a component, a page, a hook or a call to the API.
user-invocable: false
---

# React{{#if STACK_HAS_NEXTJS}} and Next.js{{/if}}

A stack skill: not loaded with any agent. Read it before a task that writes or
reviews a component, a page, a hook or a call to the API. The project's own
conventions (folders, design system, data library) are in its standards
documents and in the existing code, and they win over this file. Do not
upgrade React, the framework or a library inside a feature change.

## Components and state
- Rendering is pure: no side effect, no `Date.now()`, no random value, no
  browser API while rendering.
- State is the minimum; what can be computed from props or other state is
  computed, not stored. No effect that copies a prop into state.
- An effect synchronizes with something outside React (a subscription, a
  timer, the DOM) and cleans up. Fetching in a bare effect is replaced by the
  project's data library.
- Keys are stable identifiers, never the index of a list that changes.
- Memoization answers a measured problem, not a habit.

## Data from the API
- The contract is `design.md`: the client calls what it says, with the types
  it says. No field, route or status guessed from the backend's code.
- Server data lives in the project's data library (its cache, its
  invalidation), not copied into a global store.
- Every request has its four states on screen: loading, empty, error and
  data. Errors follow the contract: 401 to sign in, 403 as no permission,
  404 as not found, 409 and 422 next to what the user did. A failure is
  never shown as a success.
- After a write, what the write changed is invalidated or updated, so the
  screen does not show the old value.

## Forms
- Validation in the form repeats the contract's rules, with the project's
  schema library; the server's field errors are shown on their fields.
- A submit cannot be sent twice (disabled while pending).

## Accessibility
- Native elements first (`button`, `a`, `label`, `input`); every control has
  an accessible name; everything works with the keyboard; focus goes
  somewhere sensible after a dialog opens or closes.

## Types and safety
- `strict` stays on. No `any`, no cast (`as`) to force a shape, no
  `@ts-ignore`.
- No `dangerouslySetInnerHTML` with content that came from a user or the
  API. No secret in code that reaches the browser. Authorization is the
  server's: hiding a button protects nothing.
{{#if STACK_HAS_NEXTJS}}

## Next.js
First, which router the file is in: `app/` (App Router) or `pages/` (Pages
Router). The rules below are for the App Router; in `pages/`, data comes from
`getServerSideProps`, `getStaticProps` and API routes, and Server Components
and Server Actions do not exist. Do not mix the two patterns in one route,
and do not migrate a route inside another change.

- A component in `app/` is a Server Component unless its file starts with
  `"use client"`. Put `"use client"` on the smallest component that needs
  state, an effect, an event handler or a browser API: everything it imports
  goes to the browser with it.
- Across that boundary only serializable props pass. A Client Component
  never imports a module that reads the database, a secret or `server-only`
  code.
- Data is read on the server (a Server Component, a route handler), close to
  where it is used.
- A Server Action is a public endpoint: each one authenticates, authorizes on
  the resource and validates its input, as a route handler does. So does a
  route handler: the skill `api-contract` applies to it.
- Middleware is not the authorization: the check is where the data is read
  or written.
- Caching is stated, never assumed: say for each read whether it is cached
  and what revalidates it, and revalidate after a write (`revalidatePath`,
  `revalidateTag`). The defaults changed between major versions: check the
  documentation of the installed version, not memory.
- Only variables with the `NEXT_PUBLIC_` prefix reach the browser; a secret
  never gets that prefix.
- Each route segment has its states: `loading`, `error`, `not-found`.
- Server and client render the same thing on the first pass: nothing that
  depends on the clock, on randomness or on `window` in that render.
- The production build is part of the gate: some type and route errors only
  show there.
{{/if}}

## Review checklist
- The screen calls what `design.md` says, and shows loading, empty, error
  and data.
- No derived state stored, no effect used to fetch or to copy props.
- Controls are reachable by keyboard and named.
- No `any`, no silenced type error, no secret or unescaped HTML in the
  client.{{#if STACK_HAS_NEXTJS}}
- `"use client"` only where needed; every Server Action and route handler
  authenticates, authorizes and validates; caching and revalidation stated.{{/if}}
