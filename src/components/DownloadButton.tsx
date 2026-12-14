'use client';
import { useState } from 'react';
import { downloadFrom } from './download';
import { useToast } from './Toaster';

/** Data exports (CSV / Excel / JSON) were removed at the client's request; only document downloads remain. */
const EXPORT = /^\/api\/(export|backup)\b/;

/** Button that downloads a file from a server URL (contract files, folder ZIPs). Export URLs render nothing. */
export default function DownloadButton({ url, label, cls = 'secondary' }: { url: string; label: string; cls?: string }) {
  const toast = useToast(); const [busy, setBusy] = useState(false);
  if (EXPORT.test(url)) return null;
  return <button className={`btn ${cls}`} type="button" disabled={busy} onClick={async () => { setBusy(true); await downloadFrom(url, toast); setBusy(false); }}>{label}</button>;
}
