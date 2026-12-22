# RuleShift — credit policy what-if lab for Jira

**Codegeist 2026 · Apps for Specialized Industries (FinTech / Lending) · Bonus: Rovo Agents, Atlassian MCP**

Before a credit committee approves a lending-rule change (e.g. "lower the CIBIL cut-off to 650"), RuleShift replays 5,000 historical loan applications under the current and proposed policy and shows:

- **Impact** — approval rate, swap-ins/outs, loss rate, net contribution (₹ / $ / €)
- **Risk appetite** — pass/fail against limits read from the Confluence credit-policy page
- **Fairness** — adverse impact ratio (four-fifths rule) by gender, region, age band
- **Collisions** — changes that are safe alone but breach appetite together
- **Safer alternative** — the boldest threshold that stays inside every limit
- **Decision trail** — approval writes a new Confluence policy version + committee memo + Jira comment

One deterministic engine (plain JS, no LLM, $0) powers three surfaces: the **Jira issue panel / Command Center** (UI Kit), a **Rovo agent with 4 actions**, and a **Forge MCP server** (`rovo:mcp`).

## Architecture
```
src/engine/portfolio.js     seeded 5,000-application loan history (deterministic)
src/engine/engine.js        rules engine, backtest, AIR, collisions, safer-alternative sweep
src/engine/policy-model.js  default policy, Confluence storage-format writer/parser, demo changes
src/lib/atlassian.js        Jira + Confluence REST helpers (permission-checked)
src/lib/service.js          shared service layer used by UI, Rovo actions and MCP tools
src/resolvers/index.js      UI Kit resolvers
src/actions.js              Rovo actions / MCP tools
src/frontend/index.jsx      Jira issue panel
src/frontend/home.jsx       RuleShift Command Center (Jira global page)
```

## Try it
1. Install via the share link on a site with Jira + Confluence.
2. Jira → Apps → **RuleShift Command Center** → choose a project → **Load sample scenario**.
3. Open the created work items and use the **RuleShift** panel.
4. Rovo Chat → **RuleShift Policy Analyst**.
5. MCP: admin enables tools in Admin → Apps → Connected apps → RuleShift; endpoint `https://mcp.atlassian.com/forge/c7bd0adb-b62d-425a-ad4b-52235e487584`.

## Develop
```bash
npm install
forge lint
forge deploy -e development
forge install --site <site>.atlassian.net --product jira
forge install --site <site>.atlassian.net --product confluence
```
