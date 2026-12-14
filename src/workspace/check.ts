import { exclusions, type Excluded } from "../scanner/exclusions.js";
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { load } from "js-yaml";
import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_][\w.-]*$/);
const endpoint = z.string().regex(/^[a-zA-Z0-9_][\w.-]*\/[a-zA-Z0-9_][\w.-]*$/);
const prefix = z.string().regex(/^\/(?:[\w-]+(?:\/[\w-]+)*)?$/);
const binding = z.strictObject({
  environment: id.optional(), from: endpoint, client: id, protocol: id,
  target: endpoint.optional(), external: id.optional(), contract: id.optional(),
  definitions: id.optional(), path: prefix.optional(),
  rewrite: z.strictObject({from:prefix,to:prefix}).optional(),
}).refine(value => Boolean(value.target) !== Boolean(value.external) &&
  (value.protocol === "graphql" ? !!value.path : !value.path) &&
  (!value.rewrite || (value.protocol === "http" && !!value.target)));
const topic = z.string().regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/);
const subscriber = z.strictObject({
  group: id, replicas: z.number().int().positive().optional(), pattern: z.string().min(1).optional(),
  target: endpoint.optional(), handler: z.string().regex(/^[\w$]+\.[\w$]+$/).optional(), external: id.optional(),
}).refine(s => s.external ? !s.target && !s.handler : !!s.target && !!s.handler);
const channel = z.strictObject({
  environment: id.optional(), from: endpoint, client: id, transport: z.enum(["kafka","nats","bull"]),
  outbox: z.strictObject({
    from:endpoint, writer:z.string().regex(/^[\w$]+\.[\w$]+$/), publisher:z.string().regex(/^[\w$]+\.[\w$]+$/),
  }).optional(),
  cluster: id, topic, subscribers: z.array(subscriber).min(1),
}).refine(c => c.transport !== "bull" || (!c.outbox && c.subscribers.length === 1 && !c.subscribers[0].pattern));
const manifest = z.strictObject({
  version: z.literal(1), id, environment: id,
  projects: z.array(z.strictObject({
    id, path: z.string().trim().min(1).regex(/^[^\0\r\n]+$/), role: id.optional(), optional: z.boolean().default(false),
  })).min(1),
  bindings: z.array(binding).default([]),
  channels: z.array(channel).default([]),
});

interface Member {
  id: string;
  root: string;
  optional: boolean;
  role?: string;
  available: boolean;
  version?: string;
  applications: string[];
}

export interface WorkspaceCheck {
  id?: string;
  environment?: string;
  status: "ready" | "partial" | "invalid";
  projects: Member[];
  bindings: z.infer<typeof binding>[];
  channels: z.infer<typeof channel>[];
  issues: { severity: "error" | "warning"; code: string; detail: string }[];
}

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

// Only inspect a few conventional files. Never follow symlinks inside a member,
// traverse sibling directories, import application code or evaluate configuration.
async function metadata(root: string, file: string): Promise<Record<string, unknown>> {
  const path = resolve(root, file);
  const entry = await lstat(path).catch(() => undefined);
  if (!entry || !entry.isFile() || entry.size > 1024 * 1024) return {};
  const json: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("Expected an object");
  return json as Record<string, unknown>;
}

async function hasMain(root: string, skip: Excluded, prefix = "") {
  const src = resolve(root, "src");
  if (!(await lstat(src).catch(() => undefined))?.isDirectory()) return false;
  for (const file of ["main.ts", "main.js"]) {
    if (skip(prefix + "src/" + file)) continue;
    if ((await lstat(resolve(src, file)).catch(() => undefined))?.isFile()) return true;
  }
  return false;
}

async function inspectMember(project: Member, skip: Excluded) {
  const pkg = skip("package.json") ? {} as Record<string, unknown> : await metadata(project.root, "package.json");
  if (typeof pkg.version === "string" && /^[\w.+-]+$/.test(pkg.version)) project.version = pkg.version;
  const nest = skip("nest-cli.json") ? {} as Record<string, unknown> : await metadata(project.root, "nest-cli.json");
  const apps = new Set<string>();
  const registered = new Set<string>();
  if (nest.projects && typeof nest.projects === "object") {
    for (const [name, config] of Object.entries(nest.projects)) {
      if (typeof config?.root === "string") {
        const path = resolve(project.root, config.root);
        const local = relative(project.root, path).replaceAll("\\", "/");
        if (local && !isAbsolute(local) && !local.startsWith("..") && skip(local + "/")) continue;
        registered.add(path);
      }
      if (id.safeParse(name).success && config?.type === "application") apps.add(name);
    }
  }
  if (!registered.has(project.root) && await hasMain(project.root, skip)) apps.add("main");
  for (const folder of ["apps", "services"]) {
    const base = resolve(project.root, folder);
    if (!(await lstat(base).catch(() => undefined))?.isDirectory()) continue;
    for (const item of await readdir(base, { withFileTypes: true })) {
      const root = resolve(base, item.name);
      if (!item.isDirectory() || !id.safeParse(item.name).success || registered.has(root)) continue;
      const prefix = folder + "/" + item.name + "/";
      if (skip(prefix)) continue;
      const nx: Record<string, unknown> = skip(prefix + "project.json") ? {} : await metadata(root, "project.json");
      if (nx.projectType === "library") continue;
      if (nx.projectType === "application" || await hasMain(root, skip, prefix)) {
        apps.add(id.safeParse(nx.name).data ?? item.name);
      }
    }
  }
  project.applications = [...apps].sort();
}

export async function checkWorkspace(filename: string, ignore?: string[]): Promise<WorkspaceCheck> {
  const skip = exclusions(ignore);
  const report: WorkspaceCheck = { status: "ready", projects: [], bindings: [], channels: [], issues: [] };
  function issue(code: string, detail: string, warning = false) {
    report.issues.push({ severity: warning ? "warning" : "error", code, detail });
    if (!warning) report.status = "invalid";
    else if (report.status === "ready") report.status = "partial";
  }
  let input: unknown;
  try {
    input = load(await readFile(filename, "utf8"));
  } catch {
    issue("unreadable-manifest", "Cannot read the workspace file or parse YAML.");
    return report;
  }
  const parsed = manifest.safeParse(input);
  if (!parsed.success) {
    for (const error of parsed.error.issues) {
      issue("invalid-manifest", "Check " + (error.path.join(".") || "workspace") + " (" + error.code + ").");
    }
    return report;
  }

  const { id, environment, projects, bindings } = parsed.data;
  report.id = id;
  report.environment = environment;
  const members = new Map<string, Member>();
  for (const { path, ...fields } of projects) {
    const original = resolve(dirname(filename), path);
    const member: Member = { ...fields, root: original, available: false, applications: [] };
    try {
      member.root = await realpath(original);
      member.available = (await stat(member.root)).isDirectory();
      if (!member.available) issue("not-directory", fields.id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") issue("inaccessible-root", fields.id);
      else issue(fields.optional ? "optional-missing" : "required-missing", fields.id, fields.optional);
    }
    if (members.has(member.id)) issue("duplicate-id", member.id);
    members.set(member.id, member);
    for (const other of report.projects) {
      const pair = other.id + ", " + member.id;
      if (relative(other.root, member.root) === "") issue("duplicate-root", pair);
      else if (contains(other.root, member.root) || contains(member.root, other.root)) issue("overlap", pair);
    }
    report.projects.push(member);
  }
  const seen = new Set<string>();
  for (const item of bindings) {
    const env = item.environment ?? environment;
    const key = [env, item.from, item.protocol, item.client].join("/");
    if (seen.has(key)) issue("binding-conflict", key);
    seen.add(key);
    if (item.definitions && !members.has(item.definitions)) issue("unknown-project", item.definitions);
    for (const ref of [item.from, item.target]) {
      if (ref && !members.has(ref.split("/")[0])) issue("unknown-project", ref);
    }
    if (env === environment) report.bindings.push(item);
  }
  for (const item of parsed.data.channels) {
    const env = item.environment ?? environment;
    const key = [env,item.from,item.client,item.topic].join("/");
    if (seen.has(key)) issue("channel-conflict",key);
    seen.add(key);
    if (!members.has(item.from.split("/")[0])) issue("unknown-project",item.from);
    if (item.outbox && !members.has(item.outbox.from.split("/")[0])) issue("unknown-project",item.outbox.from);
    const groups = new Set<string>();
    for (const sub of item.subscribers) {
      if (groups.has(sub.group)) issue("duplicate-group",sub.group);
      groups.add(sub.group);
      if (sub.target && !members.has(sub.target.split("/")[0])) issue("unknown-project",sub.target);
      if (sub.pattern) {
        const valid = item.transport === "nats"
          ? sub.pattern.split(".").every((s,i,all) => /^[\w-]+$/.test(s) || s === "*" || (s === ">" && i === all.length - 1))
          : topic.safeParse(sub.pattern).success;
        if (!valid) issue("invalid-pattern",sub.group);
      }
    }
    if (env === environment) report.channels.push(item);
  }
  if (report.status === "invalid") return report;
  for (const project of report.projects) {
    if (!project.available) continue;
    try {
      await inspectMember(project, skip);
    } catch {
      issue("unreadable-metadata", project.id, true);
    }
  }
  const references = new Set(report.bindings.flatMap(b => [b.from, b.target]));
  for (const item of report.channels) {
    references.add(item.from);
    if (item.outbox) references.add(item.outbox.from);
    for (const sub of item.subscribers) if (sub.target) references.add(sub.target);
  }
  for (const ref of references) {
    if (!ref) continue;
    const [project, app] = ref.split("/");
    const member = members.get(project);
    if (member?.available && !member.applications.includes(app)) issue("unverified-app", ref, true);
  }
  return report;
}
