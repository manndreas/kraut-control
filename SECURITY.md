# Security Policy

## Supported Versions

Security fixes are provided for the **latest release** only. Please update to
the newest version before reporting an issue.

## Reporting a Vulnerability

Please **do not** open a public issue for security problems. Instead, report
them privately via
[GitHub Security Advisories](https://github.com/manndreas/kraut-control/security/advisories/new).

Please include:

- A description of the vulnerability and its potential impact
- Steps to reproduce or a proof of concept
- Affected KrautControl and Home Assistant versions

You will receive an acknowledgement as soon as possible. Once a fix is
available, the advisory is published together with the release.

## Scope

KrautControl runs locally inside Home Assistant and controls physical devices
such as heaters, pumps, and lights. Reports about ways to bypass safety
interlocks (leak cutoffs, irrigation watchdogs, thermal light shutoff, or
flowering dark-period protection) are treated as security issues as well.
