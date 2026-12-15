import { parse } from 'csv-parse/sync';
import { z } from 'zod';

const emailSchema = z.string().trim().toLowerCase().email();
const EMAIL_EXTRACT_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

export interface ParsedRecipientsResult {
  emails: string[];
  invalidCount: number;
}

/**
 * Extracts, validates, and deduplicates email addresses from uploaded CSV/TXT content
 * or an explicit array of email strings.
 */
export function extractEmailsFromText(rawContent: string): ParsedRecipientsResult {
  const cleaned = rawContent.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return { emails: [], invalidCount: 0 };
  }

  const seen = new Set<string>();
  const validEmails: string[] = [];
  let invalidCount = 0;

  try {
    const rows = parse(cleaned, {
      relax_column_count: true,
      skip_empty_lines: true,
      trim: true,
    }) as string[][];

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

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      let rowHadEmail = false;
      for (const cell of row) {
        const matches = cell.match(EMAIL_EXTRACT_REGEX) ?? [];
        for (const candidate of matches) {
          const parsed = emailSchema.safeParse(candidate);
          if (parsed.success) {
            rowHadEmail = true;
            if (!seen.has(parsed.data)) {
              seen.add(parsed.data);
              validEmails.push(parsed.data);
            }
          } else {
            invalidCount++;
          }
        }
      }

      if (!rowHadEmail) {
        const isHeaderRow =
          rowIndex === 0 &&
          row.some((cell) => HEADER_LABELS.has(cell.trim().toLowerCase()));
        if (!isHeaderRow && row.some((cell) => cell.trim().length > 0)) {
          invalidCount++;
        }
      }
    }
  } catch {
    // Fallback regex scan for unstructured plain text files
    const matches = cleaned.match(EMAIL_EXTRACT_REGEX) ?? [];
    for (const candidate of matches) {
      const parsed = emailSchema.safeParse(candidate);
      if (parsed.success && !seen.has(parsed.data)) {
        seen.add(parsed.data);
        validEmails.push(parsed.data);
      }
    }
  }

  return { emails: validEmails, invalidCount };
}

export function normalizeRecipientList(inputs: string[]): ParsedRecipientsResult {
  const seen = new Set<string>();
  const validEmails: string[] = [];
  let invalidCount = 0;

  for (const item of inputs) {
    const parsed = emailSchema.safeParse(item);
    if (parsed.success) {
      if (!seen.has(parsed.data)) {
        seen.add(parsed.data);
        validEmails.push(parsed.data);
      }
    } else if (item.trim().length > 0) {
      invalidCount++;
    }
  }

  return { emails: validEmails, invalidCount };
}
