# Support

## Before Opening an Issue

Many questions are already answered in the documentation:

- **Something behaves unexpectedly:** Check the troubleshooting table and
  Repairs in [Diagnostics & Troubleshooting](./docs/DIAGNOSTICS.md).
- **Setup or configuration:** See the [Setup Guide](./docs/SETUP.md) and
  [Controls & Entities](./docs/CONTROLS.md).
- **Plant or growing questions:** See the Kraut Field Guide in
  [English](./docs/guide/en/README.md) or [German](./docs/guide/de/README.md).

Only the **latest release** is supported — please update first and check
whether the problem persists.

## Reporting a Bug or Requesting a Feature

Search the [existing issues](https://github.com/manndreas/kraut-control/issues)
first, then use one of the templates:

- [Bug report](https://github.com/manndreas/kraut-control/issues/new?template=bug_report.yml)
- [Feature request](https://github.com/manndreas/kraut-control/issues/new?template=feature_request.yml)

A good bug report includes:

- Home Assistant and KrautControl versions (shown under **Settings → Devices &
  services → KrautControl**)
- Configured growbox sensors, actuators, and the active growth phase
- A diagnostics download (**Settings → Devices & services → KrautControl → ⋮ →
  Download diagnostics**). Location data is redacted automatically, but please
  review the file before attaching it.
- A debug log excerpt covering the problem (see below)

## Enabling Debug Logging

Open **Settings → Devices & services → KrautControl → ⋮ → Enable debug
logging**, reproduce the problem, then select **Disable debug logging** to
download the log. To keep debug logging enabled across restarts, add this to
`configuration.yaml`:

```yaml
logger:
  default: warning
  logs:
    custom_components.kraut_control: debug
```

## Security Issues

Please **do not** report security vulnerabilities in public issues. Follow the
[Security Policy](./SECURITY.md) instead.
