# Dashboard

[README](../README.md) · [Install and configure](configuration.md) · [How the team works](workflow.md) · **Dashboard**

A local page that shows what the team is doing and where you answer its questions, from the browser or your phone.

## Start it

```bash
node .claude/ai-team/dashboard/server.mjs    # http://127.0.0.1:4321
```

That's all: the installer already set up the hooks, and it needs nothing beyond Node 18+. Leave it running while the team works; the page updates itself.

## What you do there

- **Answer decisions.** Permission requests and the team's questions, such as approving a proposal, show up at the top. Answer here, on your phone or in the terminal: the first answer wins.
- **Follow the changes.** Each change and its stage, who is working on it and what it is waiting for. Click one to see its rounds.
- **Read before you approve.** The proposal, the tasks and the reports, rendered, plus the diff of each `change/<id>` branch.
- **Pick up where you left off.** *Since you left* lists what happened after your last prompt. A stuck change shows why and offers `/team resume <id>`.
- **Check the cost.** An estimate for each round, change and agent, with an optional budget per change.

The **Team** and **Settings** tabs show the installed agents and let you change the project's names, language, branches and budgets.

## Phone notifications

Get a push on your phone when the team needs you, through the free [ntfy](https://ntfy.sh) app:

```bash
node .claude/ai-team/dashboard/notify.mjs setup   # creates a random topic and shows how to subscribe
node .claude/ai-team/dashboard/notify.mjs test    # sends a test
```

Going away from the computer? Turn on **away from the computer** in the header: you also get notified when an agent finishes, and you can answer the question Claude asks at the end of a turn.

> [!IMPORTANT]
> Anyone who knows a public ntfy.sh topic can read it, so by default notifications carry only a title. See the [reference](dashboard-reference.md#phone-notifications-ntfy) before turning on message content or answer buttons.

## Open it on your phone

The dashboard only listens on your machine. To reach it from your phone, use [Tailscale](https://tailscale.com) (private to your devices, no open port):

```bash
node .claude/ai-team/dashboard/auth.mjs token   # once per machine: creates the access token
tailscale serve --bg 4321                       # https://<machine>.<tailnet>.ts.net
```

Open the `ts.net` address on your phone and paste the token. Do not use `tailscale funnel`: it makes the page public.

## Hub

Several projects in one dashboard, grouped by team. From a clone of ai-team:

```bash
./install.sh --hub-team payments ~/Sites/checkout-api   # installs and registers the project
./install.sh --hub-team payments ~/Sites/checkout-web
make hub                                                # http://127.0.0.1:4321
```

## More

The [dashboard reference](dashboard-reference.md) has the rest: [running it as a service](dashboard-reference.md#running-it), [environment variables](dashboard-reference.md#variables) (including how to turn each feature off), [sessions from the dashboard](dashboard-reference.md#sessions-from-the-dashboard), how long a decision waits, and every panel, hook and route.
