# Infrastructure Design Brief — See the Impact Before You Act

December 11, 2026 · December 5–11

This week, five interface updates show how to make large systems easier to understand. We look at health maps, reusable settings, release checks, clear status menus and a workspace for AI results.

## 1. Grafana — See the health of many clusters

**December 10 · Generally available in Grafana Cloud**

A Kubernetes cluster is a group of machines that run applications. Grafana's Multi-Cluster Overview is now generally available. Each cluster appears as a hexagon with a health color. Users can filter by health, group clusters by region or other labels, and open a side panel to investigate one cluster. The overview shows current health rather than a historical time range.

**UI pattern:** A compact health map with details on demand. It helps users find a problem in hundreds of resources without opening each one.

**Design tradeoff:** Color alone is not enough. Add a clear legend, names and non-color cues. Missing data must not look like a healthy resource. Grafana has a separate Unknown state.

**Reuse:** Try this pattern for servers, data centers or service instances. Keep a list view for exact values and keyboard navigation. Make the reason behind each status easy to find.

[Official release, December 10](https://grafana.com/whats-new/2026-12-10-monitor-your-kubernetes-fleet-with-multi-cluster-overview/) · [Official interaction guide](https://grafana.com/docs/grafana-cloud/observe-and-act/monitor-infrastructure/kubernetes-monitoring/triage-your-infrastructure/multi-cluster-overview/)

## 2. Cloudflare — Edit shared rules in one place

**December 9 · Gateway policy configuration**

Traffic profiles are named groups of rules that can be used in multiple policies. A policy is a rule that controls what network activity is allowed or blocked. In the new profile editor, users create conditions, check which policy types support them and see which policies use the profile. They can select a profile inside a policy or detach it to keep a separate copy of its conditions.

**UI pattern:** Reusable configuration with visible dependencies. Instead of copying the same settings into many forms, users can manage them as one resource.

**Design tradeoff:** Editing a shared profile changes every policy linked to it. A small form change can have a large impact. Show the affected resources before saving, and explain the difference between detaching and removing a profile.

**Reuse:** Use named presets for deployment settings, alert rules or resource configurations. Make the difference between a linked preset and a local copy clear.

[Official release, December 9 (Gateway changelog)](https://developers.cloudflare.com/changelog/product/gateway/) · [Official profile editor workflow](https://developers.cloudflare.com/cloudflare-one/traffic-controls/traffic-profiles/)

## 3. Vercel — Check a release before it goes live

**December 9 · Deployment settings**

Vercel CI tasks can now be required in the Deployment Checks settings. CI runs automated checks such as tests. Users can choose all tasks for the deployment or select tasks by name and package. They can also choose to fail a filtered check if no tasks match. A new version stays out of production until the required checks pass, while the existing version keeps serving users. Force Promote is an emergency option.

**UI pattern:** A release gate with an explicit exception.

**Design tradeoff:** A release may be ready but not yet live. Do not show both states as simply successful. The interface should explain which check is blocking the release. An emergency override should make its consequences clear.

**Reuse:** Separate build status, check status and production status in deployment tools. Show why an action is blocked and what the user can do next.

[Official release, December 9](https://vercel.com/changelog/add-vercel-ci-as-a-deployment-check)

## 4. GitHub — Make the result of a status change visible

**December 10 · Public preview improvements**

GitHub updated its issue status menu. Statuses that close an issue now appear in a separate group. Users can also hide board columns and restore them later. Pinned saved views appear together in one list, with a lock to mark private views. Projects can opt in to syncing their status with the issue status; this is off by default.

**UI pattern:** Group actions by consequence, not only by label. A status is not always just a label: choosing it can change whether a task is open or closed.

**Design tradeoff:** Hidden columns can make a board easier to scan, but users need to know that some work is not visible. Separate presentation settings from changes to the actual resources.

**Reuse:** Group status options by their effects in incident and resource management tools. Make automatic synchronization optional and easy to understand.

[Official release with four original interface examples, December 10](https://blog.github.com/changelog/2026-12-10-issue-statuses-and-repository-boards-public-preview-improvements-public-preview/)

## 5. GitHub — Give AI results a permanent home

**December 10 · Generally available**

Issue artifacts are now generally available. An artifact is an item saved with a task, such as a plan, research notes or an interactive HTML example. Users can add artifacts to an issue, open them full-screen, and create or edit HTML artifacts in the Copilot app. Artifacts made by a Copilot session working on an issue are attached to that issue.

**UI pattern:** A task-linked artifact workspace. Important AI results become part of the task, instead of being available only inside a chat session.

**Design tradeoff:** A saved AI result is not necessarily correct or approved. Show its source, version and review state. Make it clear which results are proposals and which have been accepted.

**Reuse:** Attach deployment plans, configuration reviews and incident summaries to the resource or task that owns them. Let users open a result without reading the entire agent conversation.

[Official release, December 10](https://blog.github.com/changelog/2026-12-10-issue-artifacts-ga/)

## Design pattern of the week — Make consequences visible

A good interface shows both what the user can do and what will happen next. Cloudflare shows shared dependencies, Vercel separates release checks from going live, and GitHub makes closing actions easier to recognize.

In your next design review, ask:

- Can users see which resources need attention and why?
- Can they see what a shared setting will affect?
- Do they know why a release is blocked?
- Can they tell which status choices have larger consequences?
- Can they find and review an AI result after the conversation ends?

Make complexity visible where it matters. Keep details close to the decision.
