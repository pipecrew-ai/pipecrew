# rehearsal-api — Todo API (FastAPI)

The rehearsal practice service: a tiny in-memory todo API.

## HARD RULE — before you edit a route

Read `openapi.yaml` first. This service is **api-first**: the spec is the contract and is
changed before the code. Every route in `app/main.py` must match the spec exactly (paths,
status codes, field names).

## Conventions

- One module: `app/main.py`. Pydantic models for request (`*In`) and response bodies.
- Ids are integers (workspace ADR-001).
- Errors: `HTTPException` with 400 (bad input) or 404 (unknown id).
- Tests: `tests/`, FastAPI `TestClient`, `main.reset()` in `setup_function`.
  Run: `python -m pytest -q`.
