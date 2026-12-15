import { ExternalLink, Mail } from 'lucide-react';
import type { EmailItem } from '../types';
import { Badge } from './ui/Badge';
import { Modal } from './ui/Modal';

interface EmailDetailModalProps {
  email: EmailItem | null;
  onClose: () => void;
}

export function EmailDetailModal({ email, onClose }: EmailDetailModalProps) {
  if (!email) return null;

  const badgeVariant =
    email.status === 'sent'
      ? 'green'
      : email.status === 'failed'
        ? 'red'
        : email.status === 'rate_limited'
          ? 'amber'
          : 'neutral';

  return (
    <Modal open={Boolean(email)} onClose={onClose} title={email.subject} maxWidthClass="max-w-2xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F9FAFB] p-4 text-xs">
          <div className="space-y-1">
            <p className="text-[#6B7280]">
              From: <span className="font-medium text-[#111827]">{email.senderEmail}</span>
            </p>
            <p className="text-[#6B7280]">
              To: <span className="font-medium text-[#111827]">{email.recipientEmail}</span>
            </p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <Badge variant={badgeVariant}>{email.status.replace('_', ' ')}</Badge>
            <span className="text-[#6B7280]">
              {email.sentAt
                ? `Sent ${new Date(email.sentAt).toLocaleString()}`
                : `Scheduled ${new Date(email.scheduledAt).toLocaleString()}`}
            </span>
          </div>
        </div>

        <div className="min-h-[160px] whitespace-pre-wrap rounded-xl border border-[#F0F1F3] bg-white p-4 text-sm leading-relaxed text-[#1F2937]">
          {email.body.replace(/<[^>]+>/g, '')}
        </div>

        {email.lastError && (
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
            <strong>Last Error:</strong> {email.lastError}
          </div>
        )}

        {email.etherealPreviewUrl && (
          <div className="flex items-center justify-between rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3">
            <span className="flex items-center gap-2 text-xs font-medium text-[#166534]">
              <Mail className="h-4 w-4" />
              Ethereal SMTP Preview Available
            </span>
            <a
              href={email.etherealPreviewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D] hover:underline"
            >
              Open in Ethereal
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}
      </div>
    </Modal>
  );
}
