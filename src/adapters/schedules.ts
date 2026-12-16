import { Node, Project, type MethodDeclaration, type SourceFile } from "ts-morph";
import type { GraphEdge, GraphNode } from "../core/types.js";
import { staticValue } from "./nest-operations.js";

type AddNode = (node: GraphNode) => void;
type AddEdge = (from: string, to: string, type: GraphEdge["type"], metadata?: Record<string, unknown>) => void;
type Files = Map<SourceFile,string>;

export function scheduleValue(node: Node | undefined, files: Files) {
  const value = staticValue(node,files);
  if (value && (Node.isStringLiteral(value) || Node.isNoSubstitutionTemplateLiteral(value))) return value.getLiteralText();
  if (value && Node.isNumericLiteral(value)) return String(value.getLiteralValue());
  if (node && /^CronExpression\.[A-Z_0-9]+$/.test(node.getText())) return node.getText();
}

export function addSchedules(method: MethodDeclaration, methodId: string, file: string, files: Files, addNode: AddNode, addEdge: AddEdge) {
  const seen = new Set<string>();
  for (const decorator of method.getDecorators()) {
    const kind = decorator.getName();
    if (!["Cron","Interval","Timeout"].includes(kind)) continue;
    const [first, second] = decorator.getArguments();
    const expression = scheduleValue(kind !== "Cron" && second ? second : first, files);
    const options = kind === "Cron" && second ? staticValue(second, files) : undefined;
    const settings = options && Node.isObjectLiteralExpression(options) ? options : undefined;
    const zone = settings?.getProperty("timeZone");
    const timeZone = zone && Node.isPropertyAssignment(zone) ? scheduleValue(zone.getInitializer(),files) : undefined;
    const disabled = settings?.getProperty("disabled");
    const flag = disabled && Node.isPropertyAssignment(disabled) ? staticValue(disabled.getInitializer(),files)?.getText() : undefined;
    const unknown = kind === "Cron" && !!second && (!settings || settings.getProperties().some(Node.isSpreadAssignment)
      || (disabled && flag !== "true" && flag !== "false"));
    const startLine = decorator.getStartLineNumber();
    const id = "scheduled_job:" + methodId.slice("method:".length) + ":" + kind.toLowerCase() +
      (seen.has(kind) ? "@" + decorator.getStart() : "");
    seen.add(kind);
    addNode({ id, type:"scheduled_job", label:methodId.slice("method:".length).split("@")[0], name:method.getName(),
      file, sourceLocation:{ file, startLine }, framework:"nestjs-schedule", source:"ast", confidence:1,
      metadata:{ kind:kind.toLowerCase(), expression, timeZone, disabled:unknown ? undefined : flag === "true",
        stateUnknown:!!unknown, humanSchedule:expression && humanSchedule(kind,expression) } });
    addEdge("file:" + file,id,"declares");
    addEdge(id,methodId,"schedules",{ expression,timeZone,evidence:{file,startLine} });
  }
}

// Decorator-only packages may have no Nest application or dependencies.
export function standaloneSchedules(file: string, content: string, addNode: AddNode, addEdge: AddEdge) {
  const source = new Project({useInMemoryFileSystem:true}).createSourceFile(file,content);
  const files = new Map([[source,file]]);
  for (const c of source.getClasses()) for (const method of c.getMethods()) {
    if (!c.getName() || !method.getDecorators().some(d=>["Cron","Interval","Timeout"].includes(d.getName()))) continue;
    const label = c.getName() + "." + method.getName();
    const id = "method:" + label + "@" + file;
    addNode({id,type:"method",label,name:method.getName(),file,source:"ast",sourceLocation:{file,startLine:method.getStartLineNumber()}});
    addSchedules(method,id,file,files,addNode,addEdge);
  }
}

export function humanSchedule(kind: string, expression: string): string {
  if (kind === "Interval") return `Every ${durationLabel(Number(expression))}`;
  if (kind === "Timeout") return `Once, ${durationLabel(Number(expression))} after startup`;
  const aliases: Record<string, string> = {
    "* * * * *": "Every minute", "0 * * * *": "Every hour", "0 0 * * *": "Every day at 00:00",
    "0 0 * * 0": "Every Sunday at 00:00", "0 0 1 * *": "On the first day of every month",
    "CronExpression.EVERY_MINUTE": "Every minute", "CronExpression.EVERY_HOUR": "Every hour",
    "CronExpression.EVERY_DAY_AT_MIDNIGHT": "Every day at midnight",
  };
  return aliases[expression] ?? `Cron: ${expression}`;
}

function durationLabel(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) return "the configured interval";
  if (milliseconds % 86_400_000 === 0) return `${milliseconds / 86_400_000} day(s)`;
  if (milliseconds % 3_600_000 === 0) return `${milliseconds / 3_600_000} hour(s)`;
  if (milliseconds % 60_000 === 0) return `${milliseconds / 60_000} minute(s)`;
  if (milliseconds % 1_000 === 0) return `${milliseconds / 1_000} second(s)`;
  return `${milliseconds} ms`;
}
