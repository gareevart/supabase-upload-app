# Infrastructure Design Brief — From Signals to Action

December 18, 2026 · December 12–18

This week, five interface updates show how to move from information to action without losing context. We look at monitoring dashboards, problem lists, contextual actions, agent traces and interactive tools inside chat.

## 1. Cloudflare — One dashboard, many ways to investigate

**December 16 · Workers Metrics · Available to all Workers**

A Worker is a small application that runs on Cloudflare. Its rebuilt Metrics tab includes new runtime charts, requests by type and a location health table. Users can filter the built-in request charts together by data center, request result or HTTP status.

Users can also add charts from other datasets, resize and move panels, and save the layout as a reusable account-level view. A saved view works across Workers and can become the default.

**UI pattern:** Linked filters and reusable dashboard views. Users can focus on a problem in one location without setting the same filter on every chart.

**Design tradeoff:** More freedom can make dashboards harder to compare. Show active filters clearly, keep standard views available and explain which charts use a filter. A highlighted location needs a readable reason, not just a different color.

**Reuse:** Add shared filters for data center, deployment version and request status to service monitoring pages. Let teams save investigation layouts without changing the resource itself.

[Official release with dashboard screenshots, December 16](https://developers.cloudflare.com/changelog/post/2026-12-16-new-workers-metrics-page/)

## 2. Grafana — Start with the problem, not the resource list

**December 14 · Database Observability · Public preview**

Grafana adds a Recommendations tab for teams that manage many databases. A database stores application data. The new list shows affected databases or queries, the detected problem, its severity and the value that triggered the finding.

Selecting an item opens a details drawer with charts, timing and related findings. For some slow queries, a What changed card compares measurements from before and during the slowdown. Users can filter the list and save their filters.

**UI pattern:** Prioritized findings with evidence on demand. Instead of checking each database separately, users can start with a problem and then open the relevant context.

**Design tradeoff:** A recommendation is not a confirmed cause. Distinguish missing evidence from healthy results and explain why each item is important. The feature also needs enough historical data to make comparisons.

**Reuse:** Add a cross-resource problem list to deployment, virtual machine or quota dashboards. Keep the affected object, evidence and next steps close together.

[Official release, December 14](https://grafana.com/whats-new/2026-12-14-see-which-databases-need-attention-with-recommendations-in-database-observability/) · [Official investigation workflow](https://grafana.com/docs/grafana-cloud/observe-and-act/monitor-infrastructure/database-observability/investigate/investigate-recommendations/)

## 3. GitHub — Put recovery actions next to the failure

**December 17 · Pull request Overview · Public preview**

A pull request is a proposal to change code. In the new Overview page, users can now expand the list of checks, open the menu on an eligible failed check and choose Re-run job. They no longer need to open that check's details page just to retry it.

Users with the right permission can also dismiss a review from its comment card and enter a reason. The reason remains visible on the review.

**UI pattern:** Contextual recovery actions. Put an action beside the item that needs attention, rather than making the user navigate to another page.

**Design tradeoff:** Retrying a job and dismissing a review have different consequences. Show which action is available, why it is available and what changed after it runs. Keep the full details accessible for investigation.

**Reuse:** Put retry actions beside failed rollout steps, tasks or backups. For actions that override a decision, record the reason in the activity history.

[Official release with original UI screenshots, December 17](https://blog.github.com/changelog/2026-12-17-pull-request-overview-page-improvements-public-preview/)

## 4. Cloudflare — A timeline for AI agent activity

**December 17 · Agents dashboard**

Cloudflare introduces fuller agent tracing. A trace is a record of the steps a system takes. Users can inspect a session in two ways: an activity view that replays events, and a waterfall timeline that shows the order, length and nesting of operations.

The new tracing can keep a multi-step agent run together across retries and restarts. Model requests and tool calls can be inspected within the run.

**UI pattern:** Two views of the same event history. The activity view helps users understand what happened; the waterfall helps them see which step took time and how operations relate.

**Design tradeoff:** A detailed trace can be noisy and may contain private prompts or tool results. Provide clear access controls and ways to reduce recorded content. Cloudflare records content by default but supports a metadata-only setup.

**Reuse:** Give infrastructure agents a readable activity log and a technical timing view. Connect them to the same operation ID so users can move from the story to the evidence.

[Official release with session and timeline screenshots, December 17](https://developers.cloudflare.com/changelog/post/2026-12-17-agent-tracing/) · [Official tracing documentation](https://developers.cloudflare.com/agents/runtime/observability/tracing/)

## 5. GitHub — Interactive tools inside an AI conversation

**December 16 · Copilot app · Public preview**

MCP is a way for AI tools to connect to other services. GitHub Copilot now supports interactive views from connected MCP servers. A tool can return a chart, a form or a diagram that users interact with inside the chat. Supported views can also open in a side panel while the conversation continues.

GitHub gives examples of a Datadog latency chart and an Excalidraw architecture diagram. Tools without interactive views continue to work as before.

**UI pattern:** Embedded task-specific interfaces and a persistent side panel. A conversation can guide the task while a structured interface handles the details.

**Design tradeoff:** A tool view may be more useful than text, but it needs predictable navigation, error handling and a clear difference between reading data and changing resources. Do not put important controls only inside a temporary chat result.

**Reuse:** Let infrastructure agents return interactive deployment diffs, log filters or configuration forms. Keep the chat for explanation and use structured UI for precise decisions.

[Official release, December 16](https://blog.github.com/changelog/2026-12-16-mcp-apps-in-ghcp-app-public-preview/) 

## Design pattern of the week — Keep context close to the action

A monitoring chart, a failed check and an AI conversation can all lead to the same design question: how can users investigate a problem and act without losing their place?

Use shared filters to keep related data in sync. Prioritize problems and show evidence in a details panel. Put safe recovery actions beside the affected item. Offer a technical timeline when an agent's activity needs investigation. Use interactive views when a form or chart works better than text.

In your next design review, check whether users can move from a signal to its evidence and then to a safe action, without opening several unrelated pages.

Keep information and actions connected. Make the result of every action visible.
