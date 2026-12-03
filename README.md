# pi-pstack

Run [pstack workflows](https://github.com/cursor/plugins/tree/eb55343ae3a4756eb49fee9367d1e870992414b4/pstack) in [Pi](https://pi.dev/) with the models you already use. You do not need Cursor or a separate pstack installation.

## Why pi-pstack?

Pi can read pstack's `SKILL.md` files without this extension. Some skills set `disable-model-invocation: true`. Pi leaves those skills out of the list it shows the model, but you can still run them with `/skill:<name>`. For example, Pi accepts `/skill:arena` but does not create `/arena` on its own.

Pi can read the instructions, but it does not provide Cursor's `Task` tool or use Cursor's model settings. `pi-pstack` adds short commands such as `/arena`. It starts local Pi workers in place of `Task` and lets you set worker models with `/setup-pstack`.

## Install and run

We tested the extension with Pi 1.7.0 on macOS. The first download needs a network connection, `curl`, and `tar`.

```sh
pi install git:github.com/sorafujitani/pi-pstack
pi --pstack
```

Pass `--pstack` each time you want to use the extension. On first use, the extension downloads pstack 0.15.50. Later runs use the cached copy, even with `--offline`. Add `--no-skills` to turn off Pi's normal skill discovery while keeping pstack available.

To use a trusted local copy instead, set `PI_PSTACK_SKILLS_DIR` to its `pstack/skills` directory. Keep `pstack/agents` next to `pstack/skills`.

If you installed the package under its old name, run `pi remove git:github.com/sorafujitani/pi-pstack-adapter` before you install `pi-pstack`. You can keep your `pstack-models.json` and cached copy of pstack.

## Run a workflow

| Command | What it does |
| --- | --- |
| `/poteto-mode <task>` | Chooses a pstack workflow for your task. |
| `/arena <task>` | Creates and compares independent solutions. |
| `/interrogate <scope>` | Reviews a change from several perspectives. |
| `/swarm <task>` | Splits work across workers that run in parallel. |

For other pstack skills, use `/skill:<name>`.

## Configure worker models

Workers use your current Pi model by default. `/arena` and `/interrogate` each start two workers with that model. To use different models, choose the exact IDs from `/setup-pstack models`.

| Command | What it does |
| --- | --- |
| `/setup-pstack` | Opens the settings menu. |
| `/setup-pstack show` | Shows the model and reasoning level for each role. |
| `/setup-pstack models` | Lists the model IDs you can use in this session. |
| `/setup-pstack budget medium` | Sets the reasoning budget. Use `large`, `medium`, or `small`. |
| `/setup-pstack role arena runners = provider/model-a, provider/model-b` | Sets the models for the Arena workers in order. |

Use `inherit-parent` or `auto` to use your current Pi model for a worker. Use `default` to reset a role.

Arena skips the separate judge by default. To enable it, set `arena cross-judge pool` to an ordered list of model IDs. The extension uses the first available model it can identify as coming from a different vendor than your current model.

The extension saves changes to `pstack-models.json` in your Pi agent directory, usually `~/.pi/agent`. Changes apply to the next worker call. The extension does not change your current Pi model or your Cursor settings.

## Worker limits

Workers run in separate local Pi processes. The main session waits for all workers in a batch. Workers share your Pi agent directory but do not load project-local configuration or MCP. Read-only workers cannot use the shell or write tools. This restriction does not isolate the process at the operating system level.

The extension does not support Cursor cloud agents, background jobs, worker resumption, Automations, or `/loop`.

## Embed with the Pi SDK

For a Node.js ESM application, add the factory to `DefaultResourceLoader`'s `extensionFactories` array. Do not also load the installed extension in the same session.

```ts
import { createPstackExtension } from "pi-pstack";

const extensionFactories = [createPstackExtension({ enabled: true })];
```

The factory uses the standard Pi agent directory for worker settings and credentials. Set `skillsDir` to use a trusted local copy of pstack.

## Build and test

Use Node.js 22.19 or later.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

The integration test uses a local test server. It does not need model credentials. The build writes ESM files and TypeScript declarations to `dist/`. Run `npm pack` to create an npm tarball. You do not need to build the package when you install it through Pi from GitHub.

`pi-pstack` uses the [MIT license](LICENSE). Lauren Tan's upstream pstack retains its [MIT license](https://github.com/cursor/plugins/blob/eb55343ae3a4756eb49fee9367d1e870992414b4/pstack/LICENSE).
