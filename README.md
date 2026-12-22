# RuleShift — Credit Policy What-If Lab for Jira, Confluence, Rovo & MCP

**Atlassian Codegeist 2026** · **Primary Category:** Apps for Specialized Industries (FinTech / Digital Lending)  
**Bonus Categories:** Best Agents (Rovo) · Best App with Atlassian MCP (`rovo:mcp`)

RuleShift is a native **Runs on Atlassian** Forge app for regulated banks, NBFCs, and digital lenders. Before a Credit Committee approves a lending-rule change in Jira (e.g., *"lower minimum CIBIL score from 700 to 650"* or *"relax maximum FOIR from 50% to 60%"*), RuleShift replays **5,000 historical loan applications** deterministically against the live **Confluence Credit Policy** (`Champion` vs. `Challenger`) and evaluates:

1. **Portfolio Impact:** Approval rate delta, swap-ins / swap-outs, swap-in default rate, portfolio loss rate (`Defaults × 65% LGD`), and net portfolio contribution (`₹ INR`, `$ USD`, `€ EUR`).
2. **Board Risk Appetite Gate:** Deterministic pass/fail against live thresholds parsed directly from Confluence (`RA-01` max loss rate, `RA-02` minimum fair-lending ratio). Hard-blocks unsafe approvals in code.
3. **Fair Lending Screen (Four-Fifths Rule):** Computes **Adverse Impact Ratio (AIR ≥ 0.80)** across Gender, Geography (`Urban` / `Semi-Urban` / `Rural`), and Age bands (`21-25`, `26-40`, `41-60`).
4. **Cross-Ticket Policy Collision Detection:** Evaluates each pending Jira change request *together* with every other open change request to catch **Compound Breaches** (changes that pass Risk Appetite individually in separate meetings, but breach the loss cap when approved together).
5. **Deterministic Safer-Alternative Optimizer:** Sweeps candidate thresholds between the current and requested values and recommends the boldest value that satisfies every Risk Appetite and Fair Lending constraint.
6. **Closed-Loop Audit Trail:** Approving a safe change updates the Confluence Credit Policy table to a new version with a Change Log entry, generates a signed **Credit Committee Memo** page in Confluence, flags Maker-Checker (four-eyes) self-approvals, and posts an audit comment on the Jira work item.
7. **Unified Guarded Engine Across 3 Surfaces ($0 LLM Cost):**
   - **Forge UI Kit (`@forge/react`):** `jira:issuePanel` (5 tabs + native charts) & `jira:globalPage` (**RuleShift Command Center** with 1-click Sample Lending Scenario generator).
   - **Rovo Agent (`rovo:agent` + 4 `GET` `action`s):** *RuleShift Policy Analyst* explains simulations, collisions, and safer alternatives using exact engine figures — *Rovo explains; RuleShift decides.*
   - **Atlassian Forge MCP Server (`rovo:mcp`):** Exposes the same 4 deterministic tools (including the one-shot `get-policy-context` connected-context bundle) to external AI clients such as Claude and Cursor.

---

## Repository Structure

- [`ruleshift/`](./ruleshift) — Complete Atlassian Forge application (`manifest.yml`, deterministic backtest engine, Jira/Confluence services, Rovo actions, MCP tools, UI Kit frontends).
- [`PRIVACY.md`](./PRIVACY.md) — Privacy & data handling policy.

## Quick Judge Testing Instructions

1. Install **RuleShift** onto an Atlassian Cloud site (Jira + Confluence) using the installation link provided on Devpost.
2. In Jira, navigate to **Apps → RuleShift Command Center**.
3. Select any Jira project and click **Load sample scenario** — this publishes the live Credit Policy page in Confluence and creates 4 realistic Change Request work items (`CIBIL 700 → 650` loss breach, `FOIR 50% → 60%` + `Cut-off 35 → 20` compound collision, and `Min Income ₹25k → ₹35k` fair-lending AIR breach).
4. Open any created work item, click the **Apps (`⚃`) icon → RuleShift — credit policy what-if**, and explore **Impact**, **Fairness**, **Collisions**, **Safer alternative**, and **Decision**.
5. Open **Ask Rovo → Browse agents → RuleShift Policy Analyst** and ask about any change request or hypothetical threshold.
