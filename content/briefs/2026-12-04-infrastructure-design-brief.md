# Infrastructure Design Brief — Designing for Better Control

December 4, 2026 · November 28–December 4

This week we look at five ways to make complex tools easier to use. The examples come from Vercel, GitHub, Grafana, Cloudflare and AWS.

## 1. Vercel — A page that changes with the resource

![Two domain states: setup actions for a new domain and a requests chart for an active domain](https://raw.githubusercontent.com/gareevart/supabase-upload-app/be5ba37d506c5f25b2a15c45a09ddf69ac84b05c/content/briefs/ui/2026-12-04/vercel.webp)

*Conceptual illustration with sample data, recreated from the brief's chat example.*

**December 1 · Resource management**

A new domain opens on an Overview page with a setup card. The user can connect a project or set up DNS (the settings that connect a domain name to a website). When setup is complete, the page shows traffic, error rate, response time and connected projects. DNS records, certificates and nameservers have their own tabs.

**UI pattern:** A page that adapts to the resource lifecycle. The setup state helps users complete a task instead of showing empty charts.

**Design tradeoff:** Keep navigation stable when the content changes. Users should know where to find settings in every state.

**Reuse:** Design different overview content for a new service, an active service and a service with a problem. Keep the resource identity and important navigation consistent.

[Official release, December 1 — includes original setup and monitoring screenshots](https://vercel.com/changelog/new-domain-pages-for-setup-traffic-and-dns)

## 2. GitHub — Separate discussion from detailed history

![A discussion with two comments beside a separate full activity history](https://raw.githubusercontent.com/gareevart/supabase-upload-app/be5ba37d506c5f25b2a15c45a09ddf69ac84b05c/content/briefs/ui/2026-12-04/github.webp)

*Conceptual illustration with sample data, recreated from the brief's chat example.*

**December 3 · Opt-in public preview**

The old issue timeline could require a lot of scrolling and repeated loading. The new view puts more comments and important changes together, groups related events and lets users expand long comments. A separate Activity panel contains the full history with filters and sorting. Users can also choose their reading order.

**UI pattern:** A focused timeline with detailed activity available separately.

**Design tradeoff:** A shorter timeline makes discussions easier to read, but important events must remain visible. A failed deployment or a security change should not be hidden without a clear reason.

**Reuse:** In operation history, show useful milestones first. Provide a complete log for investigation.

[Official release and product visuals, December 3](https://blog.github.com/changelog/2026-12-03-focused-issue-timeline-in-public-preview/)

## 3. Grafana — Put actions next to the object

![A CPU usage panel in edit mode with Settings, Duplicate, and Remove beside it](https://raw.githubusercontent.com/gareevart/supabase-upload-app/be5ba37d506c5f25b2a15c45a09ddf69ac84b05c/content/briefs/ui/2026-12-04/grafana.webp)

*Conceptual illustration with sample data, recreated from the brief's chat example.*

**December 4 · Dashboard editing · Grafana 13.4; gradual cloud rollout**

Grafana redesigned its panel action controls. When a user moves the pointer over a dashboard panel or reaches it using the keyboard, common actions appear. In edit mode, users can access settings, duplicate or remove a panel. In view mode, they can open it in Explore. More actions remain in a menu. Rows and tabs also have contextual actions.

Before, selecting an element could open the settings sidebar automatically. Now users open settings with a specific control. The sidebar follows their selection once it is open.

Grafana also made Undo and Redo generally available this week, with up to 100 changes in the current editing session. This history is not permanent version history.

**UI pattern:** Contextual controls and reversible editing.

**Design tradeoff:** Hover-only controls can be hard to discover. Keyboard access and clear labels matter. Do not use Undo for a live operation unless the system can really reverse it.

**Reuse:** Keep actions close to the selected object in configuration editors. Use an explicit settings button and reversible changes for safe editing.

[Official panel action release and visuals, December 4](https://grafana.com/whats-new/2026-12-04-a-more-streamlined-way-to-access-panel-and-dashboard-actions/)

[Official Undo and Redo availability announcement, December 3](https://grafana.com/whats-new/2026-12-03-undo-and-redo-dashboard-changes-is-now-generally-available/)

## 4. Cloudflare — Select exactly what a person can access

![A nested permission picker with the Tables filter and one selected table](https://raw.githubusercontent.com/gareevart/supabase-upload-app/be5ba37d506c5f25b2a15c45a09ddf69ac84b05c/content/briefs/ui/2026-12-04/cloudflare.webp)

*Conceptual illustration with sample data, recreated from the brief's chat example.*

**December 3 · Permission management**

Previously, Basin Catalog permissions covered all catalogs in an account. Now users can select specific catalogs, namespaces, tables and views. The release shows an object picker in a permission form with a filter for tables.

**UI pattern:** Resource selection with scope and filters. A scope describes which objects a permission applies to.

**Design tradeoff:** More precise permissions also make the form more complex. Users must understand which objects they selected and whether they need another permission. In Basin Catalog, access to stored data requires separate storage permissions.

**Reuse:** Show a clear summary of selected resources and access levels before saving permissions. Explain inherited access when it exists.

[Official release with original resource picker screenshot, December 3](https://developers.cloudflare.com/changelog/post/2026-12-03-basin-catalog-object-rbac/)

[Official permission documentation](https://developers.cloudflare.com/basin-catalog/platform/role-based-access-control/)

## 5. AWS — Connect monitoring with action

![An AI spending summary beside a daily budget that has crossed its notification threshold](https://raw.githubusercontent.com/gareevart/supabase-upload-app/be5ba37d506c5f25b2a15c45a09ddf69ac84b05c/content/briefs/ui/2026-12-04/aws.webp)

*Conceptual illustration with sample data, recreated from the brief's chat example.*

**December 1 · AI cost management**

The new AI Costs dashboard shows spending summaries, a cost chart, a usage chart and a searchable table. Users can group costs and open budget controls. Different services have different usage units, so the usage chart shows a single service at a time. Budget alerts tell users when spending reaches a threshold. Certain Amazon Bedrock budgets can also block new requests.

**UI pattern:** An actionable dashboard with unit-aware visualization.

**Design tradeoff:** A warning is not a hard limit. Make that difference clear. Do not add different usage units together as if they mean the same thing.

**Reuse:** Connect resource monitoring to quota settings and alert rules. Explain the unit of each chart and what happens when a limit is reached.

[Official announcement, December 1](https://aws.amazon.com/about-aws/whats-new/2026/12/ai-cost-governance/)

[Official dashboard interface documentation](https://docs.aws.amazon.com/cost-management/latest/userguide/ai-cost-dashboard-getting-started.html) · [Budget setup documentation](https://docs.aws.amazon.com/cost-management/latest/userguide/create-ai-cost-budget.html)

## Design pattern of the week — Contextual actions

A useful interface changes with the task, not just the data. Vercel changes the overview based on the resource state. Grafana changes actions based on the selected object and editing mode. Both help users focus.

Try these ideas in your next design review:

- Show a clear next step when a resource is not ready.
- Keep important events visible and detailed history easy to find.
- Put common actions near the object and support keyboard access.
- Summarize access scope before saving permission changes.
- Connect charts to useful actions and explain the consequences.

The goal is not to hide complexity. It is to put the right information and controls in the right place.
