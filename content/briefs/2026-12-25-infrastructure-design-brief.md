# Infrastructure Design Brief — Show What Needs Attention

December 25, 2026 · December 19–25

You open an infrastructure dashboard because something is wrong. Can you find the failing resource, understand the missing data and decide what to do next?

Five UI updates from Vercel, Langfuse and GitHub offer useful patterns for this task.

## 01. Vercel — Health status in the Drains table

### What changed

On December 24, Vercel added delivery health to Drains settings for Pro and Enterprise teams. A drain sends monitoring data to another service.

The table now shows whether each drain is healthy, degraded or failing, based on the past 24 hours. A dedicated details page shows configuration, recent changes and delivery charts for up to seven days. Observability Plus is not required.

[Release notes and original table and chart screenshots — December 24](https://vercel.com/changelog/monitor-delivery-health-for-vercel-drains)

### What to reuse

Use a summary status in a resource table and put the evidence on its details page. For example, a backup service could show delivery health beside each backup destination and provide a history of failed attempts.

### What to consider

A 24-hour summary is not the same as the state of the latest delivery. Show the time range and last known result. Keep missing monitoring data distinct from a healthy state.

## 02. Langfuse — Filters for missing values

### What changed

Langfuse v4.104.0, released on December 23, added missing-value filters to dashboards and their widgets, aligned with trace search. A trace records the steps of an operation.

For fields that can be empty, users can select a missing-value or present-value condition. The filter does not require a value input when checking for absence.

[Version release notes — December 23](https://github.com/langfuse/langfuse/releases/tag/v4.104.0) · [Implementation and original screenshots](https://github.com/langfuse/langfuse/pull/22720)

### What to reuse

Treat missing data as a first-class filter. In a server inventory, let users find machines without an owner or services without a recent health report.

### What to consider

A missing value, an empty string and the text “null” can mean different things. Langfuse treats empty strings as missing for certain legacy trace fields, but submitting the literal text “null” in search still searches for that text unless the user selects the missing-value suggestion. Explain such distinctions in filter labels.

## 03. Vercel — Response-size charts and columns for MCP tools

### What changed

On December 23, Vercel added response-size metrics to the MCP tab in project Observability. MCP connects AI agents to external tools.

Previously, the tab showed calls, errors and latency. Now it also shows response-size charts, per-tool size columns and a table for MCP methods. The chart includes P50 and P95: the middle value and the value at or below which about 95% of responses fall.

This is a public beta for Hobby, Pro and Enterprise plans. Size collection requires mcp-handler 2.6.0 or later, or equivalent custom instrumentation.

[Release notes and original chart screenshot — December 23](https://vercel.com/changelog/mcp-observability-now-shows-response-sizes)

### What to reuse

Combine time-series charts with a breakdown by operation. In an agent monitoring interface, this helps users find a tool that returns unusually large amounts of data.

### What to consider

A large response in bytes does not directly tell users how many model tokens it consumes. Label the unit and show when data collection is unavailable. Vercel's handler records byte size without putting tool inputs or outputs into the trace span.

## 04. GitHub — Draft issues and merge status on boards

### What changed

On December 21, GitHub improved the public preview of issue statuses and repository boards.

A new Draft status marks an issue as not ready for work. Agents can also create draft issues for people to review. The Draft board column starts collapsed. A Merge status field shows whether a pull request has conflicts, is waiting for approval or is ready to merge. It is visible by default in new repository saved views.

[Release notes and original Draft and Merge status screenshots — December 21](https://blog.github.com/changelog/2026-12-21-issue-timeline-preview-on-by-default-and-draft-issue-status/)

### What to reuse

Separate preparation from execution. A deployment request could remain a draft until its configuration is ready for review. Show approval or validation status separately from the overall workflow stage.

### What to consider

A collapsed column saves space, but users may overlook work that needs review. A draft status describes readiness; do not assume it prevents execution unless the system enforces that rule.

## 05. GitHub Copilot — Comment or copy a command before approval

### What changed

On December 24, GitHub released an update to Copilot for JetBrains IDEs. When an agent requests permission to use a tool, users can now decline with a comment or copy the proposed command for review.

The update also adds in-chat forms for input requested by MCP servers, with options to answer in a browser, cancel or decline.

[Release notes and original approval and form screenshots — December 24](https://blog.github.com/changelog/2026-12-24-automations-cron-trigger-and-more-in-copilot-for-jetbrains/)

### What to reuse

Make approval a conversation, not just a yes-or-no decision. In a deployment assistant, let users reject a proposed change with a reason so the agent can revise its plan. Keep the exact operation available for inspection.

### What to consider

A readable command is useful for engineers, but not everyone can judge its effects. Show the target resources, expected changes and required permissions before approval. A rejection should not silently become permission to execute.

## Design review: one failing resource

Pick a resource table in your product. Imagine that one resource has failed and another has no monitoring data.

Can a user tell the difference, find the supporting evidence and decide what to do without leaving the workflow? If an agent suggests a fix, can the user inspect and reject it before anything changes?

Start with that scenario. Improve the status, filters and next action before adding another dashboard.
