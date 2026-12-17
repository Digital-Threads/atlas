import { grpcClientRegistrations } from "./grpc-clients.js";
import { dependencyCalls } from "./dependency-calls.js";
import type { UnresolvedCall } from "../core/request-flow.js";
import { memberExpression } from "./member-expression.js";
import { sourcePreview } from "./source-preview.js";
import { integrationReader } from "./integration-sites.js";
import { dataFields } from "./data-fields.js";
import { codeRules } from "./rules.js";
import { sequelizeEffect } from "./sequelize-effects.js";
import {decoratorUses} from "./nest-decorators.js";
import { transactionScopes } from "./transactions.js";
import { middlewareRegistrations, type Registration } from "./nest-middleware.js";
import { bootstrapHooks, globalTokens, handlerLifecycle } from "./nest-lifecycle.js";
import { prefixedTopic } from "./topic-prefix.js";
import { NEST_CONFIDENCE_THRESHOLD } from "../detector/stack-detector.js";
import { factoryClass, nestSymbols, referencedClasses, type NestSymbols } from "./nest-symbols.js";
import { testLinks } from "./test-links.js";
import { addSchedules, scheduleValue } from "./schedules.js";
import { controlFlow } from "./control-flow.js";
import { graphqlOperations, httpOperations, staticValue, strings, tsRestBody } from "./nest-operations.js";
import { graphqlBody } from "./graphql-client.js";
import { httpBoundary, httpRequest } from "./http-client.js";
import { controllerHints, generatedHandlers, grpcCalls, grpcMethodHint, grpcService, responseReads, type ServiceNames } from "./remote-calls.js";
import { discoverApplications, isTestSource, moduleScopes, type NestApplication } from "./nest-applications.js";
import { basename, relative, resolve } from "node:path";
import {
  Node,
  Project,
  SyntaxKind,
  type ClassDeclaration,
  type CallExpression,
  type Decorator,
  type FunctionDeclaration,
  type MethodDeclaration,
  type ParameterDeclaration,
  type PropertyDeclaration,
  type SourceFile,
} from "ts-morph";
import type { GraphEdge, GraphNode, GraphNodeType, MethodGap, ModuleIssue, HandlerFact } from "../core/types.js";
import type { AdapterContext, AdapterDetectionResult, AdapterResult, ArchitectureAdapter } from "./adapter.js";

const readMethods = new Set(["findUnique", "findFirst", "findMany", "count", "aggregate"]);
const writeMethods = new Set([
  "create", "createMany", "update", "updateMany", "upsert", "delete", "deleteMany",
]);
const typeOrmReadMethods = new Set(["find", "findBy", "findOne", "findOneBy", "findAndCount", "count", "countBy", "exist", "exists"]);
const typeOrmWriteMethods = new Set(["save", "insert", "update", "upsert", "delete", "remove", "softDelete", "softRemove", "recover", "restore", "clear"]);
const sequelizeReadMethods = new Set([
  "findAll", "findOne", "findByPk", "findAndCountAll", "count", "sum", "max", "min", "aggregate",
]);
const sequelizeWriteMethods = new Set([
  "create", "bulkCreate", "findOrCreate", "findCreateFind", "update", "destroy", "restore", "upsert", "increment", "decrement", "truncate",
]);

interface DrizzleTableInfo {
  variable: string;
  tableName: string;
  tableId: string;
  file: string;
  columns: Map<string, string>;
}

interface ClassInfo {
  grpcClients?: ReturnType<typeof grpcClientRegistrations>;
  name: string;
  id: string;
  type: GraphNodeType;
  file: string;
  declaration: ClassDeclaration;
  constructorTypes: Map<string, string>;
  injectionTokens: Map<string, string>;
  injectionClasses?: Map<string,string>;
  ambiguousTypes?:Set<string>;
  repositoryEntities: Map<string, string>;
  sequelizeModels: Map<string, string>;
  queueTokens: Map<string, string>;
}

interface ClassRegistry {
  lookup:NestSymbols;
  helpers: ReturnType<typeof helperIndex>;
  serviceNames: ServiceNames;
  byDeclaration: Map<ClassDeclaration, ClassInfo>;
  byName: Map<string, ClassInfo[]>;
  sourceFiles: Map<string, SourceFile>;
  fileNames: Map<SourceFile, string>;
  drizzleTables: Map<string, DrizzleTableInfo>;
  providerBindings: Map<string, ProviderBinding[]>;
  classBindings: Map<ClassDeclaration,ProviderBinding[]>;
  scopes: ReturnType<typeof moduleScopes>;
  globalHooks: Map<string,HandlerFact[]>;
  middleware: Map<string,Registration[]>;
  size: number;
}

interface ProviderBinding {
  startLine:number;
  providedClass?:ClassDeclaration;
  tokenValue?:Node;
  forwarded?:Map<string,ClassDeclaration>;
  token: string;
  implementation?: string;
  strategy: "useClass" | "useExisting" | "useFactory" | "useValue";
  dependencies: string[];
  moduleId: string;
  file: string;
}

export class NestAdapter implements ArchitectureAdapter {
  readonly name = "nestjs";

  async detect(context: AdapterContext): Promise<AdapterDetectionResult> {
    const stack = context.detectedStacks.find((item) => item.name === "nestjs");
    return { detected: Boolean(stack && stack.confidence >= NEST_CONFIDENCE_THRESHOLD), confidence: stack?.confidence ?? 0, evidence: stack?.evidence ?? [] };
  }

  async buildNodes(result: AdapterResult): Promise<GraphNode[]> { return result.nodes; }
  async buildEdges(result: AdapterResult): Promise<AdapterResult["edges"]> { return result.edges; }

  async scan(context: AdapterContext): Promise<AdapterResult> {
    const nodes = new Map<string, GraphNode>();
    const edges: AdapterResult["edges"] = [];
    const warnings: string[] = [];
    const addNode = (node: GraphNode) => nodes.set(node.id, { ...nodes.get(node.id), ...node, metadata: { ...nodes.get(node.id)?.metadata, ...node.metadata } });
    const addEdge = (from: string, to: string, type: GraphEdge["type"], metadata?: Record<string, unknown>, source: GraphEdge["source"] = "ast", confidence = 1) => {
      const relationshipKey = typeof metadata?.relationshipKey === "string" ? metadata.relationshipKey : "";
      edges.push({ from, to, type, label: relationshipKey ? `${type}#${relationshipKey}` : type, source, confidence, metadata });
    };

    const tsFiles = context.files.filter((file) => file.extension === ".ts" || file.extension === ".js");
    const tsConfig = context.files.find((file) => file.path === "tsconfig.json");
    const project = new Project(tsConfig ? {
      tsConfigFilePath: tsConfig.absolutePath,
      skipAddingFilesFromTsConfig: true,
      skipFileDependencyResolution: true,
      skipLoadingLibFiles: true,
    } : {
      skipAddingFilesFromTsConfig: true,
      skipFileDependencyResolution: true,
      skipLoadingLibFiles: true,
      compilerOptions: { allowJs: true, experimentalDecorators: true, skipLibCheck: true },
    });
    // Input paths are files, not globs (e.g. routes/[id].ts).
    for (const file of tsFiles) project.addSourceFileAtPath(file.absolutePath);
    const sourceFiles = project.getSourceFiles();
    const serviceNames:ServiceNames=new Map();
    for (const constant of context.grpcConstants ?? []) {
      const path=constant.specifier ? "package:"+constant.specifier : resolve(context.projectRoot,constant.file);
      const names=serviceNames.get(path) ?? [];
      names.push(constant);
      serviceNames.set(path,names);
    }
    const fileNames=new Map(sourceFiles.map(source => [source,relativePath(context.projectRoot,source.getFilePath())]));
    const candidates: Array<{ name: string; type: GraphNodeType; file: string; declaration: ClassDeclaration }> = [];

    for (const sourceFile of sourceFiles) {
      const file = relativePath(context.projectRoot, sourceFile.getFilePath());
      if (isTestSource(file)) continue;
      for (const declaration of sourceFile.getClasses()) {
        const name = declaration.getName();
        if (!name) continue;
        const type = classifyClass(declaration, file,fileNames);
        if (!type) continue;
        candidates.push({ name, type, file, declaration });
      }
    }


    const lookup=nestSymbols(fileNames,context.packages ?? new Set());
    const registered=new Set(candidates.map(c=>c.declaration));
    for (const {declaration:owner} of candidates) {
      for (const declaration of referencedClasses(owner,lookup)) {
        const name=declaration.getName();
        if (!name || registered.has(declaration) || declaration.getSourceFile().isDeclarationFile()) continue;
        registered.add(declaration);
        candidates.push({name,declaration,file:fileNames.get(declaration.getSourceFile())!,type:inferType(name,"provider")});
      }
    }
    const nameCounts = new Map<string, number>();
    for (const candidate of candidates) nameCounts.set(candidate.name, (nameCounts.get(candidate.name) ?? 0) + 1);
    const classes: ClassRegistry = {
      serviceNames,
      byDeclaration: new Map(),
      byName: new Map(),
      fileNames, lookup, helpers:helperIndex(fileNames),
      sourceFiles: new Map(sourceFiles.map((sourceFile) => [relativePath(context.projectRoot, sourceFile.getFilePath()), sourceFile])),
      drizzleTables: new Map(),
      providerBindings: new Map(),
      classBindings:new Map(),
      scopes: moduleScopes([], []), globalHooks:new Map(), middleware:new Map(),
      size: candidates.length,
    };
    for (const candidate of candidates) {
        const { name, type, file, declaration } = candidate;
        const id = nameCounts.get(name) === 1 ? `${type}:${name}` : `${type}:${name}@${file}`;
        const constructor=getConstructorInfo(declaration);
        const info: ClassInfo = { name, id, type, file, declaration, ...constructor };
        classes.byDeclaration.set(declaration, info);
        const named = classes.byName.get(name) ?? [];
        named.push(info);
        classes.byName.set(name, named);
        addNode(classNode(info));
        addEdge(`file:${file}`, id, "declares");
    }

    await parsePrisma(context, addNode, addEdge);
    classes.drizzleTables = parseDrizzleSchemas(sourceFiles.filter(file =>
      !isTestSource(relativePath(context.projectRoot, file.getFilePath()))), context.projectRoot, addNode, addEdge);
    classes.providerBindings = collectProviderBindings(classes);

    for (const info of classes.byDeclaration.values()) {
      if (info.type === "module") {
        const issues:ModuleIssue[]=[];
        parseModule(info, classes, addNode, addEdge, issues);
        const configure=info.declaration.getMethod("configure");
        if (configure) {
          const rules=middlewareRegistrations(configure,info.file,classMethodId(info,"configure"),name=>{
            const target=ensureClass(name,classes,info.file,addNode,"middleware");
            addEdge(info.id,target.id,"uses",{via:"MiddlewareConsumer.apply"});
          },node=>issues.push({file:info.file,field:"middleware",reason:"dynamic",line:node.getStartLineNumber()}));
          if (rules.length) classes.middleware.set(info.id,rules);
        }
        nodes.get(info.id)!.metadata!.moduleIssues=issues;
      }
    }
    const modules=new Map([...classes.byDeclaration.values()].filter(c=>c.type==="module").map(c=>[c.id,c]));
    const checked=new Set<string>();
    for (const edge of edges) {
      const name=edge.metadata?.dynamicMethod;
      const target=modules.get(edge.to);
      if (edge.type!=="imports" || typeof name!=="string" || !target || checked.has(edge.to+"#"+name)) continue;
      checked.add(edge.to+"#"+name);
      const issues=nodes.get(target.id)!.metadata!.moduleIssues as ModuleIssue[];
      const method=target.declaration.getStaticMethod(name);
      const body=method?.getBody();
      const first=Node.isBlock(body) && body.getStatements().length===1 ? body.getStatements()[0] : undefined;
      const value=Node.isReturnStatement(first) ? staticValue(first.getExpression(),classes.fileNames) : undefined;
      const fields=Node.isObjectLiteralExpression(value) ? moduleFields(value,classes) : undefined;
      const self=fields?.get("module");
      const ref=self && !self.uncertain && moduleField(self.node);
      if (ref && Node.isIdentifier(ref) && classes.lookup(ref.getSourceFile(),ref.getText())?.declaration===target.declaration) {
        parseModule(target,classes,addNode,addEdge,issues,value);
      } else if(method) issues.push({field:"module",reason:"dynamic",name,line:method.getStartLineNumber(),file:target.file});
    }
    const bootstrapRoots=new Map<string,string[]>();
    const applications = discoverApplications(classes.sourceFiles, (name, file) => {
      const root = resolveClass(name, classes, file);
      return root?.type === "module" ? root.id : undefined;
    },(id,call)=>{
      classes.globalHooks.set(id,bootstrapHooks(call,classes.fileNames));
      bootstrapRoots.set(id,bootstrapImports(call.getArguments()[0],classes));
    });
    const implementations: [string,string][] = [];
    for (const group of classes.providerBindings.values()) {
      for (const b of group) {
        if (b.strategy!=="useClass" || !b.implementation || group.some(other=>other!==b && other.moduleId===b.moduleId)) continue;
        const source = classes.sourceFiles.get(b.file);
        const declaration = source && classes.lookup(source,b.implementation)?.declaration;
        const target = declaration && classes.byDeclaration.get(declaration);
        if (target) implementations.push([b.moduleId,target.id]);
      }
    }
    classes.scopes = moduleScopes(applications, edges, bootstrapRoots, implementations);
    for (const owner of modules.values()) {
      const entries=owner.grpcClients;
      const owners=classes.scopes.applications.get(owner.id);
      if(!entries?.length || !owners?.length)continue;
      nodes.get(owner.id)!.metadata!.grpcClients=owners.flatMap(a=>entries.map(c=>({...c,app:a.bindingName??a.name})));
    }
    for (const [token,kind] of globalTokens) {
      for (const binding of classes.providerBindings.get(token) ?? []) {
        for (const app of classes.scopes.applications.get(binding.moduleId) ?? []) {
          classes.globalHooks.get(app.id)?.push({kind,scope:"application",file:binding.file,
            name:binding.implementation,line:binding.startLine});
        }
      }
    }
    for (const sourceFile of sourceFiles) {
      const file = relativePath(context.projectRoot, sourceFile.getFilePath());
      parseImports(sourceFile, context.projectRoot, classes.sourceFiles, addNode, addEdge);
      if (isTestSource(file)) {
        parseTest(sourceFile, file, classes, addNode, addEdge, warnings);
        continue;
      }
      parseFunctions(sourceFile, file, classes.helpers, addNode, addEdge);
      parseBootstrapGlobals(sourceFile, file, classes, addNode, addEdge);
      for (const declaration of sourceFile.getClasses()) {
        const info = classes.byDeclaration.get(declaration);
        if (!info) continue;
        parseClass(info, classes, addNode, addEdge);
      }
    }

    await Promise.all([
      parseEnvironmentFiles(context, addNode, addEdge),
      parsePackageJson(context, addNode, addEdge),
    ]);

    if (!classes.size) warnings.push("NestJS was detected, but no supported decorated classes were found.");
    return { nodes: [...nodes.values()], edges, warnings };
  }
}

function classifyClass(declaration: ClassDeclaration, file: string,files:ClassRegistry["fileNames"]): GraphNodeType | null {
  const name = declaration.getName() ?? "";
  const decorators = new Set(decoratorUses(declaration,files).map(item=>item.name));
  const normalizedFile = file.replaceAll("\\", "/").toLowerCase();
  if (decorators.has("Module")) return "module";
  if (decorators.has("Processor")) return "processor";
  if (["CommandHandler", "QueryHandler", "EventsHandler"].some((name) => decorators.has(name))) return "provider";
  if (decorators.has("Controller")) return "controller";
  if (decorators.has("Resolver")) return "provider";
  if (decorators.has("Entity")) return "entity";
  if (decorators.has("Table")) return "entity";
  if (/use-?case$/i.test(name) || normalizedFile.includes("/use-cases/") ||
      (/(?:^|\/)application\//.test(normalizedFile) && !name.endsWith("Service") &&
       !declaration.isAbstract() && declaration.getMethod("execute")?.getBody())) return "use_case";
  if (decorators.has("Injectable") && name.endsWith("Service")) return "service";
  const infrastructureFile = normalizedFile.includes("/infra/") || normalizedFile.includes("/infrastructure/") || normalizedFile.includes("/adapters/");
  if (/(?:Adapter|ClientAdapter)$/i.test(name)
    || (infrastructureFile && decorators.has("Injectable"))) return "adapter";
  const portFile = /\/(?:ports?|application\/ports)(?:\/|\.)/.test(normalizedFile);
  if (/(?:Port|Gateway)$/i.test(name)
    || (portFile && (declaration.isAbstract() || /Repository$/i.test(name)))) return "port";
  if (name.endsWith("Dto") || file.includes(".dto.")) return "dto";
  if (name.endsWith("Guard") || file.includes(".guard.")) return "guard";
  if (name.endsWith("Pipe") || file.includes(".pipe.")) return "pipe";
  if (name.endsWith("Interceptor") || file.includes(".interceptor.")) return "interceptor";
  if (name.endsWith("Middleware") || file.includes(".middleware.")) return "middleware";
  if (decorators.has("Injectable")) {
    if (file.includes(".service.")) return "service";
    if (name.endsWith("Repository") || file.includes(".repository.")) return "repository";
    return "provider";
  }
  if (declaration.getMethods().some(m=>m.getDecorators().some(d=>["Cron","Interval","Timeout"].includes(d.getName())))) return "provider";
  return null;
}

function classNode(info: ClassInfo): GraphNode {
  const methods = info.declaration.getMethods().map((method) => method.getName());
  return {
    id: info.id,
    type: info.type,
    label: info.name,
    name: info.name,
    file: info.file,
    language: "typescript",
    framework: "nestjs",
    confidence: 1,
    source: "ast",
    sourceLocation: location(info.file, info.declaration),
    metadata: {
      decorators: info.declaration.getDecorators().map((item) => item.getName()),
      methods,
      ...(info.type === "service" ? { injectedParameters: [...info.constructorTypes.keys()] } : {}),
      ...(info.type === "dto" ? { fields: dtoFields(info.declaration) } : {}),
      sourcePreview: sourcePreview(info.declaration),
    },
  };
}

function parseClass(
  info: ClassInfo,
  classes: ClassRegistry,
  addNode: (node: GraphNode) => void,
  addEdge: EdgeAdder,
) {
  parseHexagonalRelations(info, classes, addEdge);
  parseTypeOrm(info, classes, addNode, addEdge);
  parseSequelize(info, classes, addNode, addEdge);
  parseAsyncClass(info, addNode, addEdge);
  parseCqrsHandler(info, addNode, addEdge);

  for (const [parameter, typeName] of info.constructorTypes) {
    const queueName = info.queueTokens.get(parameter);
    if (queueName) {
      const queueId = addQueueNode(queueName, info.file, addNode);
      addEdge(info.id, queueId, "uses", { via: "InjectQueue", parameter });
      continue;
    }
    const injectionToken = info.injectionTokens.get(parameter);
    if (injectionToken) {
      const bindings = localBindings(info, injectionToken, classes);
      const providerId = addProviderToken(injectionToken, info.file, addNode,
        tokenId(injectionToken, classes, bindings.length === 1 ? bindings[0].moduleId : info.id));
      addEdge(info.id, providerId, "injects", {
        via: "Inject", parameter, token: injectionToken,
        evidence: nodeEvidence(info.declaration, info.file, "nestjs.inject-token", `@Inject(${injectionToken})`),
      });
      const {binding:chosen}=methodProvider(info,typeName,parameter,classes);
      if (chosen?.implementation) {
        const binding=chosen;
        const implementation = dependency(chosen.implementation,binding.file,classes,addNode).target;
        addEdge(providerId, implementation.id, "references", {
          providerStrategy: binding.strategy, module: binding.moduleId,
          evidence: { rule: "nestjs.provider-binding", file: binding.file },
        });
        addEdge(info.id, implementation.id, "injects", {
          via: "provider_token", parameter, token: injectionToken, providerStrategy: binding.strategy,
          evidence: nodeEvidence(info.declaration, info.file, "nestjs.resolved-provider-token"),
        }, "ast", 1);
      }
    }
    if (isMessageClient(parameter, typeName, info)) {
      const transport = messageTransport(parameter, typeName, info) ?? "nest-microservice";
      const brokerId = addMessageBroker(transport, addNode);
      addEdge(info.id, brokerId, "uses", { via: "constructor", parameter, clientType: typeName, transport, evidence: nodeEvidence(info.declaration, info.file, "messaging.client-injection") });
    }
    if (injectionToken === typeName) continue;
    if (!injectionToken) {
      const {binding}=methodProvider(info,typeName,parameter,classes);
      if (binding?.implementation) {
        const resolved=dependency(binding.implementation,binding.file,classes,addNode);
        if (!resolved.gap) addEdge(info.id,resolved.target.id,"injects",{
          via:"provider_token",parameter,token:binding.token,providerStrategy:binding.strategy,
          evidence:{rule:"nestjs.class-provider",file:binding.file,startLine:binding.startLine},
        });
      }
    }
    const target = info.repositoryEntities.has(parameter)
      ? placeholder(typeName,classes,info.file,addNode,"repository")
      : dependency(typeName,info.file,classes,addNode).target;
    addEdge(info.id, target.id, "injects", { via: "constructor", parameter, token: injectionToken, repositoryEntity: info.repositoryEntities.get(parameter), evidence: nodeEvidence(info.declaration, info.file, "nestjs.constructor-injection") });
  }

  const integrations=integrationReader(info.declaration);
  const generated=generatedHandlers(info.declaration,classes.serviceNames);
  const hints=info.type==="controller" ? controllerHints(info.declaration) : [];
  for (const method of info.declaration.getMethods()) {
    const methodId = classMethodId(info, method.getName());
    const member = methodNode(info, method);
    const sites=integrations(method);
    if(sites)member.metadata={...member.metadata,integrations:sites};
    const grpc = decoratorUses(method,classes.fileNames).find(d=>d.name==="GrpcMethod");
    const registered=!grpc ? generated?.(method.getName()) : undefined;
    const args = grpc?.args;
    const service = registered ? registered.binding : grpc && !args?.length ? {service:info.name,declaration:undefined} : grpcService(args?.[0],classes.fileNames,classes.serviceNames);
    const operations = (args || registered) && (!args || args.length<2 ? [method.getName().replace(/^./,c=>c.toUpperCase())] : strings(args[1], classes.fileNames));
    if(info.type==="controller" && !registered && method.getBody() && !method.isStatic() &&
        !method.hasModifier(SyntaxKind.PrivateKeyword) && !method.hasModifier(SyntaxKind.ProtectedKeyword)){
      const explicit=grpc && operations?.length===1 ?
        grpcMethodHint(grpc.decorator.getCallExpression()?.getExpression(),args?.[0],operations[0]) : undefined;
      const grpcImports=grpc ? (explicit ? [explicit] : []) : hints;
      if(grpcImports.length)member.metadata={...member.metadata,grpcImports,
        grpcListeners:classes.scopes.applications.get(info.id)?.flatMap(a=>
          (a.grpcPackages??[]).map(pkg=>({pkg,file:a.file,app:a.bindingName??a.name,line:a.line}))) };
    }
    const scopes = classes.scopes.applications.get(info.id);
    const apps = scopes?.map(a=>a.name);
    const bindingApps = scopes?.some(a=>a.bindingName) ? scopes.map(a=>a.bindingName ?? a.name) : undefined;
    const background=grpc || registered || (method.getName()==="process" && info.declaration.getDecorator("Processor")) ||
      decoratorUses(method,classes.fileNames).some(d=>["Cron","Interval","Timeout","Process","OnEvent","EventPattern","MessagePattern","RabbitSubscribe","RabbitRPC"].includes(d.name));
    if (apps || background) addNode({ ...member, metadata: { ...member.metadata, apps, bindingApps,
      ...(background ? {handlerLifecycle:handlerLifecycle(method,info.file,[],classes.fileNames)} : {}),
      ...(service && operations?.length === 1 ? {
        serviceDeclaration:service.declaration,
        grpcListeners:scopes?.flatMap(a=>a.grpcPackages?.map(pkg=>({pkg,file:a.file,app:a.bindingName??a.name,line:a.line})) ?? []),
        grpc: { service: service.service, rpc: operations[0], line: (registered ?? grpc)!.decorator.getStartLineNumber() }
      } : {}) } });
    else addNode(member);
    addEdge(info.id, methodId, "has_method");
    for (const app of scopes ?? [undefined]) {
      parseRoute(info, method, methodId, app, classes, addNode, addEdge);
    }
    addSchedules(method,methodId,info.file,classes.fileNames,addNode,addEdge);
    parseAsyncConsumer(info, method, methodId, addNode, addEdge, classes.fileNames);
    parseCqrsCalls(info, method, methodId, addNode, addEdge);
    const unresolvedCalls:UnresolvedCall[]=[];
    parseMethodRelations(info, method, methodId, classes, addNode, addEdge, unresolvedCalls);
    if (unresolvedCalls.length) addNode({id:member.id,label:member.label,type:member.type,metadata:{unresolvedCalls}});
    parseAppliedDecorators(method.getDecorators(), methodId, classes, info.file, addNode, addEdge);
  }
  parseAppliedDecorators(info.declaration.getDecorators(), info.id, classes, info.file, addNode, addEdge);
}

function parseHexagonalRelations(info: ClassInfo, classes: ClassRegistry, addEdge: EdgeAdder) {
  const heritage = [
    ...(info.declaration.getExtends() ? [info.declaration.getExtends()!] : []),
    ...info.declaration.getImplements(),
  ];
  for (const item of heritage) {
    const name = item.getExpression().getText().split(".").at(-1);
    if (!name) continue;
    const target = resolveClass(name, classes, info.file);
    if (target?.type === "port") addEdge(info.id, target.id, "implements", { via: item.getText() });
  }
}

// Only unfold constant arrays from files already included in the scan.
// A spread may reference a shared list or even form a cycle.
type ModuleEntry = { element: Node; conditional: boolean };
type IssueReporter = (node:Node,reason:ModuleIssue["reason"],name?:string)=>void;

function moduleElements(node: Node | undefined, classes: ClassRegistry, report?:IssueReporter,
  conditional = false, stack = new Set<Node>(), seen = new Map<Node,boolean>()): ModuleEntry[] {
  if (!node) return [];
  const value=staticValue(node,classes.fileNames);
  if (!value || stack.size>=64 || stack.has(value)) {
    report?.(node,value ? "cycle" : "unresolved",Node.isIdentifier(node) ? node.getText() : undefined);
    return [];
  }
  // Shared lists can be spread many times. Revisit a conditional list once
  // when an unconditional registration provides stronger evidence.
  if (seen.has(value) && (conditional || !seen.get(value))) return [];
  seen.set(value,conditional);
  const path = new Set(stack).add(value);
  if (Node.isConditionalExpression(value)) {
    return [value.getWhenTrue(),value.getWhenFalse()].flatMap(branch=>moduleElements(branch,classes,report,true,path,seen));
  }
  if (!Node.isArrayLiteralExpression(value)) {
    report?.(value,"dynamic");
    return [];
  }
  return value.getElements().flatMap(element=>{
    if (Node.isSpreadElement(element)) return moduleElements(element.getExpression(),classes,report,conditional,path,seen);
    const entry=staticValue(element,classes.fileNames) ?? element;
    if (Node.isConditionalExpression(entry)) {
      return [entry.getWhenTrue(),entry.getWhenFalse()].map(branch=>({element:branch,conditional:true}));
    }
    return [{element:entry,conditional}];
  });
}

function moduleField(property:Node) {
  return Node.isPropertyAssignment(property) ? property.getInitializer() :
    Node.isShorthandPropertyAssignment(property) ? property.getNameNode() : undefined;
}

// Object spreads follow source order. An unknown later spread may replace
// any earlier field, so earlier lists become possible registrations only.
function moduleFields(object:Node,classes:ClassRegistry,report?:IssueReporter) {
  const fields=new Map<string,{node:Node;uncertain:boolean}>();
  const stack=new Set<Node>();
  function expand(node:Node) {
    const value=staticValue(node,classes.fileNames);
    if(!Node.isObjectLiteralExpression(value) || stack.has(value) || stack.size>=64) {
      report?.(node,value && stack.has(value) ? "cycle" : "dynamic");
      for(const field of fields.values()) field.uncertain=true;
      return;
    }
    stack.add(value);
    for(const prop of value.getProperties()) {
      if(Node.isSpreadAssignment(prop)) expand(prop.getExpression());
      else if(Node.isPropertyAssignment(prop) || Node.isShorthandPropertyAssignment(prop)) {
        const key=prop.getNameNode();
        if(Node.isComputedPropertyName(key)) {
          report?.(key,"dynamic");
          for(const field of fields.values()) field.uncertain=true;
        } else fields.set(Node.isStringLiteral(key)?key.getLiteralText():key.getText(),{node:prop,uncertain:false});
      }
    }
    stack.delete(value);
  }
  expand(object);
  return fields;
}

// The same root module can expose different imports from forApi() and
// forWorker(). Keep these additional roots local to the selected bootstrap.
function bootstrapImports(entry:Node|undefined,classes:ClassRegistry) {
  if(!Node.isCallExpression(entry))return [];
  const method=entry.getExpression();
  if(!Node.isPropertyAccessExpression(method) || !Node.isIdentifier(method.getExpression()))return [];
  const cls=classes.lookup(entry.getSourceFile(),method.getExpression().getText())?.declaration;
  const factory=cls?.getStaticMethod(method.getName());
  const body=factory?.getBody();
  if(!factory || factory.getParameters().length || !Node.isBlock(body) || body.getStatements().length!==1)return [];
  const statement=body.getStatements()[0];
  if(!Node.isReturnStatement(statement))return [];
  const fields=moduleFields(statement.getExpression()??statement,classes);
  const self=fields.get("module");
  const ref=self && !self.uncertain ? moduleField(self.node) : undefined;
  if(!Node.isIdentifier(ref) || classes.lookup(ref.getSourceFile(),ref.getText())?.declaration!==cls)return [];
  const result:string[]=[];
  for(const key of ["imports","controllers","providers"]) {
    const field=fields.get(key);
    if(!field || field.uncertain)continue;
    for(const {element,conditional} of moduleElements(moduleField(field.node),classes)) {
      if(conditional || !Node.isIdentifier(element))continue;
      const decl=classes.lookup(element.getSourceFile(),element.getText())?.declaration;
      const info=decl && classes.byDeclaration.get(decl);
      if(info && (key!=="imports" || info.type==="module"))result.push(info.id);
    }
  }
  return result;
}

function parseModule(info:ClassInfo, classes:ClassRegistry, addNode:NodeAdder, addEdge:EdgeAdder, issues:ModuleIssue[], dynamic?:Node) {
  const decorator=decoratorUses(info.declaration,classes.fileNames).find(d=>d.name==="Module");
  if (!decorator) return;
  const record=(field:ModuleIssue["field"]):IssueReporter=>(node,reason,name)=>{
    issues.push({field,reason,name,line:node.getStartLineNumber(),file:classes.fileNames.get(node.getSourceFile()) ?? info.file});
  };
  const argument=dynamic ?? staticValue(decorator.args[0],classes.fileNames);
  if (!Node.isObjectLiteralExpression(argument)) {
    record("module")(decorator.decorator,"dynamic");
    return;
  }
  const fields=moduleFields(argument,classes,record("module"));
  const mappings = [
    ["imports", "imports"], ["controllers", "contains"], ["providers", "provides"], ["exports", "exports"],
  ] as const;
  for (const [propertyName, edgeType] of mappings) {
    const field=fields.get(propertyName);
    const property=field?.node;
    if (!property) continue;
    const report=record(propertyName);
    const initializer=moduleField(property);
    if (!initializer) report(property,"dynamic");
    for (const {element, conditional} of moduleElements(initializer,classes,report,!!dynamic || field?.uncertain)) {
      // A runtime switch is evidence of a possible registration only. Do not
      // infer application ownership, active injection bindings or imports from it.
      if (conditional) {
        const implementation=Node.isObjectLiteralExpression(element) &&
          (element.getProperty("useClass") ?? element.getProperty("useExisting") ?? element.getProperty("useFactory"));
        const init=implementation && Node.isPropertyAssignment(implementation) && implementation.getInitializer();
        const name=Node.isIdentifier(element) ? element.getText() : !init ? undefined :
          implementation && implementation.getName()==="useFactory" ? factoryClass(init,classes.lookup) :
          Node.isIdentifier(init) ? init.getText() : undefined;
        report(element,"conditional",name);
        if (!name) report(element,"dynamic");
        else {
          const file = classes.fileNames.get(element.getSourceFile()) ?? info.file;
          const hit=classes.lookup(element.getSourceFile(),name);
          const target=hit?.declaration && classes.byDeclaration.get(hit.declaration);
          if (!target) report(element,hit?.gap?.kind==="ambiguous"?"ambiguous":"unresolved",name);
          else if (propertyName==="controllers" || propertyName==="providers") addEdge(info.id, target.id, "references", {
            conditional: true, moduleProperty: propertyName,
            evidence: nodeEvidence(element, file, "nestjs.conditional-registration"),
          });
        }
        continue;
      }
      if(propertyName==="imports"){
        const clients=grpcClientRegistrations(element,classes.fileNames);
        if(clients.length)(info.grpcClients??=[]).push(...clients);
      }
      const origin=classes.fileNames.get(element.getSourceFile()) ?? info.file;
      if (propertyName === "imports" && Node.isCallExpression(element) && element.getExpression().getText().endsWith("SequelizeModule.forFeature")) {
        const models = element.getArguments()[0];
        if (models && Node.isArrayLiteralExpression(models)) {
          for (const model of models.getElements()) {
            const modelName = model.getText().match(/[A-Z][A-Za-z0-9_$]*/)?.[0];
            if (!modelName) continue;
            const target = ensureClass(modelName, classes, info.file, addNode, "entity");
            addEdge(info.id, target.id, "uses", { moduleProperty: propertyName, via: "SequelizeModule.forFeature" });
          }
        }
      }
      if (Node.isObjectLiteralExpression(element)) {
        const provide = element.getProperty("provide");
        if (!provide || !Node.isPropertyAssignment(provide)) { report(element,"dynamic"); continue; }
        const token = expressionValue(provide.getInitializer()) || "provider";
        const providerId = tokenId(token, classes, info.id);
        const strategy = (["useClass", "useExisting", "useFactory", "useValue"] as const)
          .find((key) => Boolean(element.getProperty(key))) ?? "useValue";
        if (strategy==="useFactory") {
          const factory=element.getProperty("useFactory");
          const name=Node.isPropertyAssignment(factory) && factoryClass(factory.getInitializer(),classes.lookup);
          const declaration=name && classes.lookup(element.getSourceFile(),name)?.declaration;
          const target=declaration && classes.byDeclaration.get(declaration);
          if(!target || !Node.isPropertyAssignment(factory)) report(element,"factory");
          else addEdge(providerId,target.id,"references",{providerStrategy:strategy,
            evidence:nodeEvidence(factory,origin,"nestjs.factory-implementation")});
        }
        addNode({ id: providerId, type: "provider", label: token, name: token, file: origin, framework: "nestjs", source: "config", confidence: 1, metadata: {
          customProvider: true, providerStrategy: strategy,
          factory: strategy === "useFactory",
          configuredValue: strategy === "useValue",
        } });
        addEdge(info.id, providerId, edgeType, { moduleProperty: propertyName, customProvider: true, providerStrategy: strategy, evidence: nodeEvidence(element, origin, "nestjs.module-provider") });
        for (const key of ["useClass", "useExisting"]) {
          const implementation = element.getProperty(key);
          if (!implementation || !Node.isPropertyAssignment(implementation)) continue;
          const reference=implementation.getInitializer();
          if (!Node.isIdentifier(reference)) { report(implementation,"dynamic"); continue; }
          const name=reference.getText();
          const match=classes.lookup(reference.getSourceFile(),name);
          const resolved=match?.declaration && classes.byDeclaration.get(match.declaration);
          if (!resolved) {
            const reason=match?.gap?.kind;
            report(reference,reason==="external" || reason==="ambiguous" ? reason :
              (classes.byName.get(name)?.length ?? 0)>1 ? "ambiguous" : "unresolved",name);
          }
          const target=resolved ?? placeholder(name,classes,origin,addNode,"provider");
          addEdge(providerId, target.id, "references", { providerStrategy: key, evidence: nodeEvidence(implementation, origin, "nestjs.provider-implementation") });
        }
        const inject = element.getProperty("inject");
        if (inject && Node.isPropertyAssignment(inject)) {
          const initializer = inject.getInitializer();
          if (initializer && Node.isArrayLiteralExpression(initializer)) {
            for (const dependency of initializer.getElements()) {
              const dependencyToken = expressionValue(dependency);
              if (!dependencyToken) continue;
              const dependencyId = addProviderToken(dependencyToken, info.file, addNode, tokenId(dependencyToken, classes, info.id));
              addEdge(providerId, dependencyId, "injects", {
                via: "factory_inject", token: dependencyToken,
                evidence: nodeEvidence(dependency, origin, "nestjs.factory-dependency"),
              });
            }
          }
        }
        continue;
      }
      let ref=element;
      let dynamicMethod:string|undefined;
      let forwardRef=false;
      if (Node.isCallExpression(ref)) {
        const callee=ref.getExpression();
        const first=ref.getArguments()[0];
        if (callee.getText()==="forwardRef" && Node.isArrowFunction(first)) {
          ref=first.getBody();
          forwardRef=true;
        } else if (propertyName==="imports" && Node.isPropertyAccessExpression(callee)) {
          dynamicMethod=callee.getName();
          ref=callee.getExpression();
        }
      }
      if (!Node.isIdentifier(ref)) { report(element,"dynamic"); continue; }
      const targetName=ref.getText();
      const match=classes.lookup(ref.getSourceFile(),targetName);
      const resolved=match?.declaration && classes.byDeclaration.get(match.declaration);
      if (!resolved && !match && (classes.byName.get(targetName)?.length ?? 0)>1) {
        report(element,"ambiguous",targetName);
        continue;
      }
      const target=resolved ?? placeholder(targetName,classes,origin,addNode,propertyName==="imports" ? "module" : "provider");
      if (!resolved) {
        const kind=match?.gap?.kind;
        report(element,kind==="external" || kind==="ambiguous" ? kind : "unresolved",targetName);
      } else if (dynamicMethod) report(element,"dynamic",targetName);
      addEdge(info.id, target.id, edgeType, {
        moduleProperty: propertyName,
        ...(dynamicMethod ? { dynamicModule: true, dynamicMethod } : {}),
        ...(forwardRef ? { forwardRef: true } : {}),
        evidence: nodeEvidence(element, origin, dynamicMethod ? "nestjs.dynamic-module" : forwardRef ? "nestjs.forward-ref" : "nestjs.module-metadata"),
      });
    }
  }
}

// A class returned by useFactory may have its own ID (for example a use
// case). Only inherit a binding when we can follow that constructor argument
// through the factory parameter to the matching entry in inject.
function forwardedInputs(factory:Node|undefined,inject:Node|undefined,owner:ClassDeclaration,lookup:NestSymbols) {
  if (!(Node.isArrowFunction(factory) || Node.isFunctionExpression(factory)) || !Node.isArrayLiteralExpression(inject)) return;
  const body=factory.getBody();
  const statement=Node.isBlock(body) && body.getStatements().length===1 ? body.getStatements()[0] : undefined;
  const result=Node.isReturnStatement(statement) ? statement.getExpression() : body;
  if (!Node.isNewExpression(result) || !Node.isIdentifier(result.getExpression()) ||
      lookup(result.getSourceFile(),result.getExpression().getText())?.declaration!==owner) return;
  const tokens=inject.getElements(), args=result.getArguments(), params=factory.getParameters();
  if (tokens.some(Node.isSpreadElement) || args.some(Node.isSpreadElement)) return;
  const names=owner.getConstructors().find(c=>c.getBody())?.getParameters();
  const inputs=new Map<string,ClassDeclaration>();
  args.forEach((arg,i)=>{
    const name=names?.[i]?.getName();
    if (!name || !Node.isIdentifier(arg)) return;
    const index=params.findIndex(p=>p===arg.getSymbol()?.getDeclarations()[0]);
    const token=tokens[index];
    if (!Node.isIdentifier(token) || params[index].isRestParameter() || params[index].getInitializer()) return;
    const declaration=lookup(token.getSourceFile(),token.getText())?.declaration;
    if (declaration) inputs.set(name,declaration);
  });
  return inputs;
}

function collectProviderBindings(classes: ClassRegistry): Map<string, ProviderBinding[]> {
  const bindings = new Map<string, ProviderBinding[]>();
  for (const info of classes.byDeclaration.values()) {
    const decorator=decoratorUses(info.declaration,classes.fileNames).find(d=>d.name==="Module");
    const argument=staticValue(decorator?.args[0],classes.fileNames);
    if (!Node.isObjectLiteralExpression(argument)) continue;
    const field=moduleFields(argument,classes).get("providers");
    const providers=!field?.uncertain && field?.node;
    if (!providers) continue;
    const initializer=moduleField(providers);
    for (const {element, conditional} of moduleElements(initializer,classes)) {
      if (conditional) continue;
      if (!Node.isObjectLiteralExpression(element)) continue;
      const provide = element.getProperty("provide");
      if (!provide || !Node.isPropertyAssignment(provide)) continue;
      const token = expressionValue(provide.getInitializer());
      if (!token) continue;
      const strategy = (["useClass", "useExisting", "useFactory", "useValue"] as const)
        .find((key) => Boolean(element.getProperty(key))) ?? "useValue";
      const implementationProperty = strategy === "useClass" || strategy === "useExisting" ? element.getProperty(strategy) : undefined;
      const ref=implementationProperty && Node.isPropertyAssignment(implementationProperty)
        ? implementationProperty.getInitializer() : undefined;
      const factory=element.getProperty("useFactory");
      const implementation=Node.isIdentifier(ref) ? ref.getText() : strategy==="useFactory" && Node.isPropertyAssignment(factory)
        ? factoryClass(factory.getInitializer(),classes.lookup) : undefined;
      const name=provide.getInitializer();
      const providedClass=Node.isIdentifier(name) ? classes.lookup(name.getSourceFile(),name.getText())?.declaration : undefined;
      const inject = element.getProperty("inject");
      const injectInitializer = inject && Node.isPropertyAssignment(inject) ? inject.getInitializer() : undefined;
      const dependencies = injectInitializer && Node.isArrayLiteralExpression(injectInitializer)
        ? injectInitializer.getElements().map((item) => expressionValue(item)).filter(Boolean)
        : [];
      const current = bindings.get(token) ?? [];
      const forwarded=providedClass && implementation && strategy==="useFactory" && Node.isPropertyAssignment(factory)
        ? forwardedInputs(factory.getInitializer(),injectInitializer,providedClass,classes.lookup) : undefined;
      const tokenValue=Node.isIdentifier(name) && !providedClass ? staticValue(name,classes.fileNames) : undefined;
      const binding={token,implementation,strategy,dependencies,providedClass,tokenValue,forwarded,moduleId:info.id,
        file:classes.fileNames.get(element.getSourceFile()) ?? info.file,startLine:provide.getStartLineNumber()};
      current.push(binding);
      if (providedClass) {
        const entries=classes.classBindings.get(providedClass) ?? [];
        entries.push(binding);
        classes.classBindings.set(providedClass,entries);
      }
      bindings.set(token, current);
    }
  }
  return bindings;
}

function parseRoute(info: ClassInfo, method: MethodDeclaration, methodId: string, app: NestApplication | undefined, classes: ClassRegistry, addNode: NodeAdder, addEdge: EdgeAdder) {
  const qualifier = classes.scopes.multiple && app ? "@" + encodeURIComponent(app.id) : "";
  if (info.declaration.getDecorator("Resolver")) {
    for (const { operation, name, decorator } of graphqlOperations(method, classes.fileNames)) {
      const id = "graphql_operation:" + operation + ":" + name + qualifier;
      addNode({ id, type: "graphql_operation", name, label: operation + " " + name,
        file: info.file, framework: "graphql", language: "typescript", confidence: 1, source: "ast",
        sourceLocation: location(info.file, decorator), metadata: { operation, field: name, app, resolver: info.name } });
      addEdge(id, methodId, "handles", { evidence: nodeEvidence(decorator, info.file, "graphql.resolver") });
    }
  }
  if (info.type !== "controller") return;
  for (const operation of httpOperations(method, classes.fileNames, app?.prefix ?? "")) {
    const { decorator, path, verb, versions, hosts, unknownConstraint, contractSource, isContract } = operation;
    const scope = versions.length || hosts.length || unknownConstraint
      ? "?" + encodeURIComponent(JSON.stringify([versions, hosts, unknownConstraint ? methodId : ""])) : "";
    const id = (path ? "route:" + verb + ":" + path + scope : "unresolved_operation:" + methodId) + qualifier;
    const label = path ? verb + " " + path : (verb ?? "HTTP") + " " + info.name + "." + method.getName();
    addNode({ id, label, name: label, type: path ? "route" : "unresolved_operation",
      file: info.file, framework: isContract ? "ts-rest" : "nestjs", language: "typescript", confidence: 1, source: "ast",
      sourceLocation: location(info.file, method),
      metadata: { method: verb, httpMethod: verb, path, controller: info.name, handler: method.getName(), app,
        versions, hosts, unknownConstraint, contractSource, contractRef: operation.contractRef, addressUnknown: !path },
    });
    const settings=app ? [...(classes.globalHooks.get(app.id) ?? [])] : [];
    for (const [moduleId,rules] of classes.middleware) {
      const reachable=app ? classes.scopes.applications.get(moduleId)?.includes(app) :
        classes.scopes.owners.get(info.id)?.has(moduleId);
      if (!reachable || !path || !verb || app?.prefixUnknown) continue;
      for (const {fact,routes} of rules) {
        if (routes.some(rule=>(rule.verb==="ALL" || rule.verb===verb) &&
          (("/"+(app?.prefix ?? "")+rule.path).replace(/\/+/g,"/").replace(/\/$/,"") || "/")===path)) settings.push(fact);
      }
    }
    addEdge(id, methodId, "handles", { lifecycle:handlerLifecycle(method,info.file,settings,classes.fileNames),
      evidence: nodeEvidence(decorator, info.file, isContract ? "ts-rest.handler" : "nestjs.route") });
  }
}

function parseMethodRelations(
  info: ClassInfo,
  method: MethodDeclaration,
  methodId: string,
  classes: ClassRegistry,
  addNode: NodeAdder,
  addEdge: EdgeAdder,
  unresolvedCalls: UnresolvedCall[],
) {
  const dataRelations = new Set<string>();
  // Preserve repeated calls without changing the identity/count of graph relations.
  const sites = new Map<string, ReturnType<typeof callSite>[]>();
  const callbacks = new Map<Node, string>();
  const requestBody=tsRestBody(method);
  const calls=method.getBody()?.getDescendantsOfKind(SyntaxKind.CallExpression) ?? [];
  const {resolutions,expanded}=dependencyCalls(method,info.constructorTypes,calls);
  function link(node: Node, to: string, type: GraphEdge["type"], metadata: Record<string, unknown>, inferred = false) {
    const callback = callbacks.size && node.getAncestors().find(parent => callbacks.has(parent));
    const origin = callback ? callbacks.get(callback)! : methodId;
    const key = [origin, type, to, metadata.relationshipKey].join("|");
    const site = { ...callSite(node, method, info.file, requestBody),
      ...(typeof metadata.orm==="string" && Node.isCallExpression(node) ? {fields:dataFields(node,metadata.orm)} : {}),
      ...(metadata.client==="gRPC" && Node.isCallExpression(node) ? {responseReads:responseReads(node)} : {}) };
    if (site.stopped) return;
    const resolution=Node.isCallExpression(node) && resolutions.get(node);
    if (resolution && "optional" in resolution && resolution.optional) {
      site.guards=[...site.guards??[],{kind:"present",line:site.startLine}];
    }
    if (callback) site.context = site.context.slice(0, site.context.indexOf("callback"));
    const previous = sites.get(key);
    if (previous) {
      previous.push(site);
      return;
    }
    const callSites = [site];
    sites.set(key, callSites);
    addEdge(origin, to, type, { ...metadata, callSites }, inferred ? "heuristic" : "ast", inferred ? 0.7 : 1);
  }
  for (const parameter of method.getParameters()) {
    const typeName = simpleType(valueTypeText(parameter));
    const target = resolveClass(typeName, classes, info.file);
    if (target?.type === "dto") {
      addEdge(methodId, target.id, "uses", { parameter: parameter.getName() });
      addEdge(methodId, target.id, "validates", {
        decorators: parameter.getDecorators().map((item) => item.getName()),
        fields: dtoFields(target.declaration),
      });
    }
  }

  const explicitReturnType = method.getReturnTypeNode()?.getText() ?? "";
  for (const returnType of referencedTypeNames(explicitReturnType)) {
    const target = resolveClass(returnType, classes, info.file);
    if (target) addEdge(methodId, target.id, "returns");
  }

  const remotes = grpcCalls(method, info.injectionTokens, classes.fileNames,classes.serviceNames);
  for (const call of calls) {
    if (expanded.has(call)) continue;
    const resolution=resolutions.get(call);
    const expression = memberExpression(call.getExpression());
    const remote = remotes.get(call);
    if (remote) {
      const label = remote.service + "." + remote.rpc;
      const id = "external_api:grpc:" + remote.client + ":" + label;
      addNode({ id, type: "external_api", label, name: label, framework: "grpc", source: "ast", confidence: 1 });
      const {declaration,...destination}=remote;
      link(call, id, "connects_to", { client: "gRPC", serviceDeclaration:declaration, destination: { ...destination, protocol: "grpc" } });
      continue;
    }
    const helper=classes.helpers.resolve(call);
    if (helper) {
      link(call,helper,"calls",{via:"function"});
      continue;
    }
    if (expression.endsWith(".getService") && remotes.size) continue;
    const queue = expression.match(/^this\.([\w$]+)\.(process|add|addBulk)$/);
    if (queue && (info.queueTokens.has(queue[1]) || info.constructorTypes.get(queue[1]) === "Queue")) {
      const [, property, operation] = queue;
      const token = info.queueTokens.get(property);
      const queueId = addQueueNode(token || info.id + "." + property, info.file, addNode);
      const args = call.getArguments();
      const job = args[0] && Node.isStringLiteral(args[0]) ? args[0].getLiteralText() : undefined;
      const evidence = nodeEvidence(call, info.file, "bull." + operation);
      const injection = info.declaration.getConstructors().flatMap(c=>c.getParameters())
        .find(p=>p.getName()===property)?.getDecorator("InjectQueue")?.getArguments()[0];
      const details = { transport: "bull", job, operation, evidence, inferredQueue: !token, relationshipKey: job,
        literalQueue: !!injection && Node.isStringLiteral(injection) && injection.getLiteralText()===token };
      if (operation === "process") {
        const callback = args.at(-1);
        if (callback && (Node.isArrowFunction(callback) || Node.isFunctionExpression(callback))) {
          const id = methodId + "#processor@" + callback.getStart();
          callbacks.set(callback, id);
          addNode({ id, type: "method", label: "process · " + (job ?? property), file: info.file, framework: "bull",
            source: "ast", sourceLocation: location(info.file, callback), metadata: { sourcePreview: sourcePreview(callback), deferred: true } });
          addEdge(queueId, id, "delivers_to", { ...details, conditional: callSite(call, method, info.file).context.includes("conditional") });
          addEdge(methodId, id, "declares", details);
        }
      } else {
        link(call, queueId, "enqueues", details, !token);
        const options = args[2] ?? (!job ? args[1] : undefined);
        const repeat = options && Node.isObjectLiteralExpression(options) && options.getProperty("repeat");
        const object = repeat && Node.isPropertyAssignment(repeat) && repeat.getInitializer();
        if (object && Node.isObjectLiteralExpression(object)) {
          const field = object.getProperty("cron") ?? object.getProperty("pattern") ?? object.getProperty("every");
          const expression = field && Node.isPropertyAssignment(field) ? scheduleValue(field.getInitializer(),classes.fileNames) : undefined;
          const zone = object.getProperty("tz");
          const timeZone = zone && Node.isPropertyAssignment(zone) ? scheduleValue(zone.getInitializer(),classes.fileNames) : undefined;
          const conditional = callSite(call,method,info.file).context.includes("conditional");
          const id = "scheduled_job:bull:" + queueId + ":" + (job ?? call.getStart());
          addNode({ id, type: "scheduled_job", label: job ?? property, file: info.file, framework: "bull", source: "ast",
            sourceLocation: location(info.file, call), metadata: { expression, timeZone, conditional, every:!!field && Node.isPropertyAssignment(field) && field.getName()==="every", kind: "repeatable_job", job } });
          addEdge(id, queueId, "schedules", details);
          addEdge("file:" + info.file, id, "declares");
        }
      }
      continue;
    }
    if (parseAsyncProducerCall(info, call, link, addNode, addEdge, classes.fileNames)) continue;
    const localCall = expression.match(/^this\.([A-Za-z_$][\w$]*)$/);
    if (localCall) {
      const {target}=implementation(info,localCall[1],classes);
      const targetMethod=target.declaration.getMethod(localCall[1]);
      if (targetMethod) {
        const targetMethodId = classMethodId(target, targetMethod.getName());
        link(call, targetMethodId, "calls", { via: "this" });
      }
    }

    if (expression==="fetch" || /\.(?:get|post|put|delete|patch|head|options)$/.test(expression) || (localCall && call.getArguments().length===1)) {
      const request=httpRequest(call,expression,info,classes.fileNames);
      if (request) {
        const {configuration,transportSite,...destination}=request;
        const transportMethod=transportSite && localCall ? classMethodId(info,localCall[1]) : undefined;
        const {client,verb,path}=destination;
        if (configuration && configuration.file===info.file && configuration.startLine &&
          configuration.startLine>=method.getStartLineNumber() && configuration.startLine<=method.getEndLineNumber()) {
          configuration.inCaller=true;
        }
        const name=configuration?.variable ?? client;
        const id=configuration ? "external_api:unknown:"+(client.startsWith("env:") ? name : client) : "external_api:"+client;
        addNode({id,type:"external_api",label:client,name:client,source:"static_analysis",confidence:1,
          metadata:{client:expression,...(configuration && {hostUnknown:true,configuredBy:name})}});
        if (configuration?.variable) {
          const envId="environment_variable:"+name;
          addNode({id:envId,type:"environment_variable",label:name,name,source:"static_analysis",confidence:1,metadata:{valueStored:false}});
          addEdge(envId,id,"connects_to",{hostUnknown:true});
        }
        const graphql=verb==="POST" ? graphqlBody(call,expression,classes.fileNames) : undefined;
        link(call,id,"connects_to",{client:expression,configuration,transportSite,transportMethod,destination:{...destination,graphql},
          relationshipKey:verb+" "+path+(graphql ? "#graphql:"+JSON.stringify(graphql) : "")+
            (configuration ? "#"+configuration.file+":"+configuration.startLine : "")});
        continue;
      }
      const boundary=httpBoundary(call,expression,info);
      if (boundary && !callSite(call,method,info.file).stopped) {
        const id="external_api:http-site:"+methodId+"@"+call.getStart();
        addNode({id,type:"external_api",label:"HTTP · "+boundary+" · L"+call.getStartLineNumber(),
          source:"ast",file:info.file,sourceLocation:location(info.file,call),confidence:1,metadata:{httpBoundary:true}});
        link(call,id,"connects_to",{client:"http-boundary",httpBoundary:true});
        continue;
      }
    }
    if (/\.(save|update|destroy|restore|increment|decrement|reload|query)$/.test(expression)) {
      const table=(name:string|undefined,owner:ClassInfo)=>{
        if (!name) return;
        const decl=classes.lookup(owner.declaration.getSourceFile(),name)?.declaration;
        const base=decl?.getExtends()?.getExpression();
        if (!decl?.getDecorator("Table") || !base || base.getText()!=="Model") return;
        const ref=base.getSymbol()?.getDeclarations();
        if (ref?.length!==1 || !Node.isImportSpecifier(ref[0]) ||
          !["sequelize","sequelize-typescript"].includes(ref[0].getImportDeclaration().getModuleSpecifierValue())) return;
        if (decl.getMethod(call.getExpression().getLastChild()?.getText() ?? "")) return;
        return tableForSequelizeModel(name,classes,owner.file);
      };
      const effect=sequelizeEffect(call,method,{
        injected:field=>table(info.sequelizeModels.get(field),info),
        parameter:name=>table(name,info),
        returned:(field,operation)=>{
          let owner=info;
          if (field) {
            const name=info.constructorTypes.get(field);
            if (!name || info.ambiguousTypes?.has(field) || info.sequelizeModels.has(field)) return;
            const resolved=classes.lookup(info.declaration.getSourceFile(),name)?.declaration;
            const service=resolved && classes.byDeclaration.get(resolved);
            if (!service) return;
            owner=service;
          }
          const {target,gap}=implementation(owner,operation,classes);
          const result=!gap && target.declaration.getMethod(operation)?.getReturnTypeNode()?.getText();
          if (result) return table(result.match(/^Promise<([\w$]+)>$/)?.[1],target);
        },
      });
      if (effect) {
        const {model,read,operation}=effect;
        addNode({id:model.id,type:"table",label:model.name,name:model.name,framework:"sequelize",source:"heuristic",confidence:0.95});
        link(call,model.id,read?"reads":"writes",{operation,orm:"sequelize",relationshipKey:operation});
        continue;
      }
    }
    if (resolution && "problem" in resolution) {
      const site=callSite(call,method,info.file,requestBody);
      if (!site.stopped && !site.context.includes("callback")) {
        const expression=call.getExpression().getText().replace(/\s+/g," ").slice(0,120);
        unresolvedCalls.push({line:site.startLine,expression,reason:resolution.problem});
      }
      continue;
    }
    const serviceCall = resolution ? ["",resolution.field,resolution.method] : expression.match(/^this\.([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)$/);
    if (serviceCall) {
      const [, property, targetMethod] = serviceCall;
      const typeName = info.constructorTypes.get(property);
      if (typeName) {
        const entity=info.repositoryEntities.get(property);
        const model=info.sequelizeModels.get(property);
        const {binding,blocked}=methodProvider(info,typeName,property,classes);
        const receiver=entity
          ? {target:placeholder(typeName,classes,info.file,addNode,"repository"),gap:undefined}
          : dependency(binding?.implementation ?? typeName,binding?.file ?? info.file,classes,addNode,blocked);
        const declared=receiver.target.declaration?.getMethod(targetMethod);
        const schema=entity ? classes.lookup(info.declaration.getSourceFile(),entity)?.declaration : undefined;
        const orm=entity && schema?.getDecorator("Entity") &&
          (typeOrmReadMethods.has(targetMethod) || typeOrmWriteMethods.has(targetMethod)) ? "typeorm" :
          model && receiver.target.declaration?.getDecorator("Table") && !declared &&
          (sequelizeReadMethods.has(targetMethod) || sequelizeWriteMethods.has(targetMethod)) ? "sequelize" : undefined;
        const {target,gap}=orm || receiver.gap ? receiver : implementation(receiver.target,targetMethod,classes);
        const targetMethodId=classMethodId(target,targetMethod);
        if (!target.declaration?.getMethod(targetMethod)) {
          addNode({id:targetMethodId,type:"method",label:target.name+"."+targetMethod,name:targetMethod,file:target.file,
            framework:orm ?? "nestjs",language:"typescript",confidence:orm ? 1 : 0.75,source:orm ? "ast" : "heuristic",
            metadata:{class:target.name,method:targetMethod,...(orm && {databaseOperation:true})}});
          addEdge(target.id,targetMethodId,"has_method");
        }
        const methodBinding=binding?.implementation && !gap ? {
          implementation:binding.implementation,token:binding.token,strategy:binding.strategy,
          file:binding.file,startLine:binding.startLine,
        } : undefined;
        link(call,targetMethodId,"calls",{via:property,orm,methodBinding,methodGap:orm ? undefined : gap});
        if (orm) {
          const table=orm==="typeorm" ? tableForEntity(entity!,classes,info.file) : tableForSequelizeModel(model!,classes,info.file);
          const read=(orm==="typeorm"?typeOrmReadMethods:sequelizeReadMethods).has(targetMethod);
          addNode({id:table.id,type:"table",label:table.name,name:table.name,framework:orm,source:"heuristic",confidence:orm==="typeorm"?0.9:0.95});
          addEdge(targetMethodId,table.id,read?"reads":"writes",{operation:targetMethod,via:property,orm});
        }
      }
    }

    const staticSequelizeCall = expression.match(/^([A-Z][A-Za-z0-9_$]*)\.([A-Za-z_$][\w$]*)$/);
    if (staticSequelizeCall) {
      const [, modelName, operation] = staticSequelizeCall;
      const modelRef=classes.lookup(info.declaration.getSourceFile(),modelName)?.declaration;
      const model=modelRef && classes.byDeclaration.get(modelRef);
      if (model?.declaration.getDecorator("Table") && !model.declaration.getMethod(operation) && (sequelizeReadMethods.has(operation) || sequelizeWriteMethods.has(operation))) {
        const operationId = classMethodId(model, operation);
        const { id: tableId, name: tableName } = tableForSequelizeModel(modelName, classes, info.file);
        addNode({ id: operationId, type: "method", label: `${modelName}.${operation}`, name: operation, file: model.file, framework: "sequelize", language: "typescript", source: "ast", confidence: 1, metadata: { class: modelName, method: operation, databaseOperation: true } });
        addNode({ id: tableId, type: "table", label: tableName, name: tableName, framework: "sequelize", source: "ast", confidence: 1 });
        addEdge(model.id, operationId, "has_method", { generatedFromUsage: true });
        link(call, operationId, "calls", { orm: "sequelize" });
        addEdge(operationId, tableId, sequelizeReadMethods.has(operation) ? "reads" : "writes", { operation, orm: "sequelize" });
      }
    }

    const prismaCall = expression.match(/^this\.([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)$/);
    if (prismaCall) {
      const [, property, modelName, operation] = prismaCall;
      const typeName = info.constructorTypes.get(property) ?? "";
      if (/Prisma/i.test(typeName) && (readMethods.has(operation) || writeMethods.has(operation))) {
        const tableId = findTableId(modelName, addNode);
        const operationId = `method:${typeName}.${modelName}.${operation}`;
        addNode({ id: operationId, type: "method", label: `${typeName}.${modelName}.${operation}`, name: operation, file: info.file, framework: "prisma", source: "ast", confidence: 1, metadata: { class: typeName, model: modelName, method: operation, databaseOperation: true } });
        const prismaService = ensureClass(typeName, classes, info.file, addNode, "service");
        addEdge(prismaService.id, operationId, "has_method", { generatedFromUsage: true });
        link(call, operationId, "calls", { via: property, orm: "prisma" });
        addEdge(operationId, tableId, readMethods.has(operation) ? "reads" : "writes", { operation, via: property, orm: "prisma" });
      }
    }

    const drizzleOperation = detectDrizzleOperation(call.getText(), classes.drizzleTables);
    if (drizzleOperation) {
      const relationKey = `${drizzleOperation.type}:${drizzleOperation.table.tableId}:${drizzleOperation.operation}`;
      if (!dataRelations.has(relationKey)) {
        dataRelations.add(relationKey);
        link(call, drizzleOperation.table.tableId, drizzleOperation.type, {
          operation: drizzleOperation.operation,
          schemaVariable: drizzleOperation.table.variable,
          orm: "drizzle",
        });
      }
    }

  }

  if (!/process\.env|configService\.get/.test(method.getText())) return;
  for (const node of method.getBody()?.getDescendants() ?? []) {
    if (!(Node.isPropertyAccessExpression(node) || Node.isElementAccessExpression(node) ||
          Node.isCallExpression(node) || Node.isVariableDeclaration(node))) continue;
    const access = Node.isVariableDeclaration(node) ? node.getInitializer() : node.getExpression();
    if (!access || !["process.env", "configService.get", "this.configService.get"].includes(access.getText())) continue;
    for (const envName of extractEnvNames(node.getText())) {
      const id = `environment_variable:${envName}`;
      addNode({ id, type: "environment_variable", label: envName, name: envName, confidence: 1, source: "static_analysis", metadata: { valueStored: false } });
      link(node, id, "uses", {});
    }
  }
}

function callSite(node: Node, method: Node, file: string, implementation?:Node) {
  const context = [];
  for (let parent = node.getParent(); parent && parent !== method && parent!==implementation; parent = parent.getParent()) {
    if (Node.isArrowFunction(parent) || Node.isFunctionExpression(parent) || Node.isFunctionDeclaration(parent)) context.push("callback");
    if (Node.isCatchClause(parent)) context.push("catch");
    if (Node.isIfStatement(parent) || Node.isConditionalExpression(parent) || Node.isSwitchStatement(parent) ||
        Node.isBinaryExpression(parent) || Node.isForStatement(parent) || Node.isForOfStatement(parent) ||
        Node.isForInStatement(parent) || Node.isWhileStatement(parent) || Node.isDoStatement(parent)) context.push("conditional");
    if (Node.isCallExpression(parent)) context.push(parent.getExpression().getText() === "Promise.all" ? "parallel" : "nested");
  }
  const array=node.getParent();
  const group=array && Node.isArrayLiteralExpression(array) ? array.getParent() : undefined;
  const parallelGroup=group && Node.isCallExpression(group) && group.getExpression().getText()==="Promise.all"
    ? group.getStart() : undefined;
  const {guards,stopped} = controlFlow(node,method);
  return { file, startLine: node.getStartLineNumber(), endLine: node.getEndLineNumber(),
    ...(parallelGroup !== undefined ? {parallelGroup} : {}),
    ...(guards.length ? {guards} : {}), ...(stopped ? {stopped:true} : {}),
    offset: node.getStart(), awaited: Node.isAwaitExpression(node.getParent()), context };
}

function parseTypeOrm(info: ClassInfo, classes: ClassRegistry, addNode: NodeAdder, addEdge: EdgeAdder) {
  if (!info.declaration.getDecorator("Entity")) return;
  const tableName = decoratorString(info.declaration.getDecorator("Entity")) || info.name;
  const tableId = `table:${tableName}`;
  addNode({ id: "database:typeorm", type: "database", label: "TypeORM", name: "TypeORM", framework: "typeorm", source: "config", confidence: 1 });
  addNode({ id: tableId, type: "table", label: tableName, name: tableName, file: info.file, framework: "typeorm", confidence: 1, source: "ast" });
  addEdge("database:typeorm", tableId, "contains");
  addEdge(info.id, tableId, "references");
  for (const decorator of info.declaration.getDecorators().filter((item) => ["Index", "Unique"].includes(item.getName()))) {
    addOrmIndex(tableId, tableName, decorator, info.file, decorator.getName() === "Unique", addNode, addEdge);
  }
  for (const property of info.declaration.getProperties()) {
    const decorators = property.getDecorators().map((item) => item.getName());
    if (decorators.some((name) => ["Column", "PrimaryColumn", "PrimaryGeneratedColumn"].includes(name))) {
      const columnId = `column:${tableName}.${property.getName()}`;
      const columnDecorator = property.getDecorators().find((item) => ["Column", "PrimaryColumn", "PrimaryGeneratedColumn"].includes(item.getName()));
      addNode({ id: columnId, type: "column", label: `${tableName}.${property.getName()}`, name: property.getName(), file: info.file, framework: "typeorm", source: "ast", confidence: 1, metadata: {
        type: decoratorOptionText(columnDecorator!, "type") || property.getTypeNode()?.getText(), decorators,
        nullable: decoratorOptionText(columnDecorator!, "nullable") === "true",
        unique: decoratorOptionText(columnDecorator!, "unique") === "true",
        primaryKey: decorators.some((name) => ["PrimaryColumn", "PrimaryGeneratedColumn"].includes(name)),
        generated: decorators.includes("PrimaryGeneratedColumn"),
        databaseName: decoratorOptionString(columnDecorator!, "name") || property.getName(),
        default: decoratorOptionText(columnDecorator!, "default") || undefined,
      } });
      addEdge(tableId, columnId, "has_column");
      for (const decorator of property.getDecorators().filter((item) => ["Index", "Unique"].includes(item.getName()))) {
        addOrmIndex(tableId, tableName, decorator, info.file, decorator.getName() === "Unique", addNode, addEdge, [property.getName()]);
      }
    }
    const relation = decorators.find((name) => ["ManyToOne", "OneToMany", "OneToOne", "ManyToMany"].includes(name));
    if (relation) {
      const targetName = referencedTypeNames(property.getTypeNode()?.getText() ?? "").find((name) => name !== info.name);
      if (!targetName) continue;
      const { id: targetTableId, name: targetTableName } = tableForEntity(targetName, classes, info.file);
      addNode({ id: targetTableId, type: "table", label: targetTableName, name: targetTableName, framework: "typeorm", source: "heuristic", confidence: 0.85 });
      const joinColumn = property.getDecorator("JoinColumn");
      const configuredSource = joinColumn ? decoratorOptionString(joinColumn, "name") : "";
      const configuredTarget = joinColumn ? decoratorOptionString(joinColumn, "referencedColumnName") : "";
      const conventionalProperty = `${property.getName()}Id`;
      const sourceProperty = info.declaration.getProperty(conventionalProperty);
      const sourceColumn = configuredSource || (sourceProperty ? typeOrmColumnName(sourceProperty) : "");
      const targetColumn = configuredTarget || typeOrmPrimaryColumn(targetName, classes, info.file);
      const associationOnly = relation === "OneToMany";
      addEdge(tableId, targetTableId, "references", {
        relationshipKey: sourceColumn || `${relation}:${property.getName()}`,
        relation,
        property: property.getName(),
        sourceColumns: associationOnly ? [] : sourceColumn ? [sourceColumn] : [],
        targetColumns: associationOnly ? [] : targetColumn ? [targetColumn] : [],
        ...(associationOnly ? { associationOnly: true } : {}),
        orm: "typeorm",
      }, "ast", 1);
    }
  }
}

function parseSequelize(info: ClassInfo, classes: ClassRegistry, addNode: NodeAdder, addEdge: EdgeAdder) {
  const tableDecorator = info.declaration.getDecorator("Table");
  if (!tableDecorator) return;
  const tableName = decoratorOptionString(tableDecorator, "tableName") || decoratorDirectString(tableDecorator) || info.name;
  const tableId = `table:${tableName}`;
  addNode({ id: "database:sequelize", type: "database", label: "Sequelize", name: "Sequelize", framework: "sequelize", source: "config", confidence: 1 });
  addNode({ id: tableId, type: "table", label: tableName, name: tableName, file: info.file, framework: "sequelize", confidence: 1, source: "ast", metadata: { model: info.name } });
  addEdge("database:sequelize", tableId, "contains");
  addEdge(info.id, tableId, "references", { orm: "sequelize" });

  const foreignKeys = info.declaration.getProperties().flatMap((property) => {
    const decorator = property.getDecorator("ForeignKey");
    if (!decorator) return [];
    const targetName = decorator.getArguments().flatMap((argument) => referencedTypeNames(argument.getText())).find((name) => name !== info.name);
    if (!targetName) return [];
    return [{ targetName, property: property.getName(), column: sequelizeColumnName(property) }];
  });

  for (const property of info.declaration.getProperties()) {
    const columnDecorator = property.getDecorator("Column");
    const decorators = property.getDecorators().map((item) => item.getName());
    if (columnDecorator) {
      const columnName = decoratorOptionString(columnDecorator, "field") || property.getName();
      const columnId = `column:${tableName}.${columnName}`;
      const configuredType = decoratorOptionText(columnDecorator, "type");
      addNode({
        id: columnId,
        type: "column",
        label: `${tableName}.${columnName}`,
        name: columnName,
        file: info.file,
        framework: "sequelize",
        source: "ast",
        confidence: 1,
        metadata: {
          property: property.getName(),
          type: configuredType || property.getTypeNode()?.getText(),
          decorators,
          primaryKey: decoratorOptionText(columnDecorator, "primaryKey") === "true" || decorators.includes("PrimaryKey"),
          allowNull: decoratorOptionText(columnDecorator, "allowNull") || undefined,
        },
      });
      addEdge(tableId, columnId, "has_column");
      for (const indexDecorator of property.getDecorators().filter((item) => ["Index", "Unique"].includes(item.getName()))) {
        addOrmIndex(tableId, tableName, indexDecorator, info.file, indexDecorator.getName() === "Unique", addNode, addEdge, [columnName]);
      }
    }

    const relationDecorator = property.getDecorators().find((item) => ["BelongsTo", "HasMany", "HasOne", "BelongsToMany", "ForeignKey"].includes(item.getName()));
    if (!relationDecorator) continue;
    const targetName = relationDecorator.getArguments().flatMap((argument) => referencedTypeNames(argument.getText())).find((name) => name !== info.name);
    if (!targetName) continue;
    const target = resolveClass(targetName, classes, info.file);
    if (!target?.declaration.getDecorator("Table")) continue;
    const { id: targetTableId, name: targetTableName } = tableForSequelizeModel(targetName, classes, info.file);
    addNode({ id: targetTableId, type: "table", label: targetTableName, name: targetTableName, file: target.file, framework: "sequelize", source: "ast", confidence: 1 });
    const relation = relationDecorator.getName();
    const configuredForeignKey = sequelizeAssociationForeignKey(relationDecorator);
    const candidates = foreignKeys.filter((item) => item.targetName === targetName);
    const matchingForeignKey = candidates.find((item) => configuredForeignKey && [item.property, item.column].includes(configuredForeignKey))
      ?? (candidates.length === 1 ? candidates[0] : undefined);
    const sourceColumn = relation === "ForeignKey"
      ? sequelizeColumnName(property)
      : matchingForeignKey?.column || configuredForeignKey;
    const targetColumn = sequelizePrimaryColumn(targetName, classes, info.file);
    const associationOnly = ["HasMany", "HasOne", "BelongsToMany"].includes(relation);
    const sourceColumns = associationOnly ? [] : sourceColumn ? [sourceColumn] : [];
    const targetColumns = associationOnly ? [] : targetColumn ? [targetColumn] : [];
    addEdge(tableId, targetTableId, "references", {
      relationshipKey: sourceColumn || `${relation}:${property.getName()}`,
      relation,
      property: property.getName(),
      sourceColumns,
      targetColumns,
      orm: "sequelize",
      ...(associationOnly ? { associationOnly: true } : {}),
      ...(relation === "BelongsToMany" ? { association: "many_to_many" } : {}),
    });
  }
}

async function parsePrisma(context: AdapterContext, addNode: NodeAdder, addEdge: EdgeAdder) {
  const schema = context.files.find((file) => file.path.endsWith("schema.prisma"));
  if (!schema) return;
  const content = await context.readFile(schema);
  if (!content) return;
  addNode({ id: "database:prisma", type: "database", label: "Prisma", name: "Prisma", file: schema.path, framework: "prisma", source: "config", confidence: 1 });
  const models = [...content.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)\}/g)].map((match) => ({ name: match[1], body: match[2] }));
  const modelNames = new Set(models.map((model) => model.name));
  for (const { name: modelName, body } of models) {
    const modelId = `model:${modelName}`;
    const tableId = `table:${modelName}`;
    const mappedName = body.match(/@@map\(\s*["']([^"']+)["']\s*\)/)?.[1] ?? modelName;
    const schemaName = body.match(/@@schema\(\s*["']([^"']+)["']\s*\)/)?.[1] ?? "public";
    addNode({ id: modelId, type: "model", label: modelName, name: modelName, file: schema.path, framework: "prisma", source: "config", confidence: 1 });
    addNode({ id: tableId, type: "table", label: mappedName, name: mappedName, file: schema.path, framework: "prisma", source: "config", confidence: 1, metadata: { model: modelName, schema: schemaName, databaseName: mappedName } });
    const schemaId = `schema:prisma.${schemaName}`;
    addNode({ id: schemaId, type: "schema", label: schemaName, name: schemaName, file: schema.path, framework: "prisma", source: "config", confidence: 1 });
    addEdge("database:prisma", modelId, "contains");
    addEdge("database:prisma", schemaId, "contains");
    addEdge(schemaId, tableId, "contains");
    addEdge(modelId, tableId, "references");
    for (const line of body.split(/\r?\n/)) {
      const field = line.trim().match(/^(\w+)\s+([\w\[\]?]+)/);
      if (!field) continue;
      const [, fieldName, fieldType] = field;
      const relatedModel = fieldType.replace(/[\[\]?]/g, "");
      if (modelNames.has(relatedModel)) {
        const relationOptions = line.match(/@relation\s*\(([^)]*)\)/)?.[1] ?? "";
        const sourceColumns = prismaRelationColumns(relationOptions, "fields");
        const targetColumns = prismaRelationColumns(relationOptions, "references");
        const associationOnly = fieldType.includes("[]") || sourceColumns.length === 0;
        addEdge(tableId, `table:${relatedModel}`, "references", {
          relationshipKey: sourceColumns.join(",") || fieldName,
          relation: fieldType.includes("[]") ? "has_many" : "belongs_to",
          field: fieldName,
          sourceColumns,
          targetColumns,
          orm: "prisma",
          ...(associationOnly ? { associationOnly: true } : {}),
        }, "config", 1);
        continue;
      }
      const columnId = `column:${modelName}.${fieldName}`;
      const databaseName = line.match(/@map\(\s*["']([^"']+)["']\s*\)/)?.[1] ?? fieldName;
      addNode({ id: columnId, type: "column", label: `${mappedName}.${databaseName}`, name: databaseName, file: schema.path, framework: "prisma", source: "config", confidence: 1, metadata: {
        property: fieldName, type: fieldType, nullable: fieldType.endsWith("?"), list: fieldType.endsWith("[]"),
        primaryKey: /@id\b/.test(line), unique: /@unique\b/.test(line), databaseName,
        default: line.match(/@default\(([^)]*)\)/)?.[1],
      } });
      addEdge(tableId, columnId, "has_column");
    }
    for (const directive of body.matchAll(/@@(index|unique|id)\s*\(\s*\[([^\]]+)\]([^)]*)\)/g)) {
      const [, kind, rawColumns, options] = directive;
      const columns = rawColumns.split(",").map((item) => item.trim().split(/\s+/)[0]).filter(Boolean);
      const configuredName = options.match(/(?:name|map)\s*:\s*["']([^"']+)["']/)?.[1];
      const name = configuredName ?? `${kind}_${columns.join("_")}`;
      if (kind === "index") {
        const id = `index:${modelName}.${name}`;
        addNode({ id, type: "index", label: name, name, file: schema.path, framework: "prisma", source: "config", confidence: 1, metadata: { columns, type: options.match(/type\s*:\s*(\w+)/)?.[1] } });
        addEdge(id, tableId, "indexes");
      } else {
        const id = `constraint:${modelName}.${name}`;
        addNode({ id, type: "constraint", label: name, name, file: schema.path, framework: "prisma", source: "config", confidence: 1, metadata: { kind, columns } });
        addEdge(tableId, id, "contains");
      }
    }
  }
}

function parseDrizzleSchemas(sourceFiles: SourceFile[], projectRoot: string, addNode: NodeAdder, addEdge: EdgeAdder): Map<string, DrizzleTableInfo> {
  const tables = new Map<string, DrizzleTableInfo>();
  const pendingReferences: Array<{ from: string; variable: string; sourceColumn: string; targetProperty: string }> = [];
  const tableFactories = new Set(["pgTable", "mysqlTable", "sqliteTable", "sqliteTableCreator"]);
  const columnModifiers = new Set(["notNull", "primaryKey", "default", "defaultNow", "$defaultFn", "$onUpdate", "unique", "references"]);

  for (const sourceFile of sourceFiles) {
    const file = relativePath(projectRoot, sourceFile.getFilePath());
    for (const declaration of sourceFile.getVariableDeclarations()) {
      const initializer = declaration.getInitializer();
      if (!initializer) continue;
      const calls = [
        ...(Node.isCallExpression(initializer) ? [initializer] : []),
        ...initializer.getDescendantsOfKind(SyntaxKind.CallExpression),
      ];
      const tableCall = calls.find((call) => tableFactories.has(call.getExpression().getText().split(".").at(-1) ?? ""));
      if (!tableCall) continue;
      const tableName = expressionValue(tableCall.getArguments()[0]);
      const columns = tableCall.getArguments()[1];
      if (!tableName || !columns || !Node.isObjectLiteralExpression(columns)) continue;

      const variable = declaration.getName();
      const tableId = `table:${tableName}`;
      const table: DrizzleTableInfo = { variable, tableName, tableId, file, columns: new Map() };
      tables.set(variable, table);
      addNode({ id: "database:drizzle", type: "database", label: "Drizzle", name: "Drizzle", framework: "drizzle", source: "config", confidence: 1 });
      addNode({ id: tableId, type: "table", label: tableName, name: tableName, file, framework: "drizzle", source: "ast", confidence: 1, metadata: { schemaVariable: variable } });
      addEdge("database:drizzle", tableId, "contains");
      addEdge(`file:${file}`, tableId, "declares", { orm: "drizzle", schemaVariable: variable });

      for (const property of columns.getProperties()) {
        if (!Node.isPropertyAssignment(property)) continue;
        const propertyName = property.getName().replace(/^['"`]|['"`]$/g, "");
        const columnInitializer = property.getInitializer();
        if (!columnInitializer) continue;
        const columnCalls = [
          ...(Node.isCallExpression(columnInitializer) ? [columnInitializer] : []),
          ...columnInitializer.getDescendantsOfKind(SyntaxKind.CallExpression),
        ];
        const builder = [...columnCalls].reverse().find((call) => {
          const name = call.getExpression().getText().split(".").at(-1) ?? "";
          return /^[A-Za-z_$][\w$]*$/.test(name) && !columnModifiers.has(name);
        });
        const columnName = expressionValue(builder?.getArguments()[0]) || propertyName;
        table.columns.set(propertyName, columnName);
        const columnType = builder?.getExpression().getText().split(".").at(-1) ?? propertyName;
        const columnText = columnInitializer.getText();
        const columnId = `column:${tableName}.${columnName}`;
        addNode({
          id: columnId,
          type: "column",
          label: `${tableName}.${columnName}`,
          name: columnName,
          file,
          framework: "drizzle",
          source: "ast",
          confidence: 1,
          metadata: {
            property: propertyName,
            type: columnType,
            nullable: !/\.notNull\s*\(/.test(columnText),
            primaryKey: /\.primaryKey\s*\(/.test(columnText),
          },
        });
        addEdge(tableId, columnId, "has_column");

        const reference = columnText.match(/\.references\s*\(\s*\(\s*\)\s*=>\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/);
        if (reference) pendingReferences.push({ from: tableId, variable: reference[1], sourceColumn: columnName, targetProperty: reference[2] });
      }
      const extraConfig = tableCall.getArguments()[2]?.getText() ?? "";
      for (const indexMatch of extraConfig.matchAll(/(uniqueIndex|index)\s*\(\s*["'`]([^"'`]+)["'`]\s*\)\.on\s*\(([^)]*)\)/g)) {
        const id = `index:${tableName}.${indexMatch[2]}`;
        const columns = [...indexMatch[3].matchAll(/\.([A-Za-z_$][\w$]*)/g)].map((match) => match[1]);
        addNode({ id, type: "index", label: indexMatch[2], name: indexMatch[2], file, framework: "drizzle", source: "ast", confidence: 1, metadata: { unique: indexMatch[1] === "uniqueIndex", columns } });
        addEdge(id, tableId, "indexes");
      }
    }
  }
  for (const reference of pendingReferences) {
    const target = tables.get(reference.variable);
    if (target) addEdge(reference.from, target.tableId, "references", {
      relationshipKey: reference.sourceColumn,
      sourceColumns: [reference.sourceColumn],
      targetColumns: [target.columns.get(reference.targetProperty) || reference.targetProperty],
      property: reference.sourceColumn,
      orm: "drizzle",
    });
  }
  return tables;
}

function detectDrizzleOperation(text: string, tables: Map<string, DrizzleTableInfo>): { table: DrizzleTableInfo; type: "reads" | "writes"; operation: string } | null {
  const normalized = text.replace(/\s+/g, " ");
  const write = normalized.match(/\.(insert|update|delete)\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/);
  if (write) {
    const table = tables.get(write[2]);
    if (table) return { table, type: "writes", operation: write[1] };
  }
  if (/\.(?:select|selectDistinct|selectDistinctOn)\s*\(/.test(normalized)) {
    const from = normalized.match(/\.from\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/);
    const table = from ? tables.get(from[1]) : undefined;
    if (table) return { table, type: "reads", operation: "select" };
  }
  const relational = normalized.match(/\.query\.([A-Za-z_$][\w$]*)\.(findMany|findFirst)\s*\(/);
  if (relational) {
    const table = tables.get(relational[1]);
    if (table) return { table, type: "reads", operation: relational[2] };
  }
  return null;
}

function parseImports(sourceFile: SourceFile, projectRoot: string, sources: Map<string, SourceFile>, addNode: NodeAdder, addEdge: EdgeAdder) {
  const from = `file:${relativePath(projectRoot, sourceFile.getFilePath())}`;
  for (const declaration of sourceFile.getImportDeclarations()) {
    const specifier = declaration.getModuleSpecifierValue();
    const target = declaration.getModuleSpecifierSourceFile();
    const path = target && relativePath(projectRoot, target.getFilePath());
    if (path && sources.has(path)) {
      addEdge(from, `file:${path}`, "imports", { specifier });
      continue;
    }
    const packageName = importedPackageName(specifier);
    if (!packageName) continue;
    const id = `library:${packageName}`;
    addNode({ id, type: "library", label: packageName, name: packageName, source: "ast", confidence: 1, metadata: { imported: true } });
    addEdge(from, id, "imports", { specifier });
  }
}

function parseTest(sourceFile: SourceFile, file: string, classes: ClassRegistry, addNode: NodeAdder, addEdge: EdgeAdder, warnings:string[]) {
  const id = `test:${file}`;
  const unresolved=new Set<number>();
  const links=testLinks(sourceFile,classes.byDeclaration,classMethodId,line=>unresolved.add(line));
  if (unresolved.size) warnings.push("TypeScript could not resolve test references in "+file+" at lines "+[...unresolved].join(", "));
  addNode({ id, type: "test", label: basename(file), name: basename(file), file, language: "typescript",
    source: "static_analysis", confidence: 1, metadata:unresolved.size?{unresolvedTestLines:[...unresolved]}:undefined });
  addEdge(`file:${file}`, id, "declares");
  for (const [target,testSites] of links) {
    addEdge(id,target,"tests",{testSites});
  }
}

async function parseEnvironmentFiles(context: AdapterContext, addNode: NodeAdder, addEdge: EdgeAdder) {
  for (const file of context.files.filter((item) => item.extension === ".env")) {
    const content = await context.readFile(file);
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (!match) continue;
      const id = `environment_variable:${match[1]}`;
      addNode({ id, type: "environment_variable", label: match[1], name: match[1], file: file.path, source: "config", confidence: 1, metadata: { valueStored: false } });
      addEdge(`file:${file.path}`, id, "declares", { valueStored: false }, "config");
    }
  }
}

// Git/registry URLs and shell commands can carry credentials. A summary only
// needs script names and simple version ranges.
function packageVersion(value: unknown) {
  return typeof value === "string" && /^[\w.~*^+<>=| -]+$/.test(value) ? value : undefined;
}

async function parsePackageJson(context: AdapterContext, addNode: NodeAdder, addEdge: EdgeAdder) {
  const packageFile = context.files.find((file) => file.path === "package.json");
  if (!packageFile) return;
  try {
    const packageJson = JSON.parse(await context.readFile(packageFile));
    const packageNodeId = "package:root";
    addNode({
      id: packageNodeId,
      type: "package",
      label: String(packageJson.name ?? "package.json"),
      name: String(packageJson.name ?? "package.json"),
      file: "package.json",
      source: "package_json",
      confidence: 1,
      metadata: {
        version: packageVersion(packageJson.version),
        scriptNames: Object.keys(packageJson.scripts ?? {}),
        packageManager: typeof packageJson.packageManager === "string" && /^[\w.-]+@[\w.+-]+$/.test(packageJson.packageManager)
          ? packageJson.packageManager : undefined,
      },
    });
    addEdge("file:package.json", packageNodeId, "declares", undefined, "package_json");
    addEdge("project:root", packageNodeId, "contains", undefined, "package_json");
    const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
    for (const [name, version] of Object.entries(dependencies)) {
      const id = `library:${name}`;
      addNode({ id, type: "library", label: name, name, file: "package.json", source: "package_json", confidence: 1, metadata: { version: packageVersion(version), devDependency: Boolean(packageJson.devDependencies?.[name]) } });
      addEdge("project:root", id, "depends_on", undefined, "package_json");
    }
  } catch {
    return;
  }
}

function parseAppliedDecorators(decorators: Decorator[], ownerId: string, classes: ClassRegistry, file: string, addNode: NodeAdder, addEdge: EdgeAdder) {
  for (const decorator of decorators) {
    if (!(["UseGuards", "UsePipes", "UseInterceptors"] as string[]).includes(decorator.getName())) continue;
    const targetType: GraphNodeType = decorator.getName() === "UseGuards" ? "guard" : decorator.getName() === "UsePipes" ? "pipe" : "interceptor";
    for (const argument of decorator.getArguments()) {
      const targetName = argument.getText().match(/[A-Z][A-Za-z0-9_$]*/)?.[0];
      if (!targetName) continue;
      const target = ensureClass(targetName, classes, file, addNode, targetType);
      addEdge(ownerId, target.id, "decorates", { decorator: decorator.getName() });
    }
  }
}

// Resolving types across incomplete checkouts can throw inside TypeScript.
// Keep explicit annotations verbatim and isolate only the checker call.
function valueTypeText(node: ParameterDeclaration | PropertyDeclaration): string {
  const annotation = node.getTypeNode();
  if (annotation) return annotation.getText();
  try { return node.getType().getText(node); }
  catch { return "unknown"; }
}

function returnTypeText(node: MethodDeclaration | FunctionDeclaration): string {
  const annotation = node.getReturnTypeNode();
  if (annotation) return annotation.getText();
  try { return node.getReturnType().getText(node); }
  catch { return "unknown"; }
}

function methodNode(info: ClassInfo, method: MethodDeclaration): GraphNode {
  const methodName = method.getName();
  return {
    id: classMethodId(info, methodName), type: "method", label: `${info.name}.${methodName}`, name: methodName,
    file: info.file, language: "typescript", framework: "nestjs", source: "ast", confidence: 1,
    sourceLocation: location(info.file, method),
    metadata: {
      class: info.name,
      method: methodName,
      transactions:transactionScopes(method),
      outboxWrites: outboxWrites(method,info.file),
      implementationLine: method.getNameNode().getStartLineNumber(),
      declarationOnly: method.getBody() ? undefined : true,
      parameters: method.getParameters().map((parameter) => ({ name: parameter.getName(), type: parameter.getTypeNode()?.getText() ?? "unknown" })),
      returnType: returnTypeText(method), returnDeclared:!!method.getReturnTypeNode(),
      rules: codeRules(method),
      sourcePreview: sourcePreview(method),
    },
  };
}

function classMethodId(info: ClassInfo, methodName: string): string {
  const canonicalClassId = `${info.type}:${info.name}`;
  if (info.id.includes("@unresolved:")) return `method:${info.name}.${methodName}@unresolved:${info.file}`;
  return info.id === canonicalClassId ? `method:${info.name}.${methodName}` : `method:${info.name}.${methodName}@${info.file}`;
}

function getConstructorInfo(declaration: ClassDeclaration): Pick<ClassInfo, "constructorTypes" | "injectionTokens" | "injectionClasses" | "ambiguousTypes" | "repositoryEntities" | "sequelizeModels" | "queueTokens"> {
  const constructorTypes = new Map<string, string>();
  const injectionTokens = new Map<string, string>();
  const injectionClasses = new Map<string,string>();
  const ambiguousTypes=new Set<string>();
  const repositoryEntities = new Map<string, string>();
  const sequelizeModels = new Map<string, string>();
  const queueTokens = new Map<string, string>();
  for (const constructor of declaration.getConstructors()) {
    for (const parameter of constructor.getParameters()) {
      const queueDecorator = parameter.getDecorator("InjectQueue");
      const queueName = expressionValue(queueDecorator?.getArguments()[0]);
      if (queueName) queueTokens.set(parameter.getName(), queueName);
      const repositoryDecorator = parameter.getDecorator("InjectRepository");
      const repositoryEntity = repositoryDecorator?.getArguments()[0]?.getText().match(/[A-Z][A-Za-z0-9_$]*/)?.[0];
      if (repositoryEntity) {
        const repositoryName = `${repositoryEntity}Repository`;
        constructorTypes.set(parameter.getName(), repositoryName);
        repositoryEntities.set(parameter.getName(), repositoryEntity);
        continue;
      }
      const modelDecorator = parameter.getDecorator("InjectModel");
      const sequelizeModel = modelDecorator?.getArguments()[0]?.getText().match(/[A-Z][A-Za-z0-9_$]*/)?.[0];
      if (sequelizeModel) {
        constructorTypes.set(parameter.getName(), sequelizeModel);
        sequelizeModels.set(parameter.getName(), sequelizeModel);
        continue;
      }
      const injectDecorator = parameter.getDecorator("Inject");
      const arg=injectDecorator?.getArguments()[0];
      const token = expressionValue(arg);
      const type=parameter.getTypeNode();
      const array=Node.isArrayTypeNode(type) || (Node.isTypeOperatorTypeNode(type) && Node.isArrayTypeNode(type.getTypeNode())) ||
        (Node.isTypeReference(type) && ["Array","ReadonlyArray"].includes(type.getTypeName().getText()));
      const ambiguous=Node.isUnionTypeNode(type) || Node.isIntersectionTypeNode(type);
      if (ambiguous) ambiguousTypes.add(parameter.getName());
      const declaredType=array ? "Array" : ambiguous ? parameter.getName() : simpleType(valueTypeText(parameter));
      const classRef=Node.isIdentifier(arg) ? arg.getText() : /^forwardRef\(\s*\(\)\s*=>\s*([\w$]+)\s*\)$/.exec(token)?.[1];
      if (classRef) injectionClasses.set(parameter.getName(),classRef);
      if (token) injectionTokens.set(parameter.getName(), token);
      constructorTypes.set(parameter.getName(), declaredType && !["any", "unknown", "object", "Object"].includes(declaredType) ? declaredType : token);
    }
  }
  return { constructorTypes, injectionTokens, injectionClasses, ambiguousTypes, repositoryEntities, sequelizeModels, queueTokens };
}

function resolveClass(name: string, classes: ClassRegistry, file?: string): ClassInfo | undefined {
  const candidates = classes.byName.get(name) ?? [];
  const source=file && classes.sourceFiles.get(file);
  if (source && (candidates.length || /^[A-Z]/.test(name))) {
    const match=classes.lookup(source,name);
    if (match) return match.declaration && classes.byDeclaration.get(match.declaration);
  }
  if (candidates.length === 1) return candidates[0];
  if (!file) return undefined;
  const sourceParts = file.split("/");
  const ranked = candidates.map((candidate) => {
    const candidateParts = candidate.file.split("/");
    let score = 0;
    while (score < sourceParts.length && score < candidateParts.length && sourceParts[score] === candidateParts[score]) score += 1;
    return { candidate, score };
  }).sort((left, right) => right.score - left.score || left.candidate.file.localeCompare(right.candidate.file));
  return ranked[0]?.score > (ranked[1]?.score ?? -1) ? ranked[0].candidate : undefined;
}

// A constructor call requires a declaration in the lexical scope. Folder
// proximity alone is useful for browsing, never for entering a method body.
function dependency(name:string, file:string, classes:ClassRegistry, addNode:NodeAdder, blocked?:MethodGap) {
  const source=classes.sourceFiles.get(file);
  const match=source && classes.lookup(source,name);
  const found=!blocked && match?.declaration && classes.byDeclaration.get(match.declaration);
  if (found) return {target:found};
  const gap:MethodGap=blocked ?? match?.gap ?? {kind:(classes.byName.get(name)?.length ?? 0)>1 ? "ambiguous" : "unresolved"};
  return {target:placeholder(name,classes,file,addNode,"provider"),gap};
}

function implementation(owner:ClassInfo, method:string, classes:ClassRegistry) : {target:ClassInfo;gap?:MethodGap} {
  let target=owner;
  const seen=new Set<ClassInfo>();
  while (target.declaration && !seen.has(target)) {
    seen.add(target);
    const declaration=target.declaration;
    const member=declaration.getMethod(method);
    if (member) return {target,gap:member.getBody()?undefined:{kind:"abstract",...location(target.file,member)}};
    const accessor=declaration.getGetAccessor(method);
    if (accessor) return {target:owner,gap:{kind:"accessor",...location(target.file,accessor)}};
    if (declaration.getProperty(method)) break;
    const base=declaration.getExtends()?.getExpression();
    if (!base) break;
    const ref=Node.isCallExpression(base) ? base.getExpression() : base;
    const match=Node.isIdentifier(ref) ? classes.lookup(declaration.getSourceFile(),ref.getText()) : undefined;
    if (match?.gap?.kind==="external") return {target:owner,gap:match.gap};
    if (Node.isCallExpression(base)) return {target:owner,gap:{kind:"dynamic",...location(target.file,base)}};
    const parent=match?.declaration && classes.byDeclaration.get(match.declaration);
    if (!parent) break;
    target=parent;
  }
  return {target:owner,gap:{kind:"unresolved"}};
}

function ensureClass(name: string, classes: ClassRegistry, file: string, addNode: NodeAdder, fallbackType: GraphNodeType = "provider") {
  const existing = resolveClass(name, classes, file);
  if (existing) return existing;
  return placeholder(name,classes,file,addNode,fallbackType);
}

function placeholder(name:string, classes:ClassRegistry, file:string, addNode:NodeAdder, fallbackType:GraphNodeType):ClassInfo {
  const type = inferType(name, fallbackType);
  const ambiguous = classes.byName.has(name);
  const inferred = { name, id: ambiguous ? `${type}:${name}@unresolved:${file}` : `${type}:${name}`, type, file, declaration: undefined as unknown as ClassDeclaration, constructorTypes: new Map<string, string>(), injectionTokens: new Map<string, string>(), repositoryEntities: new Map<string, string>(), sequelizeModels: new Map<string, string>(), queueTokens: new Map<string, string>() };
  addNode({ id: inferred.id, type, label: name, name, file, framework: "nestjs", language: "typescript", confidence: 0.7, source: "heuristic" });
  return inferred;
}

function inferType(name: string, fallback: GraphNodeType): GraphNodeType {
  if (/UseCase$/i.test(name)) return "use_case";
  if (/(?:Port|Gateway)$/i.test(name)) return "port";
  if (/Adapter$/i.test(name)) return "adapter";
  if (name.endsWith("Service")) return "service";
  if (name.endsWith("Controller")) return "controller";
  if (name.endsWith("Module")) return "module";
  if (name.endsWith("Dto")) return "dto";
  if (name.endsWith("Guard")) return "guard";
  if (name.endsWith("Pipe")) return "pipe";
  if (name.endsWith("Interceptor")) return "interceptor";
  if (name.endsWith("Repository")) return "repository";
  if (name.endsWith("Processor")) return "processor";
  return fallback;
}

function parseAsyncClass(info: ClassInfo, addNode: NodeAdder, addEdge: EdgeAdder) {
  const processor = info.declaration.getDecorator("Processor");
  if (!processor) return;
  const queueName = expressionValue(processor.getArguments()[0]) || info.name;
  const queueId = addQueueNode(queueName, info.file, addNode);
  addEdge(queueId, info.id, "processes", { decorator: "Processor", queue: queueName });
}

function parseCqrsHandler(info: ClassInfo, addNode: NodeAdder, addEdge: EdgeAdder) {
  const definitions = [
    ["CommandHandler", "command"], ["QueryHandler", "query"], ["EventsHandler", "event"],
  ] as const;
  for (const [decoratorName, kind] of definitions) {
    const decorator = info.declaration.getDecorator(decoratorName);
    if (!decorator) continue;
    const messageName = referencedTypeNames(decorator.getArguments()[0]?.getText() ?? "")[0];
    if (!messageName) continue;
    const messageId = addCqrsMessage(messageName, kind, info.file, addNode);
    addEdge(messageId, info.id, "delivers_to", {
      transport: "nestjs-cqrs", decorator: decoratorName, handler: info.name,
      evidence: nodeEvidence(decorator, info.file, "nestjs.cqrs-handler"),
    });
  }
}

function parseCqrsCalls(info: ClassInfo, method: MethodDeclaration, methodId: string, addNode: NodeAdder, addEdge: EdgeAdder) {
  for (const call of method.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const match = memberExpression(call.getExpression()).match(/^this\.([A-Za-z_$][\w$]*)\.(execute|publish|publishAll)$/);
    if (!match) continue;
    const [, property, operation] = match;
    const typeName = info.constructorTypes.get(property) ?? "";
    const kind = /CommandBus/i.test(typeName) ? "command" : /QueryBus/i.test(typeName) ? "query" : /EventBus/i.test(typeName) ? "event" : null;
    if (!kind) continue;
    const firstArgument = call.getArguments()[0];
    const argumentsToInspect = operation === "publishAll" && firstArgument && Node.isArrayLiteralExpression(firstArgument)
      ? firstArgument.getElements()
      : call.getArguments();
    for (const argument of argumentsToInspect) {
      const messageName = argument.getText().match(/new\s+([A-Z][A-Za-z0-9_$]*)|^([A-Z][A-Za-z0-9_$]*)$/)?.slice(1).find(Boolean);
      if (!messageName) continue;
      const messageId = addCqrsMessage(messageName, kind, info.file, addNode);
      addEdge(methodId, messageId, "triggers", {
        transport: "nestjs-cqrs", bus: typeName, operation,
        evidence: nodeEvidence(call, info.file, "nestjs.cqrs-bus-call"),
      });
    }
  }
}

function addCqrsMessage(name: string, kind: "command" | "query" | "event", file: string, addNode: NodeAdder): string {
  const id = `provider:cqrs:${kind}:${name}`;
  addNode({
    id, type: "provider", label: name, name, file, framework: "nestjs-cqrs", source: "ast", confidence: 1,
    metadata: { role: `cqrs_${kind}`, cqrsType: kind },
  });
  return id;
}

function parseAsyncConsumer(
  info: ClassInfo,
  method: MethodDeclaration,
  methodId: string,
  addNode: NodeAdder,
  addEdge: EdgeAdder,
  files:ClassRegistry["fileNames"],
) {
  const processor = info.declaration.getDecorator("Processor");
  if (processor && method.getName() === "process" && !method.getDecorator("Process")) {
    const queueName = expressionValue(processor.getArguments()[0]) || info.name;
    const queueId = addQueueNode(queueName, info.file, addNode);
    addEdge(queueId, methodId, "delivers_to", { transport: "bullmq", processor: info.name, handler: method.getName(), job: "any" });
  }
  for (const {name,args,decorator} of decoratorUses(method,files)) {
    if (name === "OnEvent") {
      const topic = expressionValue(args[0]);
      if (!topic) continue;
      const topicId = addMessageTopic(topic, info.file, addNode, addEdge, "event-emitter");
      addEdge(topicId, methodId, "delivers_to", {
        transport: "event-emitter", decorator: "OnEvent", consumer: info.name, handler: method.getName(),
        evidence: nodeEvidence(decorator, info.file, "event-emitter.consumer"),
      });
      continue;
    }
    if (["MessagePattern", "EventPattern"].includes(name)) {
      const pattern = args[0];
      const prefix=prefixedTopic(pattern,files);
      const topic = prefix ? "${"+prefix.key+"}"+prefix.suffix : expressionValue(pattern);
      if (!topic) continue;
      const argument=args[1];
      const declaredTransport=argument?.getText().match(/^Transport\.([A-Z0-9_]+)$/)?.[1].toLowerCase();
      const transport = declaredTransport ?? (isObjectPattern(pattern) ? "nest-microservice" : "kafka");
      const topicId = addMessageTopic(topic, info.file, addNode, addEdge, transport);
      addEdge(topicId, methodId, "delivers_to", {
        transport,
        decorator: name,
        literalPattern: !!pattern && Node.isStringLiteral(pattern), declaredTransport, prefix,
        consumer: info.name,
        handler: method.getName(),
        evidence: nodeEvidence(decorator, info.file, "nestjs.message-consumer"),
      });
      continue;
    }
    if (["RabbitSubscribe", "RabbitRPC"].includes(name)) {
      const options = args[0]?.getText() ?? "";
      const exchange = options.match(/exchange\s*:\s*['"`]([^'"`]+)['"`]/)?.[1] ?? "default";
      const routingKey = options.match(/routingKey\s*:\s*['"`]([^'"`]+)['"`]/)?.[1] ?? method.getName();
      const queueName = options.match(/queue\s*:\s*['"`]([^'"`]+)['"`]/)?.[1];
      const brokerId = addMessageBroker("rabbitmq", addNode);
      const topicId = addMessageTopic(`${exchange}:${routingKey}`, info.file, addNode, addEdge, "rabbitmq");
      addEdge(topicId, methodId, "delivers_to", { transport: "rabbitmq", exchange, routingKey, handler: method.getName() });
      if (queueName) {
        const queueId = addQueueNode(queueName, info.file, addNode, "rabbitmq");
        addEdge(brokerId, queueId, "contains", { transport: "rabbitmq" });
        addEdge(queueId, methodId, "delivers_to", { transport: "rabbitmq", exchange, routingKey });
      }
      continue;
    }
    if (decorator.getName() !== "Process") continue;
    const processor = info.declaration.getDecorator("Processor");
    const queueName = expressionValue(processor?.getArguments()[0]) || info.name;
    const jobName = processJobName(decorator) || method.getName();
    const queueId = addQueueNode(queueName, info.file, addNode);
    addEdge(queueId, methodId, "delivers_to", {
      transport: "bull",
      decorator: "Process",
      literalQueue: !!processor?.getArguments()[0] && Node.isStringLiteral(processor.getArguments()[0]),
      literalJob: !!decorator.getArguments()[0] && Node.isStringLiteral(decorator.getArguments()[0]),
      processor: info.name,
      handler: method.getName(),
      job: jobName,
    });
  }
}

function parseAsyncProducerCall(
  info: ClassInfo,
  call: CallExpression,
  link: (call: Node, to: string, type: GraphEdge["type"], metadata: Record<string, unknown>) => void,
  addNode: NodeAdder,
  addEdge: EdgeAdder,
  files:ClassRegistry["fileNames"],
): boolean {
  const expression = memberExpression(call.getExpression());
  const messageCall = expression.match(/^this\.([A-Za-z_$][\w$]*)\.(emit|emitAsync|send|publish|sendBatch)$/);
  if (messageCall) {
    const [, property, operation] = messageCall;
    const typeName = info.constructorTypes.get(property) ?? "";
    const eventEmitter = /EventEmitter/i.test(typeName) || /eventEmitter/i.test(property);
    if (isMessageClient(property, typeName, info) || eventEmitter) {
      const prefix=prefixedTopic(call.getArguments()[0],files);
      const topic = prefix ? "${"+prefix.key+"}"+prefix.suffix : callDestination(call, ["topic", "pattern", "routingKey"]);
      if (!topic) return false;
      const transport = eventEmitter ? "event-emitter" : messageTransport(property, typeName, info) ?? "nest-microservice";
      const topicId = addMessageTopic(topic, info.file, addNode, addEdge, transport);
      link(call, topicId, "publishes_to", {
        transport, operation, client: property, relationshipKey:property+"."+operation, literalTopic: Node.isStringLiteral(call.getArguments()[0]), prefix,
        evidence: nodeEvidence(call, info.file, "messaging.producer-call"),
      });
      return true;
    }
  }

  const rabbitCall = expression.match(/^this\.([A-Za-z_$][\w$]*)\.(publish|sendToQueue)$/);
  if (rabbitCall) {
    const [, property, operation] = rabbitCall;
    const typeName = info.constructorTypes.get(property) ?? "";
    if (/Channel|Rabbit|Amqp/i.test(`${property} ${typeName}`)) {
      const args = call.getArguments();
      const destination = operation === "publish"
        ? `${expressionValue(args[0])}:${expressionValue(args[1])}`
        : expressionValue(args[0]);
      if (!destination) return false;
      const topicId = addMessageTopic(destination, info.file, addNode, addEdge, "rabbitmq");
      link(call, topicId, "publishes_to", {
        transport: "rabbitmq", operation, client: property,
        evidence: nodeEvidence(call, info.file, "rabbitmq.producer-call"),
      });
      return true;
    }
  }

  return false;
}

function callDestination(call: CallExpression, keys: string[]): string {
  const argument = call.getArguments()[0];
  if (!argument) return "";
  if (Node.isObjectLiteralExpression(argument)) {
    for (const key of keys) {
      const property = argument.getProperty(key);
      if (property && Node.isPropertyAssignment(property)) {
        const value = expressionValue(property.getInitializer());
        if (value) return value;
      }
    }
  }
  return expressionValue(argument);
}

function addMessageBroker(transport: string, addNode: NodeAdder): string {
  const id = `message_broker:${transport}`;
  const label = transport === "kafka" ? "Kafka" : transport === "nats" ? "NATS" : transport === "rabbitmq" ? "RabbitMQ" : transport === "event-emitter" ? "In-process events" : "NestJS messaging";
  addNode({ id, type: "message_broker", label, name: label, framework: "nestjs", source: "ast", confidence: 1, metadata: { transport } });
  return id;
}

function addMessageTopic(topic: string, file: string, addNode: NodeAdder, addEdge: EdgeAdder, transport = "kafka"): string {
  const id = `message_topic:${cleanToken(topic)}`;
  const brokerId = addMessageBroker(transport, addNode);
  addNode({ id, type: "message_topic", label: topic, name: topic, file, framework: "nestjs", source: "ast", confidence: 1, metadata: { transport, topic } });
  addEdge(brokerId, id, "contains", { transport });
  return id;
}

function addQueueNode(queue: string, file: string, addNode: NodeAdder, transport = "bull"): string {
  const id = `queue:${cleanToken(queue)}`;
  addNode({ id, type: "queue", label: queue, name: queue, file, framework: "nestjs", source: "ast", confidence: 1, metadata: { transport, queue } });
  return id;
}

function addOrmIndex(tableId: string, tableName: string, decorator: Decorator, file: string, forceUnique: boolean, addNode: NodeAdder, addEdge: EdgeAdder, fallbackColumns: string[] = []) {
  const args = decorator.getArguments().map((argument) => argument.getText());
  const configuredName = args
    .map((value) => value.match(/\bname\s*:\s*['"`]([^'"`]+)['"`]/)?.[1])
    .find(Boolean)
    ?? args.find((value) => /^['"`]/.test(value))?.replace(/^['"`]|['"`]$/g, "");
  const configuredColumns = args.flatMap((value) => {
    const explicit = value.match(/\b(?:fields|columns)\s*:\s*\[([\s\S]*?)\]/)?.[1]
      ?? (/^\s*\[/.test(value) ? value : "");
    return [...explicit.matchAll(/['"`]([A-Za-z_$][\w$]*)['"`]/g)].map((match) => match[1]);
  });
  const columns = fallbackColumns.length ? fallbackColumns : configuredColumns;
  const unique = forceUnique || args.some((value) => /unique\s*:\s*true/.test(value));
  const name = configuredName || `${unique ? "uniq" : "idx"}_${tableName}_${columns.join("_") || "custom"}`;
  const id = `index:${tableName}.${name}`;
  addNode({ id, type: "index", label: name, name, file, framework: "typeorm", source: "ast", confidence: 1, metadata: { columns, unique, decorator: decorator.getName() } });
  addEdge(id, tableId, "indexes");
}

function isMessageClient(parameter: string, typeName: string, info?: ClassInfo): boolean {
  return messageTransport(parameter, typeName, info) !== null;
}

function messageTransport(parameter: string, typeName: string, info?: ClassInfo): string | null {
  if (/kafka/i.test(parameter) || /ClientKafka|KafkaClient|KAFKA/i.test(typeName)) return "kafka";
  if (info && /^(Producer|Consumer)$/i.test(typeName) && importsPackage(info, typeName, "kafkajs")) return "kafka";
  if (/ClientProxy|MessageClient|MicroserviceClient/i.test(typeName)) return "nest-microservice";
  return null;
}

function importsPackage(info: ClassInfo, importedName: string, packageName: string): boolean {
  return info.declaration.getSourceFile().getImportDeclarations().some((declaration) => {
    if (declaration.getModuleSpecifierValue() !== packageName) return false;
    return declaration.getNamedImports().some((item) => [item.getName(), item.getAliasNode()?.getText()].includes(importedName));
  });
}

function tokenId(token: string, classes: ClassRegistry, scopeId: string) {
  const id = "provider:" + cleanToken(token);
  const bindings = classes.providerBindings.get(token);
  return bindings && (bindings.length > 1 || bindings[0].moduleId !== scopeId) ? id + "@" + scopeId : id;
}

// A class can itself be the Nest injection token. Match declaration identity,
// including aliases, and only accept a single provider in the owning module.
function methodProvider(info:ClassInfo,typeName:string,property:string,classes:ClassRegistry):
    {binding?:ProviderBinding;blocked?:MethodGap} {
  if (typeName==="Array") return {blocked:{kind:"collection"}};
  const token=info.injectionTokens.get(property);
  if (!token && info.ambiguousTypes?.has(property)) return {blocked:{kind:"ambiguous"}};
  const explicit=info.injectionClasses?.get(property);
  const source=info.declaration.getSourceFile();
  const classToken=explicit && classes.lookup(source,explicit)?.declaration;
  let bindings:ProviderBinding[];
  if (token && !classToken) {
    if (!classes.providerBindings.has(token)) {
      return classes.lookup(source,typeName)?.declaration ? {blocked:{kind:"binding"}} : {};
    }
    if ((classes.scopes.owners.get(info.id)?.size ?? 0)>1) return {blocked:{kind:"ambiguous"}};
    bindings=localBindings(info,token,classes).filter(b=>!b.providedClass);
    // Two Symbol() calls with identical names still define different tokens.
    const arg=explicit && info.declaration.getConstructors()[0]?.getParameter(property)?.getDecorator("Inject")?.getArguments()[0];
    const value=arg ? staticValue(arg,classes.fileNames) : undefined;
    const symbol=(node?:Node)=>Node.isCallExpression(node) && node.getExpression().getText()==="Symbol";
    bindings=bindings.filter(b=>!(symbol(value) || symbol(b.tokenValue)) || value===b.tokenValue);
  } else {
    const declaration=classToken || classes.lookup(source,typeName)?.declaration;
    if (classToken && explicit!==typeName && !classes.classBindings.has(classToken)) return {blocked:{kind:"binding"}};
    if (!declaration) return {};
    const candidates=classes.classBindings.get(declaration);
    if (!candidates) return {};
    let owners=classes.scopes.owners.get(info.id);
    const factories=classes.classBindings.get(info.declaration);
    if (!owners?.size && factories?.length===1 && factories[0].forwarded?.get(property)===declaration) {
      owners=new Set([factories[0].moduleId]);
    }
    if (!owners?.size) return {};
    bindings=candidates.filter(b=>owners.has(b.moduleId));
    // Nest resolves a local token first. Cross a direct module import only
    // when it explicitly exports that same class declaration, not a namesake.
    if (!bindings.length && owners.size===1) {
      const owner=[...owners][0];
      const id=classes.byDeclaration.get(declaration)?.id;
      if (!id || classes.scopes.owners.get(id)?.has(owner))return {};
      const suppliers=[...classes.scopes.imports.get(owner)??[]].filter(moduleId=>
        classes.scopes.exports.get(moduleId)?.has(id));
      if (suppliers.length>1)return {blocked:{kind:"ambiguous"}};
      if (suppliers.length===1)bindings=candidates.filter(b=>b.moduleId===suppliers[0]);
    }
    if (!bindings.length) return {};
    if (owners.size!==1) return {blocked:{kind:"ambiguous"}};
  }
  if (bindings.length!==1 || !bindings[0].implementation)
    return {blocked:{kind:bindings.length>1 ? "ambiguous" : "binding"}};
  const binding=bindings[0];
  if (binding.strategy==="useExisting") {
    const origin=classes.sourceFiles.get(binding.file);
    const existing=origin && classes.lookup(origin,binding.implementation!)?.declaration;
    if (!existing || classes.classBindings.get(existing)?.some(b=>b.moduleId===binding.moduleId)) return {blocked:{kind:"binding"}};
  }
  return {binding};
}

function localBindings(info: ClassInfo, token: string, classes: ClassRegistry) {
  const bindings = classes.providerBindings.get(token) ?? [];
  const { owners, imports } = classes.scopes;
  const modules = owners.get(info.id);
  if (!modules?.size) return [];
  const local = bindings.filter(b => modules.has(b.moduleId));
  if (local.length) return local;
  return bindings.filter(b => [...modules].some(owner => imports.get(owner)?.has(b.moduleId)));
}

function addProviderToken(token: string, file: string, addNode: NodeAdder, id: string): string {
  addNode({ id, type: "provider", label: token, name: token, file, framework: "nestjs", source: "config", confidence: 1, metadata: { injectionToken: true, token } });
  return id;
}

function nodeEvidence(node: Node, file: string, rule: string, expression?: string): Record<string, unknown> {
  return {
    rule,
    file,
    startLine: node.getStartLineNumber(),
    endLine: node.getEndLineNumber(),
    ...(expression ? { expression: expression.slice(0, 300) } : {}),
  };
}

function processJobName(decorator: Decorator): string {
  const argument = decorator.getArguments()[0];
  if (!argument) return "";
  if (Node.isObjectLiteralExpression(argument)) {
    const property = argument.getProperty("name");
    if (property && Node.isPropertyAssignment(property)) return expressionValue(property.getInitializer());
  }
  return expressionValue(argument);
}

function isObjectPattern(node?: Node, seen = new Set<Node>()): boolean {
  if (!node || seen.has(node)) return false;
  seen.add(node);
  if (Node.isObjectLiteralExpression(node)) return true;
  if (!Node.isIdentifier(node)) return false;
  return node.getDefinitions().some((definition) => {
    const declaration = definition.getDeclarationNode();
    return Boolean(declaration && Node.isVariableDeclaration(declaration) && isObjectPattern(declaration.getInitializer(), seen));
  });
}

function expressionValue(node?: Node, seen = new Set<Node>()): string {
  if (!node || seen.has(node)) return "";
  seen.add(node);
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node) || Node.isNumericLiteral(node)) {
    return node.getLiteralText();
  }
  if (Node.isTemplateExpression(node)) {
    let value = node.getHead().getLiteralText();
    for (const span of node.getTemplateSpans()) value += expressionValue(span.getExpression(), seen) + span.getLiteral().getLiteralText();
    return value;
  }
  if (Node.isCallExpression(node) && /(?:^|\.)getKafkaTopicPrefix$/.test(node.getExpression().getText())) {
    return "${KAFKA_ENV_PREFIX}";
  }
  if (Node.isObjectLiteralExpression(node)) {
    const values = node.getProperties().flatMap((property) => {
      if (!Node.isPropertyAssignment(property)) return [];
      return [`${property.getName()}:${expressionValue(property.getInitializer(), seen)}`];
    });
    if (values.length) return values.join(",");
  }
  if (Node.isIdentifier(node)) {
    for (const definition of node.getDefinitions()) {
      const declaration = definition.getDeclarationNode();
      if (declaration && Node.isVariableDeclaration(declaration)) {
        const value = expressionValue(declaration.getInitializer(), seen);
        if (value) return value;
      }
    }
  }
  if (Node.isPropertyAccessExpression(node)) {
    for (const definition of node.getNameNode().getDefinitions()) {
      const declaration = definition.getDeclarationNode();
      if (declaration && Node.isVariableDeclaration(declaration)) {
        const value = expressionValue(declaration.getInitializer(), seen);
        if (value) return value;
      }
    }
  }
  if (Node.isBinaryExpression(node) && node.getOperatorToken().getText() === "+") {
    const left = expressionValue(node.getLeft(), seen);
    const right = expressionValue(node.getRight(), seen);
    if (left || right) return left + right;
  }
  const text = node.getText().replace(/^['"`]|['"`]$/g, "").trim();
  return text.length <= 160 ? text : text.slice(0, 157) + "...";
}

function extractEnvNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const match of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) names.add(match[1]);
  for (const match of text.matchAll(/process\.env\s*\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\]/g)) names.add(match[1]);
  for (const match of text.matchAll(/(?:configService|this\.configService)\.get(?:<[^>]+>)?\s*\(\s*["'`]([A-Z][A-Z0-9_]*)["'`]/g)) names.add(match[1]);
  for (const match of text.matchAll(/\{([^}]+)\}\s*=\s*process\.env/g)) {
    for (const item of match[1].split(",")) {
      const name = item.trim().match(/^([A-Z][A-Z0-9_]*)/)?.[1];
      if (name) names.add(name);
    }
  }
  return names;
}

function findTableId(modelName: string, addNode: NodeAdder): string {
  const name = modelName.charAt(0).toUpperCase() + modelName.slice(1);
  const id = `table:${name}`;
  addNode({ id, type: "table", label: name, name, framework: "prisma", source: "heuristic", confidence: 0.9 });
  return id;
}

function decoratorString(decorator?: Decorator): string {
  const argument = decorator?.getArguments()[0];
  if (!argument) return "";
  return argument.getText().replace(/^['"`]|['"`]$/g, "");
}

function decoratorDirectString(decorator?: Decorator): string {
  const argument = decorator?.getArguments()[0];
  if (!argument || (!Node.isStringLiteral(argument) && !Node.isNoSubstitutionTemplateLiteral(argument))) return "";
  return expressionValue(argument);
}

function decoratorOptionText(decorator: Decorator, option: string): string {
  const argument = decorator.getArguments()[0];
  if (!argument || !Node.isObjectLiteralExpression(argument)) return "";
  const property = argument.getProperty(option);
  if (!property || !Node.isPropertyAssignment(property)) return "";
  return property.getInitializer()?.getText() ?? "";
}

function decoratorOptionString(decorator: Decorator, option: string): string {
  const argument = decorator.getArguments()[0];
  if (!argument || !Node.isObjectLiteralExpression(argument)) return "";
  const property = argument.getProperty(option);
  if (!property || !Node.isPropertyAssignment(property)) return "";
  return expressionValue(property.getInitializer());
}

function sequelizeAssociationForeignKey(decorator: Decorator): string {
  const argument = decorator.getArguments()[1];
  if (!argument) return "";
  if (Node.isStringLiteral(argument) || Node.isNoSubstitutionTemplateLiteral(argument)) return expressionValue(argument);
  if (!Node.isObjectLiteralExpression(argument)) return "";
  const property = argument.getProperty("foreignKey");
  return property && Node.isPropertyAssignment(property) ? expressionValue(property.getInitializer()) : "";
}

function sequelizeColumnName(property: PropertyDeclaration): string {
  const column = property.getDecorator("Column");
  return (column && decoratorOptionString(column, "field")) || property.getName();
}

function typeOrmColumnName(property: PropertyDeclaration): string {
  const column = property.getDecorators().find((item) => ["Column", "PrimaryColumn", "PrimaryGeneratedColumn"].includes(item.getName()));
  return (column && decoratorOptionString(column, "name")) || property.getName();
}

function typeOrmPrimaryColumn(entityName: string, classes: ClassRegistry, file?: string): string {
  const entity = resolveClass(entityName, classes, file);
  const primary = entity?.declaration.getProperties().find((property) => Boolean(property.getDecorator("PrimaryColumn") || property.getDecorator("PrimaryGeneratedColumn")));
  return primary ? typeOrmColumnName(primary) : "id";
}

function prismaRelationColumns(options: string, key: string): string[] {
  const match = options.match(new RegExp(`${key}\\s*:\\s*\\[([^\\]]*)\\]`));
  return (match?.[1] ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}

function sequelizePrimaryColumn(modelName: string, classes: ClassRegistry, file?: string): string {
  const model = resolveClass(modelName, classes, file);
  const primary = model?.declaration.getProperties().find((property) => {
    const column = property.getDecorator("Column");
    return Boolean(property.getDecorator("PrimaryKey") || (column && decoratorOptionText(column, "primaryKey") === "true"));
  });
  return primary ? sequelizeColumnName(primary) : "id";
}

function simpleType(value: string): string {
  return value.replace(/^typeof\s+/, "").split(/[<|&\[\].]/)[0].trim().split(".").at(-1) ?? value;
}

function location(file: string, node: Node) {
  return { file, startLine: node.getStartLineNumber(), endLine: node.getEndLineNumber() };
}

function relativePath(root: string, file: string): string {
  return relative(resolve(root), resolve(file)).replaceAll("\\", "/");
}

function dtoFields(declaration: ClassDeclaration) {
  return declaration.getProperties().map((property) => ({
    name: property.getName(),
    type: valueTypeText(property),
    optional: property.hasQuestionToken(),
    validators: property.getDecorators().map((decorator) => decorator.getName()),
  }));
}

// Index only immutable top-level callables in scanned implementation files.
// TypeScript resolves renames, barrel exports and shadowing. Never join on name.
type Helper = FunctionDeclaration | import("ts-morph").ArrowFunction | import("ts-morph").FunctionExpression;
function helperIndex(files:Map<SourceFile,string>) {
  const ids=new Map<Node,string>();
  const byFile=new Map<SourceFile,{id:string;name:string;body:Helper}[]>();
  for (const [source,file] of files) {
    if(isTestSource(file) || source.isDeclarationFile())continue;
    const functions:{id:string;name:string;body:Helper}[]=[];
    const register=(node:Node,name:string,body:Helper)=>{
      const id="function:"+file+":"+name;
      functions.push({id,name,body});
      ids.set(node,id);
    };
    for(const fn of source.getFunctions()) {
      const name=fn.getName();
      if(name && fn.getBody())register(fn,name,fn);
    }
    for(const statement of source.getVariableStatements()) {
      if(statement.getDeclarationKind()!=="const")continue;
      for(const d of statement.getDeclarations()) {
        const init=d.getInitializer();
        if(Node.isIdentifier(d.getNameNode()) && (Node.isArrowFunction(init)||Node.isFunctionExpression(init)))
          register(d,d.getName(),init);
      }
    }
    if(functions.length)byFile.set(source,functions);
  }
  function resolve(call:CallExpression) {
    const fn=call.getExpression();
    if(Node.isPropertyAccessExpression(fn)) {
      const receiver=fn.getExpression();
      if(!Node.isIdentifier(receiver) || !receiver.getSymbol()?.getDeclarations().some(d=>Node.isNamespaceImport(d) && !d.getParent().isTypeOnly()))return;
    } else if(!Node.isIdentifier(fn))return;
    const symbol=fn.getSymbol();
    if(!symbol)return;
    const local=symbol.getDeclarations();
    if(local.some(d=>(Node.isImportClause(d) && d.isTypeOnly()) ||
      (Node.isImportSpecifier(d) && (d.isTypeOnly() || d.getImportDeclaration().isTypeOnly()))))return;
    const target=symbol.getAliasedSymbol() ?? symbol;
    const choices=target.getDeclarations().filter(d=>ids.has(d));
    if(choices.length!==1)return;
    const declaration=choices[0];
    if(declaration.getSourceFile()!==call.getSourceFile() && Node.isIdentifier(fn) &&
      !local.some(d=>Node.isImportSpecifier(d) || Node.isImportClause(d)))return;
    return ids.get(declaration);
  }
  return {byFile,resolve};
}

function parseFunctions(sourceFile: SourceFile, file: string, helpers:ReturnType<typeof helperIndex>, addNode: NodeAdder, addEdge: EdgeAdder) {
  for (const {id,name,body} of helpers.byFile.get(sourceFile) ?? []) {
    addNode(functionNode(body,id,file,name));
    addEdge("file:"+file,id,"declares");
    if(Node.isFunctionDeclaration(body) && isCustomDecorator(body.getText()))addDecoratorNode(name,file,body,addNode,addEdge);
    const sites=new Map<string,ReturnType<typeof callSite>[]>();
    for(const call of body.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const target=helpers.resolve(call);
      if(!target)continue;
      const site=callSite(call,body,file);
      if(site.stopped)continue;
      const list=sites.get(target) ?? [];
      list.push(site);
      sites.set(target,list);
    }
    for(const [target,callSites] of sites)addEdge(id,target,"calls",{via:"function",callSites});
  }
  for (const declaration of sourceFile.getVariableDeclarations()) {
    const name = declaration.getName();
    if (!isCustomDecorator(declaration.getInitializer()?.getText() ?? "")) continue;
    addDecoratorNode(name, file, declaration, addNode, addEdge);
  }
}

function isCustomDecorator(text: string): boolean {
  return /\b(?:createParamDecorator|SetMetadata|applyDecorators)\s*\(/.test(text);
}

function addDecoratorNode(name: string, file: string, declaration: Node, addNode: NodeAdder, addEdge: EdgeAdder) {
  const id = `decorator:${name}`;
  addNode({
    id, type: "decorator", label: name, name, file, language: "typescript", framework: "nestjs",
    source: "ast", confidence: 1, sourceLocation: location(file, declaration),
    metadata: { sourcePreview: sourcePreview(declaration) },
  });
  addEdge(`file:${file}`, id, "declares");
}

function functionNode(declaration: Helper, id: string, file: string,name:string): GraphNode {
  return {
    id, type: "function", label:name, name, file,
    language: "typescript", source: "ast", confidence: 1, sourceLocation: location(file, declaration),
    metadata: {
      parameters: declaration.getParameters().map((parameter) => ({ name: parameter.getName(), type: parameter.getTypeNode()?.getText() ?? "unknown" })),
      returnType: Node.isFunctionDeclaration(declaration) ? returnTypeText(declaration) : declaration.getReturnTypeNode()?.getText(),
      rules: codeRules(declaration),
      sourcePreview: sourcePreview(declaration),
    },
  };
}

function parseBootstrapGlobals(sourceFile: SourceFile, file: string, classes: ClassRegistry, addNode: NodeAdder, addEdge: EdgeAdder) {
  const globals = new Map<string, GraphNodeType>([
    ["useGlobalGuards", "guard"], ["useGlobalPipes", "pipe"],
    ["useGlobalInterceptors", "interceptor"], ["use", "middleware"],
  ]);
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const method = call.getExpression().getText().split(".").at(-1) ?? "";
    const type = globals.get(method);
    if (!type) continue;
    for (const argument of call.getArguments()) {
      const name = argument.getText().match(/[A-Z][A-Za-z0-9_$]*/)?.[0];
      if (!name) continue;
      const target = ensureClass(name, classes, file, addNode, type);
      addEdge("project:root", target.id, "decorates", { global: true, bootstrapMethod: method });
    }
  }
}

function importedPackageName(specifier: string): string | null {
  if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:")) return null;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function cleanToken(value: string): string {
  const unquoted = value.replace(/^['"`]|['"`]$/g, "");
  return unquoted.replace(/[^A-Za-z0-9_.$:@/-]+/g, "_").replace(/^_+|_+$/g, "") || "provider";
}

function referencedTypeNames(value: string): string[] {
  const ignored = new Set(["Promise", "Array", "Record", "Partial", "Readonly", "Observable", "String", "Number", "Boolean", "Date"]);
  return [...new Set(value.match(/[A-Z][A-Za-z0-9_$]*/g) ?? [])].filter((name) => !ignored.has(name));
}

function tableForEntity(entityName: string, classes: ClassRegistry, file?: string): { id: string; name: string } {
  const entity = resolveClass(entityName, classes, file);
  const tableName = entity?.type === "entity" ? (decoratorString(entity.declaration.getDecorator("Entity")) || entityName) : entityName;
  return { id: `table:${tableName}`, name: tableName };
}

function tableForSequelizeModel(modelName: string, classes: ClassRegistry, file?: string): { id: string; name: string } {
  const model = resolveClass(modelName, classes, file);
  const decorator = model?.declaration.getDecorator("Table");
  const tableName = decorator ? (decoratorOptionString(decorator, "tableName") || decoratorDirectString(decorator) || modelName) : modelName;
  return { id: `table:${tableName}`, name: tableName };
}

type NodeAdder = (node: GraphNode) => void;
type EdgeAdder = (
  from: string,
  to: string,
  type: GraphEdge["type"],
  metadata?: Record<string, unknown>,
  source?: GraphEdge["source"],
  confidence?: number,
) => void;

// Evidence of an outbox write is deliberately separate from a broker publication.
function outboxWrites(method:MethodDeclaration,file:string) {
  if (!/outbox/i.test(method.getText())) return;
  const writes=[];
  for (const call of method.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const store=memberExpression(call.getExpression()).match(/^this\.((?:\w+\.)?\w*outbox\w*)\.(?:save|insert|create)$/i)?.[1];
    if (!store) continue;
    let object=call.getArguments()[0];
    if (!Node.isObjectLiteralExpression(object)) continue;
    const data=object.getProperty("data");
    if (data && Node.isPropertyAssignment(data)) object=data.getInitializerOrThrow();
    if (!Node.isObjectLiteralExpression(object) || object.getProperties().some(p=>!Node.isPropertyAssignment(p) ||
        Node.isComputedPropertyName(p.getNameNode()))) continue;
    const fields=object.getProperties().filter(p=>Node.isPropertyAssignment(p) && ["topic","eventType"].includes(p.getName()));
    if (fields.length!==1 || !Node.isPropertyAssignment(fields[0])) continue;
    const value=fields[0].getInitializer();
    if (!value || !Node.isStringLiteral(value) || !/^[\w.-]+$/.test(value.getLiteralText())) continue;
    const site=callSite(call,method,file);
    if (site.stopped || site.context.includes("callback")) continue;
    writes.push({store,topic:value.getLiteralText(),startLine:site.startLine,endLine:site.endLine});
  }
  return writes.length ? writes : undefined;
}
