# Infrastructure Design Brief — Follow the Evidence Across Views

January 1, 2027 · December 26, 2026 – January 1, 2027

You are investigating an expensive AI request. You need to find the model that answered, the step that cost the most, and the filters that will help your colleague see the same problem. This week, four interface changes show how to keep that context visible.

## 01. Vercel — Routing decisions in AI Gateway logs

### What changed

December 26 · Public beta.

AI Gateway can select a model for each request with Auto Routing. Its dashboard now has an Auto Routing page with the current model lineup. In request logs, a Routing Decision panel shows the order of model attempts, their results and the main reason for the choice. The log also names the model and provider that answered.

Users can inspect an automatic decision instead of seeing only the final response.

[Official release — December 26](https://vercel.com/changelog/auto-routing-now-available-on-ai-gateway) · [Interface and routing documentation](https://vercel.com/docs/ai-gateway/models-and-providers/auto-routing)

### What to reuse

Show the actual result of an automatic choice beside the selected policy. In a deployment platform, a log could show which data center received a workload, which locations were considered and why one was selected.

### What to consider

The model list can change, and users cannot edit it directly. Team allowlists can limit eligible models and providers. The model-selection request, when it runs, has its own cost. Do not present automatic selection as a fixed model or a guarantee of the cheapest result.

## 02. Langfuse — Chart intervals, dashboard defaults and shareable filters

### What changed

December 29 · Released in v4.107.0.

Previously, time-series charts used an automatic interval based on the viewed time range. Two people could see different groupings of the same data.

The chart editor now offers Auto, Hour, Day, Week and Month intervals. Auto remains the default. Dashboard owners and editors can save a default time range. The editor separates saved chart settings from the preview range.

Dashboard detail pages also store active filters in the URL. A copied link can open the same filtered view without saving those filters for everyone.

[Official version release — December 29](https://github.com/langfuse/langfuse/releases/tag/v4.107.0) · [Chart editor implementation and recorded examples](https://github.com/langfuse/langfuse/pull/22284) · [Filter sharing implementation](https://github.com/langfuse/langfuse/pull/22997)

### What to reuse

Separate three decisions: the period a dashboard opens on, the interval used to group chart values, and a viewer's temporary filters. A team investigating deployment failures can share a filtered view without changing the team's dashboard.

### What to consider

If a chosen interval would produce more than 366 groups, Langfuse switches to a larger interval and displays a hint, such as “Shown by day”. A URL takes priority over the saved time range. Filter sets longer than 4,000 characters remain in the current tab but are omitted from the shared link.

Show the actual chart interval and warn users when a link cannot carry the full view. Do not put secrets into shareable filter values.

## 03. Langfuse — Token counts and costs beside conversation turns

### What changed

December 31 · Released in v4.108.0.

The session messages timeline now shows token counts and dollar costs on the right side of each turn divider. Hovering over a metric opens its breakdown. This applies to session views, including embedded sessions; single-trace views already show the metrics in their header.

A turn is one part of a conversation. Users can scan the session to find expensive turns without opening each trace separately.

[Official version release — December 31](https://github.com/langfuse/langfuse/releases/tag/v4.108.0) · [Implementation and product preview references](https://github.com/langfuse/langfuse/pull/23068)

### What to reuse

Place a small metric beside the operation it describes. In a release history, show duration or resource usage beside each step. Align numbers so users can compare them quickly, and keep the detailed breakdown available on demand.

### What to consider

High token usage does not explain why an operation is expensive or whether its output is useful. Cost and usage also depend on the recorded data. Provide a clear missing-data state and make the breakdown accessible without relying only on pointer hover.

## 04. AWS — Operational data moves out of the Explorer dashboard

### What changed

December 31 · Console retirement, not a new feature.

AWS documents that the Systems Manager Explorer dashboard is removed from the console from this date. The underlying operational data is not deleted. Users find it in the consoles of the services that collect it.

For example, the Patch Manager Dashboard tab shows patch compliance counts and a report for the past seven days. Explorer previously displayed a timeline. Existing data syncs and the relevant APIs continue to work.

[Official migration guide — effective December 31](https://docs.aws.amazon.com/us_en/systems-manager/latest/userguide/changes-to-explorer.html)

### What to reuse

When removing a shared dashboard, provide a map from old views to new locations. For example, a monitoring product could link from a retired overview to each service's health page and preserve the resource context where possible.

### What to consider

The Patch Manager Dashboard covers the current account and Region, and only active instances. The new view does not replace every cross-account or cross-region workflow of Explorer. Users may need a separate report.

When moving a view, compare its scope, not just its name. Explain which filters or reports no longer work in the same way.

## Design review of the week

Open an incident dashboard. Pick one costly or failed operation. Ask a colleague to find the actual operation, its measured cost or duration, and the same filtered view from a shared link.

Can they do all three without changing the team's saved settings? If not, improve the operation details, metric placement or link behavior first.
