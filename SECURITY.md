# Security policy

Deskway controls computers remotely, so a vulnerability in it can give someone else control of
yours. Please report security problems privately, not in a public issue, pull request or
discussion.

## Reporting abuse

If someone you don't trust has access, turn off remote access on the affected computer or
disconnect it from the network. If you used an account or server they supplied, sign out
and don't reconnect to it. If you control the account on a trusted server, change its
password from a trusted device and review linked devices. Contact your bank promptly if
money or payment details were involved, and report the incident to local police.

We don't run any Deskway servers and can't see or block connections. For a suspected
counterfeit or tampered build, privately send the download URL and version using the form
below. Remove any private tokens from the URL.

## Reporting a vulnerability

Use [GitHub's private reporting form](https://github.com/aerialSpire/deskway/security/advisories/new).
Use test data and redact passwords, approval codes, keys and personal information from
logs and screenshots. See the [privacy notes](PRIVACY.md).

Please include:

- the component (server, web client, Deskway Host on Windows, macOS or Linux, or the `deskway` CLI) and
  the version or commit;
- what an attacker needs (network position, an account, an approved device, local access);
- steps to reproduce, or a proof of concept;
- the impact as you understand it.

## What to expect

- We aim to acknowledge a report within 7 days and to agree on a disclosure date with you.
- We fix confirmed issues in the latest release and on the `main` branch. Older releases do not
  receive fixes, so self-hosters should upgrade.
- We credit reporters in the release notes, unless you prefer not to be named.

## Maintainer response

- On receipt, record the time and assign a reviewer privately. Check for active harm,
  affected versions and upstream components immediately. For a suspect build, compare its
  digest with the release records and check whether an official download is affected.
- Check applicable reporting deadlines on receipt, independently of the acknowledgment
  target above. Record notifications, decisions and follow-up dates. Notify affected
  upstream maintainers privately and restrict access to undisclosed details.
- Publish mitigations and fixed versions for self-hosters. Verify the fix and record
  the outcome before closing the report.

## Scope

These are in scope:

- anything that lets someone control, watch or read data from a computer without the owner's
  approval;
- bypasses of account sign-in, session authorization, AI client approval or the AI control switches;
- ways for the server or the relay to read or alter sessions beyond what
  [the security model](docs/security.md) already states;
- privilege escalation through Deskway Host.

These are out of scope:

- problems that require an already compromised server, browser or computer, except where the
  security model claims protection against them;
- volumetric denial of service;
- missing hardening headers without a demonstrated impact.
