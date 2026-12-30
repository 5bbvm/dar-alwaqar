// A version 1 backup as the export wrote it until T2.0 (D-108, D-130), for the tests of the operator's
// commands, which still read it. No running code writes this format any more.

export interface BackupV1Content {
  readonly environment: string;
  readonly takenAt: number;
  readonly migrations: readonly string[];
  readonly tables: readonly {
    readonly name: string;
    readonly columns: readonly string[];
    readonly rows: readonly Readonly<Record<string, unknown>>[];
  }[];
}

export function encodeBackupV1(content: BackupV1Content): string {
  const lines: string[] = [];
  const tables = content.tables.map((table) => {
    const [first] = table.rows;
    const columns = first === undefined ? [...table.columns] : Object.keys(first);
    for (const row of table.rows) lines.push(JSON.stringify(columns.map((name) => row[name])));
    return { name: table.name, columns, rows: table.rows.length };
  });
  const { environment, takenAt, migrations } = content;
  const header = { format: 1, environment, takenAt, migrations, tables };
  const end = { end: true, rows: lines.length };
  return `${[JSON.stringify(header), ...lines, JSON.stringify(end)].join('\n')}\n`;
}
