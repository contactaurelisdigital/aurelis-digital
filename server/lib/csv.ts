/**
 * Minimal CSV serializer — no dependency needed for a handful of flat export
 * shapes. Values are stringified, quoted when they contain a comma, quote, or
 * newline, and internal quotes are doubled per RFC 4180.
 */
export function toCsv<T extends Record<string, unknown>>(rows: T[], columns: [key: string, header: string][]): string {
  const escape = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };

  const header = columns.map(([, label]) => escape(label)).join(',');
  const lines = rows.map((row) => columns.map(([key]) => escape((row as Record<string, unknown>)[key])).join(','));
  return [header, ...lines].join('\r\n');
}
