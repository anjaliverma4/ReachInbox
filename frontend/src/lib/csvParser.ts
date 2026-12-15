import Papa from 'papaparse';

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const STRICT_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ClientParseResult {
  emails: string[];
  invalidCount: number;
}

function decodeFileBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);

  // UTF-16 LE BOM (common from Windows Notepad / Excel Unicode Text)
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, '');
  }

  // UTF-16 BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes).replace(/^\uFEFF/, '');
  }

  // Heuristic for BOM-less UTF-16LE (alternating null bytes)
  const sampleLen = Math.min(bytes.length, 64);
  let zeroCount = 0;
  for (let i = 1; i < sampleLen; i += 2) {
    if (bytes[i] === 0) zeroCount++;
  }
  if (sampleLen >= 4 && zeroCount > sampleLen / 4) {
    return new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, '');
  }

  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

/**
 * Parses CSV or plain text lead lists locally so the compose form immediately
 * displays the exact detected email count before scheduling.
 */
export async function parseRecipientFile(file: File): Promise<ClientParseResult> {
  const buffer = await file.arrayBuffer();
  const text = decodeFileBuffer(buffer).trim();

  if (!text) {
    return { emails: [], invalidCount: 0 };
  }

  const seen = new Set<string>();
  const emails: string[] = [];
  let invalidCount = 0;

  const HEADER_LABELS = new Set([
    'email',
    'emails',
    'e-mail',
    'recipient',
    'recipients',
    'name',
    'first_name',
    'last_name',
    'company',
  ]);

  const results = Papa.parse<string[]>(text, {
    skipEmptyLines: true,
  });

  for (let rowIndex = 0; rowIndex < results.data.length; rowIndex++) {
    const row = results.data[rowIndex];
    let rowFound = false;
    for (const cell of row) {
      const matches = String(cell ?? '').match(EMAIL_REGEX) ?? [];
      for (const candidate of matches) {
        const normalized = candidate.trim().toLowerCase();
        if (STRICT_EMAIL_REGEX.test(normalized)) {
          rowFound = true;
          if (!seen.has(normalized)) {
            seen.add(normalized);
            emails.push(normalized);
          }
        } else {
          invalidCount++;
        }
      }
    }

    if (!rowFound) {
      const isHeaderRow =
        rowIndex === 0 &&
        row.some((cell) => HEADER_LABELS.has(String(cell ?? '').trim().toLowerCase()));
      if (!isHeaderRow && row.some((cell) => String(cell ?? '').trim().length > 0)) {
        invalidCount++;
      }
    }
  }

  // Fallback raw scan in case delimiter auto-detection or quoting prevented row extraction
  if (emails.length === 0) {
    const rawMatches = text.match(EMAIL_REGEX) ?? [];
    for (const candidate of rawMatches) {
      const normalized = candidate.trim().toLowerCase();
      if (STRICT_EMAIL_REGEX.test(normalized) && !seen.has(normalized)) {
        seen.add(normalized);
        emails.push(normalized);
      }
    }
  }

  return { emails, invalidCount };
}

export function isValidEmailAddress(value: string): boolean {
  return STRICT_EMAIL_REGEX.test(value.trim().toLowerCase());
}
