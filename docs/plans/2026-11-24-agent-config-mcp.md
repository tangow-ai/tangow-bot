# Let external agents configure a Tangow space over MCP

> Superseded. See [Agent access](../agent-access.md) for the current permissions, tools and setup.

A person authorizes an external agent to read, create and update bots, groups, routines and skills in one space on a self-hosted instance without a hosted dependency.

1. [OAuth and External agents](2026-11-24-agent-config-mcp-1-oauth.md) covers approval, revocation and the grant contract.
2. [MCP transport and tools](2026-11-24-agent-config-mcp-2-tools.md) consumes that contract and ships the setup documentation (`docs/agent-access.md`).

Out of scope are PATs, read-only grants, delete/archive tools, chat and run APIs, REST, an enable switch, Activity attribution and SEP-2640 discovery.

Keep the feature PR to main in draft with both slices in its Sub-PRs checklist until revocation works end to end. Run `test-audit` on changed tests and `pnpm test:e2e:affected` before pushing. Leave the Electron suite to CI.
