# Security Policy

## Supported versions

The latest release of the `asciichem` npm package receives security
fixes. Older releases are not maintained — upgrade to the latest
version.

| Version | Supported |
|---|---|
| 1.x (latest) | yes |
| older than latest | no |

## Reporting a vulnerability

Please report security vulnerabilities privately through GitHub's
private vulnerability reporting:

<https://github.com/asciichem/asciichem-ts/security/advisories/new>

Do not open a public issue, pull request, or discussion for a suspected
vulnerability.

Please include:

- a description of the vulnerability and its impact
- steps to reproduce, or a proof of concept
- the affected version(s) and environment (Node.js version, OS)
- any suggested remediation

We will acknowledge the report in the GitHub advisory thread, investigate
it, and coordinate a fix and disclosure with you. Please allow time for a
fix to be released before public disclosure.

## Scope

In scope:

- the `asciichem` npm package: the parser, semantic model, formatters,
  CLI, and bundled PARG grammar artifact
- the GitHub Actions workflows and release tooling in this repository

Out of scope:

- vulnerabilities in optional extras such as `chemomer` or
  `@plurimath/plurimath` — report those to their own projects
- vulnerabilities in the transitive dependencies of `asciichem` —
  report those to the upstream package maintainers (our scheduled
  dependency scan surfaces them here as well)
- resource-exhaustion reports that rely on unbounded input beyond
  normal parsing use
