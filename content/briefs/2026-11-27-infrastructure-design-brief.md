# Infrastructure Design Brief — November 21–27, 2026

## Designing for clarity and control

This issue looks at four interface changes from GitHub, Cloudflare and Google Cloud: editable statuses, security forms that adapt to the account, a simple switch for a complex feature, and an AI check before an upgrade.

## 1. GitHub: More useful issue statuses

**November 23 · Public preview**

An issue marked Open could be waiting in the backlog, under review, or already in progress. GitHub now lets users choose a more specific status on the issue itself. Saved repository views can also show issues on a board. Some actions move a status automatically: assigning an issue to an agent moves it to In progress, for example.

**What to reuse:** Put a status next to the item it describes, and explain why it changed when the system updates it. Keep operation progress separate from resource health. A service can be healthy while its next deployment waits for approval.

[GitHub release notes and official screenshot](https://github.blog/changelog/2026-11-23-issue-statuses-and-repository-boards-are-in-public-preview/)

## 2. Cloudflare: A security form that adapts to the account

**November 24 · Two-factor authentication setup**

Cloudflare asks users to confirm who they are before changing sensitive security settings. That used to mean entering a Cloudflare password, even for people who signed in with Google, Apple or GitHub and had never created one. Those users can now confirm their identity with a code sent to their email and continue setup.

**What to reuse:** Use the account's existing sign-in method to choose a verification step the person can complete. Check what permissions and information a user already has before asking them to fill out a form.

[Cloudflare release notes](https://developers.cloudflare.com/changelog/post/2026-11-24-2fa-enrollment-email-verification/)

## 3. Cloudflare: One switch starts a search service

**November 25 · Search for Agents beta**

From a site's Overview page, a user can turn on Search for Agents in Quick Actions. Cloudflare creates an AI Search instance, starts indexing the site and makes search available on the site's domain. Users can change the instance settings separately.

**What to reuse:** Offer a short setup path when sensible defaults exist. If a switch creates a resource, explain what it creates, what limits or costs apply, and what switching it off will do. After activation, show where to find the new resource and whether it is ready.

[Cloudflare release notes and official screenshot](https://developers.cloudflare.com/changelog/post/2026-11-25-search-for-agents/)

## 4. Google Cloud: An AI check before a risky upgrade

**November 26 · Managed Airflow**

Airflow runs scheduled workflows. Before upgrading an environment, users can choose a target version and run an upgrade check from the Google Cloud console. Managed Airflow Agent reviews workflow code for likely compatibility problems and opens the results in the agent panel. The check does not start an upgrade or change the environment. It reads code rather than running the workflows, so a clean report cannot guarantee a successful upgrade.

**What to reuse:** Put the check inside the operation it supports. Say what it examined and what remains unverified, and give the user a separate action to proceed.

[Google Cloud release notes](https://docs.cloud.google.com/composer/docs/release-notes) · [Upgrade-check workflow](https://docs.cloud.google.com/composer/docs/composer-3/upgrade-environments) · [Agent interface reference](https://docs.cloud.google.com/composer/docs/composer-2/agentic-capabilities-overview)

## Design pattern of the week: Separate analysis from execution

The user chooses a change, the agent checks it, and the user decides whether to apply it. The same pattern can help with a deployment review, a resource migration, a configuration diff or a quota change. Keep the check close to the decision and make it clear that reviewing a change does not apply it.

## Podcast script

**Infrastructure Design Brief: Designing for clarity and control**

Hello and welcome to Infrastructure Design Brief, a weekly podcast about interface design in infrastructure products.

Today, we have four interesting examples from GitHub, Cloudflare and Google Cloud.

Let's start with GitHub.

**Story one. More useful statuses.**

Imagine a task management interface with only two states: open and closed.

Is someone working on the task? Is it waiting for review? We cannot easily answer these questions.

GitHub now offers more detailed statuses. Users can change a status directly from the task header. They can also organize tasks on a board and move them between columns.

For infrastructure designers, this is an important example.

A status should explain what is happening, not just show a green or red icon. And when the system changes a status automatically, users should understand why.

**Story two. Forms that understand the user.**

Cloudflare improved its security settings this week.

Imagine that you sign in with your Google account. Later, you want to enable an extra security feature. The interface asks for your password, but you have never created one.

Cloudflare now offers email verification in this situation.

The design lesson is simple: do not ask users for information they cannot provide.

Before showing a form, understand the user's account, permissions and existing settings.

Sometimes the best way to improve a form is to remove a field.

**Story three. One switch, many operations.**

Cloudflare also introduced a feature called Search for Agents.

Users can enable it with one switch. Behind this simple action, the system creates a search resource and prepares website content for AI agents.

This is an example of progressive disclosure. We show simple controls first and advanced settings later.

But there is a design risk.

When one switch starts many operations, users may not understand what happens behind it. We need to explain important changes and possible costs.

A simple interface should not hide important consequences.

**Story four. An AI assistant before an upgrade.**

Google Cloud introduced an interesting interaction in its Airflow service.

Before upgrading an environment, users can ask an AI agent to check for possible compatibility problems.

They select a new version, start the check and receive a report in a separate panel.

The agent does not start the upgrade or change the environment.

This is an important design decision. The AI helps users understand a risky action before they perform it.

We can use the same pattern in deployment platforms.

Imagine an engineer preparing a new configuration. Before applying it, an AI agent checks for possible problems and explains the risks.

The engineer then decides what to do.

**Design pattern of the week.**

Separate analysis from execution.

AI does not need to replace the entire interface. It can help users at the exact moment when they need more information.

This week, remember four things.

Make statuses meaningful. Adapt forms to the user. Keep complex operations simple but transparent. And help users understand risks before they make changes.

That's all for Infrastructure Design Brief.

See you next week.
