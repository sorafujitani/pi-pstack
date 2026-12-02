---
name: setup-pstack
description: Help operators inspect or configure the Pi models and reasoning budget used by pstack workers.
---

# Configure pstack in Pi

The Pi pstack adapter provides a native `/setup-pstack` command. Tell the operator to type it to open its menu, or show the relevant direct command below. Do not create a Cursor rule, change the main Pi model, or write the config by hand.

- `/setup-pstack show`: show current role choices and effective thinking levels.
- `/setup-pstack models`: list Pi model IDs available in this session.
- `/setup-pstack budget medium`: set `large`, `medium`, or `small`.
- `/setup-pstack role bug-fix = provider/model`: choose an exact model from the list. Use `inherit-parent` (or `auto`) for the current Pi session's model, or `default` to restore the role's default.
- Panel roles accept comma-separated model choices in seat order. `arena cross-judge pool` also accepts `none` to turn judging off.

The command stores choices in `pstack-models.json` in Pi's agent directory. It applies to the next worker call, not the parent chat.
