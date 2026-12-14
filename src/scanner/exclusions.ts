import createIgnore from "ignore";

// Extra exclusions are additive. A CLI pattern must never re-include files
// excluded by the project or turn an output directory back into an input.
export function exclusions(patterns: string[] = []) {
  const rules = createIgnore();
  for (const pattern of patterns) {
    if (!pattern.trim() || /[\r\n\0]|^\s*[!#]|(?:^|\/)\.\.(?:\/|$)/.test(pattern)) {
      throw new Error("Use one exclusion per --ignore, relative to the project root. Negation is not supported.");
    }
    rules.add(pattern.replace(/^\.\//, ""));
  }
  return (path: string) => patterns.length > 0 && rules.ignores(path);
}
export type Excluded = ReturnType<typeof exclusions>;
