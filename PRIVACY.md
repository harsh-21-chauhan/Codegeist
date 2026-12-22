# Privacy Policy — RuleShift

**Last updated:** December 22, 2026  
**Developer / Vendor:** Harsh Chauhan (`https://github.com/harsh-21-chauhan`)

## Overview

RuleShift is built entirely on **Atlassian Forge** (*Runs on Atlassian*) with zero external egress, zero third-party servers, and zero external LLM API calls.

## Data Storage & Processing

1. **Hosted Entirely Within Atlassian:** All application compute runs inside Atlassian's serverless Forge runtime, and all persisted configuration/change-request metadata is stored exclusively in Atlassian-hosted **Forge Key-Value Storage (`@forge/kvs`)** and the customer's own **Jira** and **Confluence** instance.
2. **No External Data Transmission:** RuleShift declares no external network egress URLs and never transmits customer, issue, policy, or user data outside the Atlassian Cloud platform.
3. **Synthetic Demo Backtest Portfolio:** Portfolio simulations in the demo release run against an in-memory deterministic synthetic loan portfolio (`5,000` seeded records) and contain no real borrower personally identifiable information (PII).
4. **No Personal Data Collection Outside Atlassian:** RuleShift does not copy, export, or store personal data in any developer-owned or external system.

## Contact

For questions or support, open an issue at `https://github.com/harsh-21-chauhan/Codegeist/issues`.
