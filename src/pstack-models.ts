import { getAgentDir, withFileMutationQueue, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { clampThinkingLevel } from "@earendil-works/pi-ai/compat";
import { readFileSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const inherit = "inherit-parent";
export const budgets = ["large", "medium", "small"] as const;
type Budget = (typeof budgets)[number];
const efforts = ["low", "medium", "high", "xhigh"] as const;
const roleDefaults = {
    "feature, refactoring": [3, [inherit]],
    "bug-fix": [3, [inherit]],
    "perf-issue": [3, [inherit]],
    hillclimb: [3, [inherit]],
    "judgment and prose": [3, [inherit]],
    "arena runners": [2, [inherit, inherit]],
    "arena cross-judge pool": [2, []],
    "swarm workers": [2, [inherit]],
    "interrogate reviewers": [2, [inherit, inherit]],
} as const;
export type Role = keyof typeof roleDefaults;
export const roles = Object.keys(roleDefaults) as Role[];
export const maxWorkers = 8;
export const judgeRole = "arena cross-judge pool";
const listRoles: readonly Role[] = ["arena runners", judgeRole, "interrogate reviewers", "swarm workers"];

type Config = { budget: Budget; roles: Partial<Record<Role, string[]>> };
type Model = NonNullable<ExtensionContext["model"]>;
export const modelName = (model: Model) => `${model.provider}/${model.id}`;
const isAlias = (value: string) => value === inherit || value === "auto";
export const configPath = () => join(getAgentDir(), "pstack-models.json");

function validateChoices(role: Role, choices: unknown): asserts choices is string[] {
    if (!Array.isArray(choices) || choices.length > (listRoles.includes(role) ? maxWorkers : 1) ||
        choices.length < (role === judgeRole ? 0 : 1) ||
        choices.some((value) => typeof value !== "string" || (!isAlias(value) && !/^[\w.-]+\/[^\s,<>]+$/.test(value)))) {
        throw new Error(`Invalid model list for ${role}; use provider/model or inherit-parent (auto).`);
    }
}

export function readConfig(): Config {
    let raw: string;
    try {
        raw = readFileSync(configPath(), "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { budget: "large", roles: {} };
        throw error;
    }
    let value: Config;
    try {
        value = JSON.parse(raw) as Config;
    } catch {
        throw new Error("Invalid JSON in pstack-models.json.");
    }
    if (!value || !budgets.includes(value.budget) || !value.roles || typeof value.roles !== "object" || Array.isArray(value.roles)) {
        throw new Error("Invalid pstack model config: expected a budget and a roles object.");
    }
    for (const [role, choices] of Object.entries(value.roles)) {
        if (!roles.includes(role as Role)) throw new Error(`Unknown pstack role: ${role}`);
        validateChoices(role as Role, choices);
    }
    return value;
}

export function availableModels(ctx: ExtensionContext) {
    const models = ctx.scopedModels.length ? ctx.scopedModels.map(({ model }) => model) : ctx.modelRegistry.getAvailable();
    return new Map(models.map((model) => [modelName(model), model]));
}

export async function updateConfig(ctx: ExtensionContext, change: { budget: Budget } | { role: Role; choices?: string[] }) {
    const path = configPath();
    await withFileMutationQueue(path, async () => {
        const config = readConfig();
        if ("budget" in change) config.budget = change.budget;
        else if (!change.choices) delete config.roles[change.role];
        else {
            validateChoices(change.role, change.choices);
            const available = availableModels(ctx);
            for (const choice of change.choices) {
                if (!isAlias(choice) && !available.has(choice)) throw new Error(`Unavailable Pi model: ${choice}`);
            }
            config.roles[change.role] = change.choices;
        }
        const temp = await mkdtemp(join(getAgentDir(), ".pstack-models-"));
        try {
            const next = join(temp, "models.json");
            await writeFile(next, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
            await rename(next, path);
        } finally {
            await rm(temp, { force: true, recursive: true });
        }
    });
}

function vendor(model: Model): string | undefined {
    const id = model.id.toLowerCase().split("/").at(-1)?.replace(/^cursor-/, "") ?? "";
    if (/^claude-/.test(id)) return "anthropic";
    if (/^gemini-/.test(id)) return "google";
    if (/^(gpt-|o\d(?:-|$))/.test(id)) return "openai";
    if (/^grok-/.test(id)) return "xai";
    if (/^deepseek-/.test(id)) return "deepseek";
}

export function modelPlans(ctx: ExtensionContext, config = readConfig()) {
    const available = availableModels(ctx);
    const parentVendor = ctx.model && vendor(ctx.model);
    const shift = budgets.indexOf(config.budget);
    const plans = new Map(roles.map((role) => {
        const [base, defaults] = roleDefaults[role];
        const effort = efforts[Math.max(0, base - shift)];
        const seats = (config.roles[role] ?? defaults).map((choice) => {
            const model = isAlias(choice) ? ctx.model : available.get(choice);
            if (!model) return { choice, reason: "unavailable" };
            if (role === judgeRole) {
                const judgeVendor = vendor(model);
                if (isAlias(choice) || !judgeVendor || !parentVendor || judgeVendor === parentVendor) {
                    return { choice, reason: "not a known cross-vendor judge" };
                }
            }
            return { choice, model, thinking: clampThinkingLevel(model, effort) };
        });
        return [role, seats] as const;
    }));
    return plans;
}

export function describeModels(ctx: ExtensionContext) {
    const config = readConfig();
    const plans = [...modelPlans(ctx, config)].map(([role, seats]) => {
        const choices = seats.map(({ choice, model, thinking, reason }, index) =>
            `${index + 1}. ${choice}${model ? ` → ${modelName(model)} (${thinking})` : ` (${reason})`}`);
        return `${role}: ${choices.join(", ") || "none"}`;
    });
    return [`Budget: ${config.budget}`, ...plans].join("\n");
}
