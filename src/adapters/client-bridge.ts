import { ts } from "ts-morph";

type Ref={name:string;file:string};
export type BridgeFacts={
  map?:{name:string;line:number};
  routes?:Map<string,{name:string;line:number}>;
  operations?:{hook:string;line:number}[];
};

const id=(n?:ts.Node)=>n && ts.isIdentifier(n)?n.text:undefined;
function prop(n:ts.Node) {
  return ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) ?
    id(n.name)??(ts.isStringLiteral(n.name)?n.name.text:undefined):undefined;
}

// Resolve a provider only if its hook belongs to the rendered context and
// the Apollo adapter is supplied as the fetch implementation in that provider.
export function providers(ast:ts.SourceFile,imports:Map<string,Ref>,line:(node:ts.Node)=>number) {
  const result=new Map<string,BridgeFacts["map"]>();
  const decls=new Map<string,ts.Expression>();
  for(const s of ast.statements)if(ts.isVariableStatement(s) && s.declarationList.flags & ts.NodeFlags.Const) {
    for(const d of s.declarationList.declarations)if(ts.isIdentifier(d.name) && d.initializer)decls.set(d.name.text,d.initializer);
  }
  function isFactory(n:ts.Node|undefined,name:string):n is ts.CallExpression {
    return !!n && ts.isCallExpression(n) && imports.get(id(n.expression)??"")?.name===name;
  }
  // Server-rendered apps can construct an OpenAPI client directly, without
  // a context. Require the exact adapter binding in the returned options.
  for(const fn of ast.statements) {
    if(!ts.isFunctionDeclaration(fn) || !fn.name || !fn.body)continue;
    const returns=fn.body.statements.filter(ts.isReturnStatement);
    const out=returns[0]?.expression;
    if(returns.length!==1 || !out || !ts.isCallExpression(out) ||
      imports.get(id(out.expression)??"")?.file!=="openapi-fetch")continue;
    const options=out.arguments[0];
    if(!options || !ts.isObjectLiteralExpression(options))continue;
    const props=options.properties.filter(p=>prop(p)==="fetch");
    const fetch=props[0];
    if(props.length!==1 || !ts.isPropertyAssignment(fetch))continue;
    const receiver=ts.isCallExpression(fetch.initializer)?id(fetch.initializer.arguments[0]):id(fetch.initializer);
    if(!receiver)continue;
    for(const stmt of fn.body.statements)if(ts.isVariableStatement(stmt) && stmt.declarationList.flags & ts.NodeFlags.Const) {
      for(const d of stmt.declarationList.declarations) {
        if(id(d.name)!==receiver || !d.initializer || d.end>out.pos)continue;
        const adapter=ts.isConditionalExpression(d.initializer)?d.initializer.whenTrue:d.initializer;
        if(!isFactory(adapter,"createApolloFetchAdapterFn"))continue;
        const name=id(adapter.arguments[1]);
        if(name && imports.has(name))result.set(fn.name.text,{name,line:line(adapter)});
      }
    }
  }
  for(const [ctx,init] of decls) {
    if(!isFactory(init,"createApiContext"))continue;
    const matches:{name:string;line:number}[]=[];
    for(const fn of decls.values()) {
      if(!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn))continue;
      if(!ts.isBlock(fn.body))continue;
      let rendered=false;
      const used=new Set<string>();
      function visit(n:ts.Node) {
        if(ts.isJsxOpeningElement(n) && n.tagName.getText(ast)===ctx+".Provider")rendered=true;
        if(prop(n)==="fetch") {
          const value=ts.isPropertyAssignment(n)?n.initializer:ts.isShorthandPropertyAssignment(n)?n.name:undefined;
          const ref=value && ts.isCallExpression(value)?id(value.arguments[0]):id(value);
          if(ref)used.add(ref);
        }
        ts.forEachChild(n,visit);
      }
      visit(fn.body);
      if(!rendered)continue;
      for(const s of fn.body.statements)if(ts.isVariableStatement(s) && s.declarationList.flags & ts.NodeFlags.Const) {
        for(const d of s.declarationList.declarations) {
          if(!used.has(id(d.name)??"") || !isFactory(d.initializer,"useApolloFetchAdapterFn"))continue;
          const arg=id(d.initializer.arguments[0]);
          const wrapper=decls.get(arg??"");
          const name=isFactory(wrapper,"createMigratedEndpointsMap")?id(wrapper.arguments[0]):arg;
          if(name && imports.has(name))matches.push({name,line:line(d)});
        }
      }
    }
    if(matches.length!==1)continue;
    for(const [name,value] of decls)if(ts.isPropertyAccessExpression(value) && id(value.expression)===ctx &&
      ["useApi","useFetchClient"].includes(value.name.text))result.set(name,matches[0]);
  }
  return result;
}

export function endpointMap(n:ts.Node,line:(node:ts.Node)=>number) {
  if(!ts.isObjectLiteralExpression(n))return;
  const routes=new Map<string,{name:string;line:number}>();
  const seen=new Set<string>();
  for(const item of n.properties) {
    if(ts.isSpreadAssignment(item) || ts.isComputedPropertyName(item.name))return;
    const path=prop(item);
    if(!path?.startsWith("/"))continue;
    if(seen.has(path))return;
    seen.add(path);
    if(!ts.isPropertyAssignment(item) || !ts.isObjectLiteralExpression(item.initializer))continue;
    for(const mapping of item.initializer.properties) {
      if(ts.isSpreadAssignment(mapping) || ts.isComputedPropertyName(mapping.name))return;
      const verb=prop(mapping);
      if(!verb || !/^(get|post|patch|put|delete|head|options)$/.test(verb))continue;
      const key=verb.toUpperCase()+" "+path;
      if(routes.has(key))return;
      const name=ts.isPropertyAssignment(mapping)?id(mapping.initializer):undefined;
      if(name)routes.set(key,{name,line:line(mapping)});
    }
  }
  return routes.size?routes:undefined;
}

export function apolloDocument(n:ts.CallExpression,imports:Map<string,Ref>) {
  const target=n.expression,options=n.arguments[0];
  if(!ts.isPropertyAccessExpression(target) || !options || !ts.isObjectLiteralExpression(options))return;
  const kind=target.name.text==="query"?"Query":target.name.text==="mutate"?"Mutation":undefined;
  if(!kind || options.properties.some(p=>ts.isSpreadAssignment(p)||ts.isComputedPropertyName(p.name)))return;
  const entries=options.properties.filter(p=>prop(p)===kind.toLowerCase());
  if(entries.length!==1 || !ts.isPropertyAssignment(entries[0]))return;
  const ref=imports.get(id(entries[0].initializer)??"");
  if(!ref || !/generated|graphql|apollo/i.test(ref.file) || !/^\w+Document$/.test(ref.name))return;
  return "use"+ref.name.slice(0,-8)+kind;
}
