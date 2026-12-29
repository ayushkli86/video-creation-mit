# Security

## Report a vulnerability

Keep exploit details, credentials and private footage out of public issues and pull requests.

If the repository's **Security** tab offers **Report a vulnerability**, use [that private form](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability). Project maintainers review private reports. This project publishes no other security contact. If the form is unavailable, request a private contact from a maintainer without disclosing any details. Wait for a private channel before sharing anything.

Include the affected revision, the platform, the steps with synthetic data and the effect you observed. No response time is promised. There is no supported release line yet, so check the latest revision of the default branch.

Do not include real credentials, production hosts, workspace backups or identifiable footage. If a credential was exposed, revoke it with the issuing provider. Coordinate disclosure privately with the maintainers so affected installations can receive mitigation guidance.

## What the project assumes

- `npm run dev` listens on `127.0.0.1` without a login. Anyone who can run programs on that computer can reach it.
- The stdio MCP server reads and writes with the permissions of the account that starts it. Connect only agents you trust.
- A self-hosted installation serves one customer and uses HTTP Basic roles. Put TLS in front of any access beyond the same computer. See [Private self-hosting](docs/self-hosting.md).
- Video, audio and project archives are processed by FFmpeg and other local libraries. Open files you trust and keep those tools updated.

Reports that cross these boundaries are especially useful, for example a web page that reaches the local server, a role that exceeds its permissions, an archive that writes outside its project or a provider key that leaves the server.
