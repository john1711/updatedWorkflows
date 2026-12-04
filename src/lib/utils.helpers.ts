// Shared formatting/sorting helpers, carried over from icorev5_react so the
// components copied from it keep working unchanged.

/** `MM-DD-YYYY HH:mm:ss`. `server` shifts a UTC-naive timestamp into local time. */
export const getISTDateTimeSystemFormat = (dateString: string, server = false): string => {
  if (!dateString) return '';
  let dateObj = new Date(dateString);
  if (server) {
    const offset = dateObj.getTimezoneOffset();
    dateObj = new Date(dateObj.getTime() + offset * 60000);
  }
  if (Number.isNaN(dateObj.getTime())) return '';
  const pad = (n: number) => ('0' + n).slice(-2);
  const date = `${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}-${dateObj.getFullYear()}`;
  const time = `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}:${pad(dateObj.getSeconds())}`;
  return `${date} ${time}`;
};

/** Deep clone via JSON — the workflow document is plain JSON throughout. */
export const deepCopy = <T>(obj: T): T => JSON.parse(JSON.stringify(obj));

/** Alphabetical, but names starting with a digit sort last; numbers compare naturally. */
export const compareAlphaThenNumeric = (a: string, b: string): number => {
  const startsWithDigit = (s: string) => /^\d/.test(s.trim());
  const aNum = startsWithDigit(a);
  const bNum = startsWithDigit(b);
  if (aNum !== bNum) return aNum ? 1 : -1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
};

/** Triggers a browser download of `content` as `fileName`. */
export function downloadJson(content: unknown, fileName: string) {
  const blob = new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
