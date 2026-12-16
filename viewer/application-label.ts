import type { RequestIndex } from "../src/core/request-flow";

// Nested checkouts get opaque IDs for stable links. Name the application
// and its directory in the UI while retaining the exact app ID for filters.
export function applicationLabel(index: RequestIndex, route: RequestIndex["routes"][number]) {
  const name = route.app?.name;
  const project = route.project;
  if (!project || !name) return name;
  const directory = index.workspace?.projects.find(p => p.id === project)?.directory;
  if (!directory) return name;
  if (name === project) return directory;
  const prefix = project + " / ";
  return name.startsWith(prefix) ? name.slice(prefix.length) + " · " + directory : name;
}
