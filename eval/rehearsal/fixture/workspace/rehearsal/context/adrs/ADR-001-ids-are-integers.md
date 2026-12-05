# ADR-001: Todo ids are integers, assigned by the API

**Status**: Accepted

## Decision

Todo ids are positive integers assigned by `rehearsal-api` in creation order. Clients never
choose ids. Path parameters that carry an id are typed `integer` in the spec.

## Consequences

- An unknown id is a 404, never a 400.
- The web client treats ids as numbers.
