// Turns the committed API contract into TypeScript types (D-059). openapi-typescript needs the
// TypeScript JavaScript API, so this package pins TypeScript 6 for the generator only (D-045).
import openapiTS, { astToString } from 'openapi-typescript';

export const SCHEMA_HEADER =
  '// GENERATED from apps/api/openapi.json by `pnpm generate`. Do not edit (D-059).\n\n';

export async function buildSchema(contractJson: string): Promise<string> {
  const ast = await openapiTS(JSON.parse(contractJson) as Parameters<typeof openapiTS>[0], {
    exportType: true,
  });
  return `${SCHEMA_HEADER}${astToString(ast)}`;
}
