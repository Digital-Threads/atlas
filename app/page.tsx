import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Site } from "./site";
import type { Example } from "./explorer";

export default async function Home() {
  const examples: Example[] = JSON.parse(await readFile(resolve("public/demo/examples.json"), "utf8"));
  return <Site examples={examples} />;
}
