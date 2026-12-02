import { getAgentDir, getPackageDir, loadSkillsFromDir, stripFrontmatter, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import { availableModels, budgets, configPath, describeModels, judgeRole, maxWorkers, modelName, modelPlans, readConfig, roles, updateConfig, type Role } from "./pstack-models.ts";

const adapterDir = fileURLToPath(new URL("../resources", import.meta.url));
const aliases = ["poteto-mode", "poteto-help", "arena", "interrogate", "swarm", "how", "teach", "no-comments"];
const agentTypes = ["generalPurpose", "poteto-agent", "comment-sicko"] as const;
const readTools = ["read", "grep", "find", "ls"];
const writeTools = ["bash", "edit", "write"];
const jobSchema = Type.Object({
    task: Type.String({ minLength: 1, maxLength: 32_000 }),
    cwd: Type.Optional(Type.String({ description: "Existing local directory for this worker; use separate worktrees for parallel writes." })),
    seat: Type.Optional(Type.Integer({ minimum: 1, maximum: maxWorkers, description: "1-based model seat from the pstack role table." })),
});

function parseRoleChange(input: string) {
    const equals = input.indexOf("=");
    const role = (equals < 0 ? input : input.slice(0, equals)).trim() as Role;
    if (!roles.includes(role) || equals < 0) throw new Error("Use /setup-pstack role <role> = <provider/model, ... | default | none>.");
    const value = input.slice(equals + 1).trim();
    return { role, choices: value === "default" ? undefined : value === "none" ? [] : value.split(",").map((part) => part.trim()) };
}

function registerSetup(pi: ExtensionAPI) {
    pi.registerCommand("setup-pstack", {
        description: "Configure Pi models and reasoning budget for pstack workers",
        handler: async (args, ctx) => {
            const notify = (text: string, level: "info" | "error" = "info") => {
                if (ctx.hasUI) ctx.ui.notify(text, level);
                else process.stderr.write(text + "\n");
            };
            try {
                let action = args.trim();
                if (!action && ctx.hasUI) {
                    const selected = await ctx.ui.select("pstack in Pi", ["Show settings", "Change budget", ...roles]);
                    if (!selected) return;
                    if (selected === "Show settings") action = "show";
                    else if (selected === "Change budget") {
                        const budget = await ctx.ui.select(`Budget (current: ${readConfig().budget})`, [...budgets]);
                        if (!budget) return;
                        action = `budget ${budget}`;
                    } else {
                        const role = selected as Role;
                        const current = readConfig().roles[role];
                        const value = await ctx.ui.input(`${role}: provider/model list, inherit-parent, default, or none for cross-judge`,
                            current ? current.join(", ") || "none" : "default");
                        if (!value) return;
                        action = `role ${role} = ${value}`;
                    }
                }
                const budget = budgets.find((value) => action === `budget ${value}`);
                if (budget) await updateConfig(ctx, { budget });
                else if (action.startsWith("role ")) await updateConfig(ctx, parseRoleChange(action.slice(5)));
                else if (action === "models") return notify([...availableModels(ctx).keys()].sort().join("\n") || "No available Pi models.");
                else if (action && action !== "show") throw new Error("Use /setup-pstack [show | models | budget large|medium|small | role <role> = <models>].");
                notify(`${configPath()}\n${describeModels(ctx)}`);
            } catch (error) {
                notify(`pstack: ${error instanceof Error ? error.message : String(error)}`, "error");
            }
        },
    });
}

function registerWorkers(pi: ExtensionAPI, skillRoot: string, adapter: string) {
    pi.registerTool({
        name: "pstack_delegate",
        label: "pstack workers",
        description: "Run fresh local Pi workers in parallel with the configured pstack model role. One job per brief, up to eight. Workers cannot delegate again. Read-only workers have no shell, write tools, or MCP.",
        exposure: "model-only",
        parameters: Type.Object({
            role: Type.Unsafe<Role>(StringEnum(roles)),
            agent: Type.Optional(Type.Unsafe<(typeof agentTypes)[number]>(StringEnum(agentTypes))),
            readOnly: Type.Optional(Type.Boolean({ description: "Defaults to true. Set false only for an authorized task needing writes." })),
            jobs: Type.Array(jobSchema, { minItems: 1, maxItems: maxWorkers }),
        }),
        async execute(_id, { role, agent = "generalPurpose", readOnly = true, jobs }, signal, _onUpdate, ctx) {
            const seats = modelPlans(ctx).get(role) ?? [];
            const judge = role === judgeRole;
            if (judge && (!readOnly || jobs.length !== 1 || jobs[0].seat !== undefined)) {
                throw new Error("Cross-judge requires one read-only job without an explicit seat.");
            }
            if (role === "arena runners" && jobs.length < 2) throw new Error("Arena requires at least two candidates.");
            const activeTools = pi.getActiveTools();
            const tools = [...readTools, ...(readOnly ? [] : writeTools)].filter((name) => activeTools.includes(name));
            const persona = agent === "generalPurpose" ? "" : stripFrontmatter(readFileSync(join(skillRoot, "..", "agents", `${agent}.md`), "utf8"));
            const primer = [`pstack skills root: ${skillRoot}`, adapter,
                "You are a child worker. Do not delegate, commit, push, or publish. Follow only the parent's scoped brief.", persona].filter(Boolean).join("\n\n");
            const workdirs = jobs.map((job) => realpathSync(resolve(ctx.cwd, job.cwd ?? ".")));
            if (!readOnly && new Set(workdirs).size !== jobs.length) throw new Error("Writable jobs must use separate working directories.");
            const assignments = jobs.map((job, index) => {
                const seat = judge ? seats.find((entry) => entry.model) : seats[(job.seat ?? (seats.length === 1 ? 1 : index + 1)) - 1];
                if (!seat?.model) throw new Error(`No usable model for ${role}, job ${index + 1}: ${seat?.reason ?? "no eligible seat"}.`);
                return { job, model: seat.model, thinking: seat.thinking };
            });
            const cli = join(getPackageDir(), "dist", "bundle", "cli.js");
            const packagedCli = existsSync(cli);
            const results = await Promise.all(assignments.map(async ({ job, model, thinking }, index) => {
                const args = ["--agent-dir", getAgentDir(), "--offline", "--no-skills", "--no-mcp", "--no-prompt-templates",
                    "--no-approve", "--print", "--model", modelName(model), "--thinking", thinking, "--append-system-prompt", primer];
                if (tools.length) args.push("--tools", tools.join(","));
                else args.push("--no-tools");
                const mode = readOnly ? "Read only. Do not write files or execute commands.\n" : "Work only within the scope and the assigned output directory.\n";
                args.push("--", `Read ${join(skillRoot, "poteto-mode", "worker.md")} before anything else.\n${mode}${agent === "poteto-agent" ? `Read ${join(skillRoot, "poteto-mode", "SKILL.md")} in full.\n` : ""}\nTask: ${job.task}`);
                const label = `${index + 1}. ${modelName(model)} (${thinking})`;
                try {
                    const run = await pi.exec(packagedCli ? process.execPath : "pi", packagedCli ? [cli, ...args] : args,
                        { cwd: workdirs[index], signal, timeout: 1_800_000, maxBuffer: 512 * 1024 });
                    const output = run.stdout.trim();
                    if (run.code === 0 && output) return { ok: true, label, report: output };
                    const report = run.truncated ? "Worker exceeded its output limit." : run.killed ? "Worker was cancelled or timed out." : run.stderr.trim().slice(-4000) || "Worker produced no final report.";
                    return { ok: false, label, report };
                } catch (error) {
                    return { ok: false, label, report: error instanceof Error ? error.message : String(error) };
                }
            }));
            return {
                content: [{ type: "text", text: results.map(({ ok, label, report }) => `${label} — ${ok ? "completed" : "failed"}\n${report}`).join("\n\n") }],
                details: { results },
                isError: results.every(({ ok }) => !ok),
            };
        },
    });
}

export function addPstack(pi: ExtensionAPI, skillRoot: string) {
    const bundle = loadSkillsFromDir({ dir: skillRoot, source: "pi-pstack-adapter" }).skills;
    const setupPath = join(adapterDir, "setup-pstack", "SKILL.md");
    const adapter = readFileSync(join(adapterDir, "pi.md"), "utf8");
    registerSetup(pi);
    registerWorkers(pi, skillRoot, adapter);
    for (const name of aliases) {
        const skill = bundle.find((item) => item.name === name);
        if (!skill || pi.getCommands().some((command) => command.name === name)) continue;
        pi.registerCommand(name, {
            description: skill.description,
            handler: async (args, ctx) => {
                pi.sendUserMessage([`/skill:${name}`, args].filter(Boolean).join(" "), {
                    expandPromptTemplates: true, deliverAs: ctx.isIdle() ? undefined : "followUp",
                });
            },
        });
    }
    pi.on("before_agent_start", (event, ctx) => {
        let models: string;
        try {
            models = describeModels(ctx);
        } catch (error) {
            models = `Model configuration is invalid. Tell the operator: ${error instanceof Error ? error.message : String(error)}`;
        }
        event.systemPromptOptions.sections = {
            ...event.systemPromptOptions.sections,
            pi_pstack: `pstack skills root: ${skillRoot}\n\n${adapter}\n\nPi worker model roles (read-only; change with /setup-pstack):\n${models}`,
        };
    });
    return [...bundle.filter((skill) => skill.name !== "setup-pstack").map((skill) => skill.filePath), setupPath];
}
