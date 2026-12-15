import { useState } from 'react';
import { Clock, ExternalLink, Inbox, Send, Star, Trash2 } from 'lucide-react';
import type { EmailItem, EmailTab } from '../types';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';

interface EmailListProps {
  tab: EmailTab;
  emails: EmailItem[];
  loading: boolean;
  searchQuery: string;
  searchSource?: 'elasticsearch' | 'postgres';
  page: number;
  limit: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  onSelectEmail: (email: EmailItem) => void;
  onCancelEmail: (emailId: string) => Promise<void>;
  onCompose: () => void;
}

function formatSchedulePill(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleString([], {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

function stripHtml(text: string): string {
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function EmailList({
  tab,
  emails,
  loading,
  searchQuery,
  searchSource,
  page,
  limit,
  total,
  onPageChange,
  onSelectEmail,
  onCancelEmail,
  onCompose,
}: EmailListProps) {
  const [starredIds, setStarredIds] = useState<Set<string>>(() => new Set());
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const toggleStar = (id: string) => {
    setStarredIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (loading && emails.length === 0) {
    return (
      <div className="divide-y divide-[#F3F4F6]">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="flex items-center gap-4 px-6 py-4 animate-pulse">
            <div className="h-4 w-44 rounded bg-[#F3F4F6]" />
            <div className="h-5 w-28 rounded-full bg-[#F3F4F6]" />
            <div className="h-4 flex-1 rounded bg-[#F3F4F6]" />
          </div>
        ))}
      </div>
    );
  }

  if (!loading && emails.length === 0) {
    const EmptyIcon = tab === 'scheduled' ? Clock : Inbox;
    return (
      <div className="flex flex-col items-center justify-center px-6 py-24 text-center">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#F4F5F7] text-[#6B7280]">
          <EmptyIcon className="h-6 w-6" />
        </div>
        <h3 className="text-base font-semibold text-[#111827]">
          {searchQuery
            ? 'No matching emails found'
            : tab === 'scheduled'
              ? 'No scheduled emails yet'
              : 'No sent emails yet'}
        </h3>
        <p className="mt-1 max-w-sm text-sm text-[#6B7280]">
          {searchQuery
            ? `No ${tab} emails matched "${searchQuery}". Try another recipient, subject, or keyword.`
            : tab === 'scheduled'
              ? 'Upload a CSV lead list or compose an email to schedule deliveries via BullMQ.'
              : 'Emails will appear here with Ethereal SMTP delivery status once sent.'}
        </p>
        {!searchQuery && (
          <Button variant="outlineGreen" onClick={onCompose} className="mt-5 rounded-full">
            <Send className="h-3.5 w-3.5" />
            Compose New Email
          </Button>
        )}
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="flex flex-1 flex-col justify-between">
      <div>
        {searchQuery && (
          <div className="flex items-center justify-between border-b border-[#F3F4F6] bg-[#FAFAFA] px-6 py-2 text-xs text-[#6B7280]">
            <span>
              Showing {total} result{total === 1 ? '' : 's'} for &ldquo;{searchQuery}&rdquo;
            </span>
            <span className="rounded bg-[#EAF7EF] px-2 py-0.5 text-[11px] font-medium text-[#15803D]">
              Indexed via {searchSource === 'elasticsearch' ? 'Elasticsearch' : 'PostgreSQL'}
            </span>
          </div>
        )}

        <div className="divide-y divide-[#F3F4F6]">
          {emails.map((email) => {
            const isStarred = starredIds.has(email.id);
            const snippet = stripHtml(email.body);

            return (
              <div
                key={email.id}
                onClick={() => onSelectEmail(email)}
                className="group flex items-center justify-between gap-4 px-6 py-3.5 transition-colors hover:bg-[#FAFAFA] cursor-pointer"
              >
                {/* Left: Recipient */}
                <div className="w-[210px] shrink-0 truncate text-sm font-medium text-[#111827]">
                  <span className="font-normal text-[#6B7280]">To: </span>
                  {email.recipientEmail}
                </div>

                {/* Middle: Status pill + Subject - snippet */}
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {tab === 'scheduled' ? (
                    <Badge variant={email.status === 'rate_limited' ? 'amber' : 'amber'}>
                      <Clock className="h-3 w-3" />
                      {email.status === 'rate_limited'
                        ? `Rate Limited → ${formatSchedulePill(email.scheduledAt)}`
                        : email.status === 'processing'
                          ? 'Sending...'
                          : formatSchedulePill(email.scheduledAt)}
                    </Badge>
                  ) : email.status === 'sent' ? (
                    <Badge variant="neutral">Sent</Badge>
                  ) : (
                    <Badge variant="red">Failed</Badge>
                  )}

                  <p className="min-w-0 flex-1 truncate text-sm">
                    <span className="font-semibold text-[#111827]">{email.subject}</span>
                    {snippet && (
                      <span className="font-normal text-[#6B7280]"> — {snippet}</span>
                    )}
                  </p>
                </div>

                {/* Right: Sent timestamp / Ethereal link / Cancel / Star */}
                <div
                  className="flex shrink-0 items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {email.sentAt && (
                    <span className="hidden lg:inline text-xs text-[#9CA3AF]">
                      {new Date(email.sentAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}

                  {email.etherealPreviewUrl && (
                    <a
                      href={email.etherealPreviewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#16A34A] hover:bg-[#ECFDF5]"
                      title="View sent email in Ethereal"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Preview</span>
                    </a>
                  )}

                  {tab === 'scheduled' &&
                    (email.status === 'scheduled' || email.status === 'rate_limited') && (
                      <button
                        type="button"
                        disabled={cancellingId === email.id}
                        onClick={async () => {
                          setCancellingId(email.id);
                          try {
                            await onCancelEmail(email.id);
                          } finally {
                            setCancellingId(null);
                          }
                        }}
                        className="rounded-md p-1.5 text-[#9CA3AF] opacity-0 transition-opacity hover:bg-[#FEF2F2] hover:text-[#DC2626] group-hover:opacity-100 cursor-pointer disabled:opacity-50"
                        title="Cancel scheduled email"
                        aria-label="Cancel scheduled email"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={() => toggleStar(email.id)}
                    className={`rounded-md p-1 transition-colors cursor-pointer ${
                      isStarred
                        ? 'text-[#F59E0B]'
                        : 'text-[#D1D5DB] hover:text-[#9CA3AF]'
                    }`}
                    aria-label="Star email"
                  >
                    <Star className={`h-4 w-4 ${isStarred ? 'fill-current' : ''}`} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-[#F0F1F3] px-6 py-3 text-xs text-[#6B7280]">
          <span>
            Page {page} of {totalPages} ({total} total)
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
