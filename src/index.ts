import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { addPstack } from "./pstack.ts";

const revision = "eb55343ae3a4756eb49fee9367d1e870992414b4";
const archiveRoot = `plugins-${revision}`;
const url = `https://codeload.github.com/cursor/plugins/tar.gz/${revision}`;
const hasSkills = (root: string) => existsSync(join(root, "poteto-mode", "SKILL.md"));

export interface PstackOptions {
    /** Enable the adapter without a CLI flag, for example with the Pi SDK. */
    enabled?: boolean;
    /** Use a trusted local pstack skills directory instead of the pinned download. */
    skillsDir?: string;
}

async function loadSnapshot(pi: ExtensionAPI, skillsDir?: string): Promise<string> {
    if (skillsDir) {
        const skills = resolve(skillsDir);
        if (!hasSkills(skills)) throw new Error(`No pstack skills in ${skills}.`);
        return skills;
    }
    const cacheRoot = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
    const cache = join(cacheRoot, "pi-pstack");
    const snapshot = join(cache, revision);
    const skills = join(snapshot, "skills");
    if (hasSkills(skills)) return skills;
    const legacySkills = join(cacheRoot, "pi-pstack-adapter", revision, "skills");
    if (hasSkills(legacySkills)) return legacySkills;
    if (/^(1|true|yes)$/i.test(process.env.PI_OFFLINE ?? "")) {
        throw new Error("No cached pstack snapshot. Start once online or set PI_PSTACK_SKILLS_DIR.");
    }
    mkdirSync(cache, { recursive: true, mode: 0o700 });
    const stage = mkdtempSync(join(cache, ".download-"));
    try {
        const archive = join(stage, "source.tar.gz");
        const download = await pi.exec("curl", ["-q", "-fsSL", "--proto", "=https", "--connect-timeout", "5",
            "--max-time", "25", "--max-filesize", "67108864", "-o", archive, url], { timeout: 26_000 });
        if (download.code !== 0) throw new Error(`Download failed: ${download.stderr.trim() || `curl exited with ${download.code}`}`);
        const extract = await pi.exec("tar", ["-xzf", archive, "-C", stage, "--strip-components", "1", "--", `${archiveRoot}/pstack`], { timeout: 15_000 });
        const staged = join(stage, "pstack");
        if (extract.code !== 0 || !hasSkills(join(staged, "skills"))) {
            throw new Error(`Could not extract pstack from the pinned archive. ${extract.stderr.trim()}`);
        }
        try {
            renameSync(staged, snapshot);
        } catch (error) {
            if (!hasSkills(skills)) throw error;
        }
        return skills;
    } finally {
        rmSync(stage, { recursive: true, force: true });
    }
}

export function createPstackExtension(options: PstackOptions = {}): ExtensionFactory {
    return (pi) => {
        pi.registerFlag("pstack", { description: "Enable pstack workflows and local Pi workers", type: "boolean" });
        pi.on("resources_discover", async (_event, ctx) => {
            if (!options.enabled && pi.getFlag("pstack") !== true) return;
            try {
                return { skillPaths: addPstack(pi, await loadSnapshot(pi, options.skillsDir ?? process.env.PI_PSTACK_SKILLS_DIR)) };
            } catch (error) {
                const text = `pstack: ${error instanceof Error ? error.message : String(error)}`;
                if (ctx.hasUI) ctx.ui.notify(text, "warning");
                else process.stderr.write(text + "\n");
            }
        });
    };
}

export default createPstackExtension();
