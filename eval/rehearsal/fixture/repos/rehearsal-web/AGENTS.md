# rehearsal-web — Todo page (React + Vite)

The rehearsal practice frontend: one page listing todos from the Todo API.

## HARD RULE — before you call the API

Read `src/api/todo-api.yaml` (the spec copy) first, and use its field names exactly. All
API calls live in `src/api/todos.js`; components never call `fetch` directly.

## Conventions

- Plain React function components, JSX (no TypeScript), state with `useState` / `useEffect`.
- `App` takes an `api` prop (defaults to the real client) so tests pass a fake.
- Accessible controls: every icon button has an `aria-label`.
- Tests: Vitest + Testing Library, beside the component (`*.test.jsx`). Run: `npm test`.
