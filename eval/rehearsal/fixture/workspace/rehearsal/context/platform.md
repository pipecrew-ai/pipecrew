# Rehearsal — platform

A practice project used by PipeCrew's evaluation rehearsal. One user keeps a list of todos.

## Repos

| Repo | Role | What it does |
|---|---|---|
| `rehearsal-api` | api-service (FastAPI, api-first) | The Todo API: list, create, delete todos. In-memory store. Contract: `openapi.yaml`. |
| `rehearsal-web` | frontend (React + Vite) | One page that lists todos and deletes them. Calls the API through `src/api/todos.js`, using the spec copy `src/api/todo-api.yaml`. |

## Domain

- **Todo** — `id` (integer), `title` (non-empty string), `done` (boolean).
- No auth, one language (English).

## Cross-repo contract

The web page talks only to the Todo API, over the paths in `openapi.yaml`. The spec is changed
first (api-first), then the service, then the web page's spec copy and client.

## Decisions

- [ADR-001](adrs/ADR-001-ids-are-integers.md) — todo ids are integers, assigned by the API.

## Established Patterns

- Errors: 400 for bad input, 404 for an unknown id.
- Every field name is the same in the spec, the API and the web client.
