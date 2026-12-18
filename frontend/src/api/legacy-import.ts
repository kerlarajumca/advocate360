import { apiRequest } from './client';

export async function importBrowserRecords(resource: 'companies' | 'cases', signal: AbortSignal) {
  const key = `advocate360.demo.${resource}`;
  let records: { id: string }[];
  const importedKey = `${key}.imported`;
  let imported: Set<string>;
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(value)) return false;
    records = value;
    const completed: unknown = JSON.parse(localStorage.getItem(importedKey) ?? '[]');
    imported = new Set(Array.isArray(completed) ? completed : []);
  } catch {
    return false;
  }

  let failed = false;
  for (const record of records) {
    if (!record?.id || imported.has(record.id)) continue;
    try {
      await apiRequest(`/${resource}/import`, { method: 'POST', body: record, signal });
      imported.add(record.id);
    } catch {
      if (signal.aborted) return false;
      failed = true;
    }
  }
  try {
    localStorage.setItem(importedKey, JSON.stringify([...imported]));
  } catch {
    // Import is idempotent on the server when browser storage is unavailable.
  }
  return failed;
}
