export interface MigrationTableSpec {
  csvFile: string;
  table: string;
  columns: string[];
  booleans: Set<string>;
  numbers: Set<string>;
  nullable: Set<string>;
}

export const MIGRATION_TABLES: MigrationTableSpec[];

export function parseCsv(csvText: string): Array<Record<string, string>>;

export function generateMigrationSql(csvByFile: Record<string, string>): {
  sql: string;
  counts: Record<string, number>;
};
