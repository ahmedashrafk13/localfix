# 1. Record architecture decisions

Date: 2026-10-06

## Status

Accepted

## Context

LocalFix is built by a three-person team over a semester and will be reviewed by instructors and, later, by employers reading the repository. Decisions such as the payment model, the session design or the choice of database are visible in the code, but the reasons behind them and the alternatives that were rejected are not. Without a record, the same questions get re-argued and a later change can quietly break an assumption.

## Decision

We record every significant architectural decision as an Architecture Decision Record in `docs/adr/`, using Michael Nygard's format: title, status, context, decision, consequences. Records are numbered, short, and immutable once accepted. A decision that changes is captured in a new record that supersedes the old one, and the old record's status is updated to point to it.

A decision is significant when it is expensive to reverse, affects more than one part of the system, or a reviewer would reasonably ask "why was it done this way".

## Consequences

- New contributors can read the reasoning in one place instead of reconstructing it from commits.
- Writing the context and consequences down forces the trade-offs to be stated explicitly.
- The records must be kept current; a stale record is worse than none. Reviewers check for an ADR when a pull request changes architecture.
