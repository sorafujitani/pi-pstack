# pi-pstack-adapter

Run [pstack](https://github.com/cursor/plugins/tree/eb55343ae3a4756eb49fee9367d1e870992414b4/pstack) workflows in [Pi](https://pi.dev/), with native slash commands and local subagents that use your existing Pi models. No Cursor installation or credentials are needed.

## Install and run

Tested with Pi 1.7.0 on macOS. The first online run requires `curl` and `tar` on `PATH`.

```sh
pi install git:github.com/sorafujitani/pi-pstack-adapter
pi --pstack
```

The package is opt-in per session. Use `pi --pstack --no-skills` to disable Pi's ordinary skill discovery while still loading pstack. The adapter downloads the pinned pstack 0.15.50 snapshot on first use and reuses it on subsequent starts, including with `--offline`. To use a trusted local checkout instead, set `PI_PSTACK_SKILLS_DIR` to its `pstack/skills` directory; keep the sibling `agents` directory in place.

## Run a workflow

- `/poteto-mode <task>` applies the pstack workflow to a task.
- `/arena <task>` compares independent candidates; `/interrogate <scope>` reviews a change; `/swarm <task>` splits independent work across workers.
- Other pstack skills use `/skill:<name>`. The ones marked for explicit use do not appear in Pi's automatic skill list.

## Configure worker models

No configuration is required. Workers inherit the parent model by default; Arena and Interrogate start with two seats on that model. For a multi-model panel, configure seats with exact IDs returned by `/setup-pstack models`.

| Command | Behavior |
| --- | --- |
| `/setup-pstack` | Open the settings menu. |
| `/setup-pstack show` | Show role assignments and effective reasoning levels. |
| `/setup-pstack models` | List available Pi model IDs for this session. |
| `/setup-pstack budget medium` | Set the reasoning budget (`large`, `medium`, or `small`). |
| `/setup-pstack role arena runners = provider/model-a, provider/model-b` | Set an ordered panel. The command validates model availability. |

Use `inherit-parent` (or `auto`) to choose the current Pi model for a seat, or `default` to clear a role override. Arena's cross-judge is off by default. Set `arena cross-judge pool` to an ordered list of models to enable it; the adapter skips candidates it cannot identify as being from a different vendor than the parent. Settings are saved as `pstack-models.json` in Pi's agent directory (normally `~/.pi/agent`). They apply to subsequent worker calls without changing the parent model or writing to Cursor configuration.

## Scope

Workers run locally, use the same Pi agent directory, and wait for the batch to finish. They do not load project-local configuration or MCP, and read-only jobs have no shell or write tools. This is a tool restriction, not an operating-system sandbox. Cursor cloud agents, Automations, and `/loop` are not provided by the adapter.

## Embed with the Pi SDK

For an ESM application that embeds Pi, use the typed factory from the built package. Pass the factory result in `DefaultResourceLoader`'s `extensionFactories` array instead of installing a second copy in that session:

```ts
import { createPstackExtension } from "pi-pstack-adapter";

const extensionFactories = [createPstackExtension({ enabled: true })];
```

The factory uses the standard Pi agent directory for worker settings and credentials. Pass `skillsDir` to select a trusted local checkout. To produce an npm-installable tarball from this repository, run `npm ci && npm pack`. The Pi Git install above does not require a build step.

## Development

Run `npm ci`, then `npm run typecheck` and `npm test` with Node.js 22.19 or newer. The integration test uses a temporary Pi configuration and a loopback model endpoint; it does not require model credentials. `npm run build` emits ESM and TypeScript declarations to `dist/`.

The adapter is [MIT-licensed](LICENSE). Upstream pstack by Lauren Tan retains its [MIT license](https://github.com/cursor/plugins/blob/eb55343ae3a4756eb49fee9367d1e870992414b4/pstack/LICENSE).
