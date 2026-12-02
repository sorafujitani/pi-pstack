import { RpcClient } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const cliPath = fileURLToPath(new URL("./bundle/cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));

type ModelRequest = {
    model: string;
    messages: { role: string; content: unknown }[];
    reasoning_effort?: string;
    tools?: { function: { name: string } }[];
};

test("the Pi package expands pstack skills and dispatches configured workers", { timeout: 45_000 }, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pi-pstack-test-"));
    t.after(() => rm(dir, { force: true, recursive: true }));
    const skills = join(dir, "fixtures", "skills");
    const poteto = join(skills, "poteto-mode");
    await mkdir(poteto, { recursive: true });
    await writeFile(join(poteto, "SKILL.md"), "---\nname: poteto-mode\ndescription: Test pstack workflow\ndisable-model-invocation: true\n---\nTest skill content.\n");
    await writeFile(join(poteto, "worker.md"), "Test worker instructions.\n");

    const requests: ModelRequest[] = [];
    const server = createServer(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        const data: ModelRequest = JSON.parse(body);
        requests.push(data);
        const worker = data.messages.some(({ role, content }) => role === "user" && JSON.stringify(content).includes("Task: compare"));
        const dispatch = !worker && !data.messages.some(({ role }) => role === "tool");
        const delta = dispatch ? { tool_calls: [{ index: 0, id: "call_test", type: "function", function: {
            name: "pstack_delegate", arguments: JSON.stringify({ role: "arena runners", jobs: [{ task: "compare A" }, { task: "compare B" }] }),
        } }] } : { content: worker ? `Worker ${data.model} succeeded.` : "Done." };
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end(`data: ${JSON.stringify({ id: "test", object: "chat.completion.chunk", model: data.model,
            choices: [{ index: 0, delta, finish_reason: dispatch ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => { server.closeAllConnections(); server.close(); });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const models = ["gpt-test", "claude-test", "gemini-test"];
    await writeFile(join(dir, "models.json"), JSON.stringify({ providers: { fixture: { api: "openai-completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "fixture", compat: { supportsReasoningEffort: true },
        models: models.map((name) => ({ id: name, reasoning: true })) } } }));
    await writeFile(join(dir, "settings.json"), JSON.stringify({ packages: [packageDir], defaultProvider: "fixture", defaultModel: "gpt-test", cacheWarming: "off" }));

    const open = async (enabled: boolean) => {
        const args = ["--agent-dir", dir, "--no-session", "--no-skills", "--no-mcp"];
        if (enabled) args.push("--pstack");
        const client = new RpcClient({ cliPath, cwd: dir, args, env: { PI_OFFLINE: "1", PI_PSTACK_SKILLS_DIR: skills } });
        t.after(() => client.stop());
        await client.start();
        return client;
    };
    const normal = await open(false);
    assert.ok(!(await normal.getCommands()).some(({ name }) => ["setup-pstack", "poteto-mode"].includes(name)));
    const client = await open(true);
    const commands = new Set((await client.getCommands()).map(({ name }) => name));
    for (const name of ["setup-pstack", "poteto-mode", "skill:poteto-mode", "skill:setup-pstack"]) assert.ok(commands.has(name), name);

    for (const command of ["/setup-pstack budget medium", "/setup-pstack role arena runners = fixture/claude-test, fixture/gemini-test",
        "/setup-pstack role arena runners = fixture/not-available"]) {
        assert.equal(await client.prompt(command), "handled");
    }
    assert.deepEqual(JSON.parse(await readFile(join(dir, "pstack-models.json"), "utf8")), {
        budget: "medium", roles: { "arena runners": ["fixture/claude-test", "fixture/gemini-test"] },
    });
    assert.equal(requests.length, 0, "setup runs without an LLM");

    await client.promptAndWait("/poteto-mode test alias argument", undefined, 15_000);
    const parent = requests.find(({ model }) => model === "gpt-test");
    assert.ok(parent);
    const conversation = JSON.stringify(parent.messages);
    assert.match(conversation, /Test skill content/);
    assert.match(conversation, /test alias argument/);
    assert.match(conversation, /pstack in Pi/);
    const workers = requests.filter(({ model }) => model !== "gpt-test");
    assert.deepEqual(workers.map(({ model }) => model).sort(), ["claude-test", "gemini-test"]);
    for (const worker of workers) {
        assert.equal(worker.reasoning_effort, "medium");
        assert.deepEqual(worker.tools?.map(({ function: fn }) => fn.name), ["read"]);
        assert.match(JSON.stringify(worker.messages), /worker\.md/);
    }
    const result = (await client.getMessages()).find((message) => message.role === "toolResult");
    const report = JSON.stringify(result?.content);
    assert.match(report, /fixture\/claude-test \(medium\) — completed/);
    assert.match(report, /fixture\/gemini-test \(medium\) — completed/);
});
