import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { combined } from "./combined.mjs";
import { writeSources } from "./scan-source.mjs";

export async function configuredHttp() {
  const example=await combined();
  const {dir,workspace,manifest}=example;
  await writeSources(resolve(dir,"gateway"),{
    "src/events.config.ts":`import { registerAs } from "@nestjs/config";
export default registerAs("events",()=>({
  origin: process.env.EVENTS_URL,
}));`,
    "src/main.ts":`import { Controller, Get, Injectable } from "@nestjs/common";
import { ConfigService, ConfigModule } from "@nestjs/config";
import { HttpService } from "@nestjs/axios";
import axios from "axios";
import settings from "./events.config";
ConfigModule.forRoot({load:[settings]});
@Injectable()
class UpdatesClient {
  constructor(private readonly config: ConfigService, private readonly http: HttpService) {}
  private readonly service = axios.create({baseURL: process.env.SERVICE_URL});
  async send() {
    const root = this.config.get<string>("events.origin");
    if (!root) throw new Error("No address");
    return fetch(\`\${root}/pages?lang=\${getLocale()}\`, {method:"POST", headers:{authorization:process.env.AUTH_TOKEN}});
  }
  getPage() { return this.service.get("/pages"); }
  viaNest() { return this.http.get(process.env["NEST_URL"] + "/pages"); }
  dynamic(id:string) { return fetch(\`\${process.env.NEST_URL}/pages/\${id}\`); }
  shadow(root:string) { return fetch(\`\${root}/pages\`); }
  unknownOptions(options:any) { return this.service.get("/pages",options); }
  override() { return this.service.get("/pages",{baseURL:"https://other.invalid"}); }
  shadowFetch(fetch:any) { return fetch("https://shadow.invalid/pages"); }
  shadowAxios(axios:any) { return axios.get("https://shadow.invalid/pages"); }
  bad() { return fetch("https://name:URL_PRIVATE@wrong.invalid/pages?key=QUERY_PRIVATE"); }
  body() { return axios.post("https://cms.invalid/pages",{url:"https://decoy.invalid/",key:process.env.OTHER}); }
}
@Controller("gateway")
class GatewayController {
  constructor(private readonly client: UpdatesClient) {}
  @Get() run() { return this.client.send(); }
}`,
    ".env":"EVENTS_URL=https://SECRET_ORIGIN.example.invalid\nAUTH_TOKEN=TOP_PRIVATE\n",
  });
  manifest.bindings=[
    {environment:"local",from:"gateway/main",protocol:"http",client:"config:events.origin",target:"cms/main"},
    {environment:"stage",from:"gateway/main",protocol:"http",client:"config:events.origin",target:"archive/main"},
    {environment:"local",from:"gateway/main",protocol:"http",client:"env:SERVICE_URL",target:"archive/main"},
    {environment:"local",from:"gateway/main",protocol:"http",client:"env:NEST_URL",target:"catalog/main"},
  ];
  await writeFile(workspace,JSON.stringify(manifest));
  return example;
}
