# Deyrion privacy notes

## Using Deyrion

The person or organization running your server controls account and device records.
The server can read device names, status, preview images and AI audit records.
Deyrion maintainers don't operate a shared server for these records. Ask your server
operator about access, retention and removal.

With remote MCP, the server runs the AI client and stores its **private key**.
Someone who obtains the key and the corresponding approval records could act as that
client within its granted permissions. Use remote MCP only on a server you trust.
If you operate the server, restrict access to its data directory and backups.
If you want to keep the key on your own computer, use the
[local AI client](docs/ai-clients.md) on that computer.

An approved AI client can send tool results such as screenshots and file contents to
its provider, subject to the permissions you grant and the client's settings. Check
these before enabling AI on a device. The [security model](docs/security.md) describes
what the server can see and how optional push notifications and webhooks work.

Self-hosting still involves external requests. For example, server upgrades contact
GitHub, Android platform tools can be downloaded from Google, and Linux hosts can
download OpenH264 from Cisco. Download providers can see the requesting IP address.

## Participating on GitHub

Issues and pull requests are public. The maintainer keeps a record of your GitHub
account, signature comment, date, pull request and agreement version to document
contribution rights under the [CLA](CLA.md). Keep personal contact details out of
public comments.

Use the [private reporting process](SECURITY.md) for security concerns. GitHub hosts
the report. Maintainers use the details to investigate, coordinate fixes and meet
reporting obligations. Ask in the private report if you want to omit your name from
release notes or need to correct sensitive information.
