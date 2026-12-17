declare module "js-yaml" {
  export const JSON_SCHEMA: object;
  export function load(content: string, options?:{schema:object}): unknown;
  export function loadAll(content: string): unknown[];
}
