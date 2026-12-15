import { useRef, useState, type KeyboardEvent } from 'react';
import {
  AlignLeft,
  ArrowLeft,
  Bold,
  Clock,
  Italic,
  List,
  ListOrdered,
  Paperclip,
  Plus,
  Quote,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { isValidEmailAddress, parseRecipientFile } from '../lib/csvParser';
import { useToast } from '../context/ToastContext';
import type { Sender } from '../types';
import { Button } from './ui/Button';
import { SendLaterPopover } from './SendLaterPopover';

interface ComposeViewProps {
  senders: Sender[];
  onBack: () => void;
  onSenderCreated: (sender: Sender) => void;
  onScheduled: () => Promise<void>;
}

export function ComposeView({
  senders,
  onBack,
  onSenderCreated,
  onScheduled,
}: ComposeViewProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);

  const [senderId, setSenderId] = useState<string>(() => senders[0]?.id ?? '');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [recipientInput, setRecipientInput] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [invalidCount, setInvalidCount] = useState(0);
  const [attachments, setAttachments] = useState<
    Array<{ id: string; file: File; previewUrl: string | null }>
  >([]);

  const [subject, setSubject] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [delaySeconds, setDelaySeconds] = useState<number>(2);
  const [hourlyLimit, setHourlyLimit] = useState<number>(200);

  const [scheduledDate, setScheduledDate] = useState<Date>(() => new Date());
  const [isScheduleSet, setIsScheduleSet] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [creatingSender, setCreatingSender] = useState(false);

  const activeSenderId = senderId || senders[0]?.id || '';

  const addManualRecipients = (raw: string) => {
    const parts = raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    if (parts.length === 0) return;

    const validToAdd: string[] = [];
    let rejected = 0;

    for (const part of parts) {
      if (isValidEmailAddress(part)) {
        validToAdd.push(part);
      } else {
        rejected++;
      }
    }

    if (validToAdd.length > 0) {
      setRecipients((prev) => Array.from(new Set([...prev, ...validToAdd])));
    }

    if (rejected > 0) {
      showToast(`Skipped ${rejected} invalid email address(es).`, 'error');
    }

    setRecipientInput('');
  };

  const handleRecipientKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
      if (recipientInput.trim()) {
        e.preventDefault();
        addManualRecipients(recipientInput);
      }
    } else if (e.key === 'Backspace' && !recipientInput && recipients.length > 0) {
      setRecipients((prev) => prev.slice(0, -1));
    }
  };

  const handleFileUpload = async (file: File) => {
    try {
      const parsed = await parseRecipientFile(file);
      if (parsed.emails.length === 0) {
        showToast('No valid email addresses found in the uploaded file.', 'error');
        return;
      }

      setRecipients((prev) => Array.from(new Set([...prev, ...parsed.emails])));
      setUploadedFileName(file.name);
      setInvalidCount(parsed.invalidCount);
      showToast(`Detected ${parsed.emails.length} email address(es) from ${file.name}.`, 'success');
    } catch {
      showToast('Failed to parse uploaded file. Please upload a valid CSV or TXT file.', 'error');
    }
  };

  const handleCreateSender = async () => {
    setCreatingSender(true);
    try {
      const res = await api.createSender({});
      onSenderCreated(res.sender);
      setSenderId(res.sender.id);
      showToast(`Provisioned new Ethereal sender: ${res.sender.email}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create Ethereal sender', 'error');
    } finally {
      setCreatingSender(false);
    }
  };

  const applyFormat = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    if (editorRef.current) {
      setBodyHtml(editorRef.current.innerHTML);
    }
  };

  const handleSubmit = async () => {
    // Include any typed address still sitting in the input box
    let finalRecipients = [...recipients];
    if (recipientInput.trim()) {
      const extra = recipientInput
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(isValidEmailAddress);
      finalRecipients = Array.from(new Set([...finalRecipients, ...extra]));
    }

    const plainText = (editorRef.current?.innerText ?? bodyHtml).trim();

    if (finalRecipients.length === 0) {
      showToast('Please enter or upload at least one valid recipient email.', 'error');
      return;
    }

    if (!subject.trim()) {
      showToast('Subject is required.', 'error');
      return;
    }

    if (!plainText) {
      showToast('Email body cannot be empty.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const startTime = isScheduleSet ? scheduledDate : new Date();
      const response = await api.scheduleEmails({
        subject: subject.trim(),
        body: bodyHtml.trim() || plainText,
        startTime: startTime.toISOString(),
        delayBetweenEmailsMs: Math.max(0, Math.round(delaySeconds * 1000)),
        hourlyLimit: Math.max(1, Math.round(hourlyLimit)),
        senderId: activeSenderId || undefined,
        recipients: finalRecipients,
      });

      showToast(
        `Scheduled ${response.scheduledCount} email(s) starting ${new Date(
          response.startTime,
        ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
        'success',
      );
      await onScheduled();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to schedule emails', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const visibleChips = recipients.slice(0, 3);
  const overflowCount = Math.max(0, recipients.length - 3);

  return (
    <div className="flex min-h-screen flex-col bg-white">
      {/* Top Header matching Figma Compose screens */}
      <header className="flex items-center justify-between border-b border-[#F0F1F3] px-6 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg p-1.5 text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
            aria-label="Back to dashboard"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-lg font-semibold text-[#111827]">Compose New Email</h1>
        </div>

        <div className="relative flex items-center gap-3">
          <input
            ref={attachmentInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              if (files.length > 0) {
                const next = files.map((file) => ({
                  id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
                  file,
                  previewUrl: file.type.startsWith('image/')
                    ? URL.createObjectURL(file)
                    : null,
                }));
                setAttachments((prev) => [...prev, ...next]);
                showToast(`Attached ${files.length} file(s).`, 'success');
              }
              e.currentTarget.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => attachmentInputRef.current?.click()}
            className="relative rounded-lg p-2 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#16A34A] cursor-pointer"
            title="Attach files"
          >
            <Paperclip className={`h-4 w-4 ${attachments.length > 0 ? 'text-[#16A34A]' : ''}`} />
            {attachments.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#16A34A] px-1 text-[10px] font-semibold text-white">
                {attachments.length > 99 ? '99+' : attachments.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setPopoverOpen((prev) => !prev)}
            className={`rounded-lg p-2 transition-colors cursor-pointer ${
              isScheduleSet || popoverOpen
                ? 'bg-[#EAF7EF] text-[#16A34A]'
                : 'text-[#6B7280] hover:bg-[#F3F4F6]'
            }`}
            title="Schedule send time"
          >
            <Clock className="h-4 w-4" />
          </button>

          <Button
            type="button"
            variant="outlineGreen"
            loading={submitting}
            onClick={() => void handleSubmit()}
            className="rounded-full px-5 py-1.5 font-medium"
          >
            {isScheduleSet ? 'Send Later' : 'Send'}
          </Button>

          <SendLaterPopover
            open={popoverOpen}
            initialDate={scheduledDate}
            onCancel={() => setPopoverOpen(false)}
            onDone={(selected) => {
              setScheduledDate(selected);
              setIsScheduleSet(true);
              setPopoverOpen(false);
            }}
          />
        </div>
      </header>

      {/* Main Centered Form */}
      <div className="mx-auto w-full max-w-[920px] flex-1 px-6 py-8">
        <div className="space-y-5">
          {/* From */}
          <div className="flex flex-wrap items-center gap-4">
            <label className="w-16 text-sm text-[#6B7280]">From</label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeSenderId}
                onChange={(e) => setSenderId(e.target.value)}
                className="rounded-lg bg-[#F4F5F7] px-3 py-1.5 text-sm font-medium text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#22C55E]/30 cursor-pointer"
              >
                {senders.map((sender) => (
                  <option key={sender.id} value={sender.id}>
                    {sender.email}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={creatingSender}
                onClick={() => void handleCreateSender()}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#16A34A] hover:bg-[#ECFDF5] cursor-pointer disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {creatingSender ? 'Creating...' : 'New Ethereal Sender'}
              </button>
            </div>
          </div>

          {/* To + Upload List */}
          <div className="flex items-start gap-4 border-b border-[#F0F1F3] pb-3">
            <label className="mt-1.5 w-16 shrink-0 text-sm text-[#6B7280]">To</label>
            <div className="flex flex-1 flex-wrap items-center gap-2">
              {visibleChips.map((email) => (
                <span
                  key={email}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#22C55E] bg-[#F0FDF4] px-3 py-0.5 text-xs font-medium text-[#15803D]"
                >
                  {email}
                  <button
                    type="button"
                    onClick={() =>
                      setRecipients((prev) => prev.filter((item) => item !== email))
                    }
                    className="hover:text-[#111827] cursor-pointer"
                    aria-label={`Remove ${email}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}

              {overflowCount > 0 && (
                <span className="inline-flex items-center rounded-full border border-[#22C55E] bg-[#F0FDF4] px-2.5 py-0.5 text-xs font-semibold text-[#15803D]">
                  +{overflowCount}
                </span>
              )}

              <input
                type="text"
                value={recipientInput}
                onChange={(e) => setRecipientInput(e.target.value)}
                onKeyDown={handleRecipientKeyDown}
                onBlur={() => {
                  if (recipientInput.trim()) addManualRecipients(recipientInput);
                }}
                placeholder={recipients.length === 0 ? 'recipient@example.com' : 'Add more...'}
                className="min-w-[180px] flex-1 bg-transparent py-1 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
              />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                className="hidden"
                onChange={async (e) => {
                  const inputEl = e.currentTarget;
                  const file = inputEl.files?.[0];
                  if (file) {
                    await handleFileUpload(file);
                    inputEl.value = '';
                  }
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-medium text-[#16A34A] hover:bg-[#ECFDF5] cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                Upload List
              </button>
            </div>
          </div>

          {/* Detected count banner when recipients or file loaded */}
          {(recipients.length > 0 || uploadedFileName) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F0FDF4] px-4 py-2 text-xs text-[#166534]">
              <span>
                <strong>{recipients.length}</strong> valid email address
                {recipients.length === 1 ? '' : 'es'} detected
                {uploadedFileName ? ` (from ${uploadedFileName})` : ''}
                {invalidCount > 0 ? ` • ${invalidCount} invalid skipped` : ''}
                {isScheduleSet
                  ? ` • Scheduled for ${scheduledDate.toLocaleString()}`
                  : ' • Starts immediately'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setRecipients([]);
                  setUploadedFileName(null);
                  setInvalidCount(0);
                }}
                className="font-medium text-[#DC2626] hover:underline cursor-pointer"
              >
                Clear list
              </button>
            </div>
          )}

          {/* Subject */}
          <div className="flex items-center gap-4 border-b border-[#F0F1F3] pb-3">
            <label htmlFor="compose-subject" className="w-16 shrink-0 text-sm text-[#6B7280]">
              Subject
            </label>
            <input
              id="compose-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="w-full bg-transparent text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
            />
          </div>

          {/* Delay & Hourly Limit row matching Figma */}
          <div className="flex flex-wrap items-center gap-6 pt-1">
            <div className="flex items-center gap-3">
              <label htmlFor="delay-seconds" className="text-sm text-[#374151]">
                Delay between 2 emails
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="delay-seconds"
                  type="number"
                  min={0}
                  step={1}
                  value={delaySeconds}
                  onChange={(e) => setDelaySeconds(Math.max(0, Number(e.target.value)))}
                  className="w-16 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-center text-sm text-[#111827] focus:border-[#22C55E] focus:outline-none"
                />
                <span className="text-xs text-[#9CA3AF]">sec</span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <label htmlFor="hourly-limit" className="text-sm text-[#374151]">
                Hourly Limit
              </label>
              <input
                id="hourly-limit"
                type="number"
                min={1}
                step={1}
                value={hourlyLimit}
                onChange={(e) => setHourlyLimit(Math.max(1, Number(e.target.value)))}
                className="w-20 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-center text-sm text-[#111827] focus:border-[#22C55E] focus:outline-none"
              />
            </div>
          </div>

          {/* Rich Editor Box matching Figma */}
          <div className="rounded-2xl bg-[#F9FAFB] p-4">
            <div className="mb-3 inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#F0F1F3] bg-white px-2.5 py-1.5 text-[#6B7280] shadow-2xs">
              <button
                type="button"
                onClick={() => applyFormat('undo')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Undo"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyFormat('redo')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Redo"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <span className="mx-1 h-4 w-px bg-[#E5E7EB]" />
              <button
                type="button"
                onClick={() => applyFormat('bold')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Bold"
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyFormat('italic')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Italic"
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyFormat('underline')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Underline"
              >
                <Underline className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyFormat('strikeThrough')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Strikethrough"
              >
                <Strikethrough className="h-3.5 w-3.5" />
              </button>
              <span className="mx-1 h-4 w-px bg-[#E5E7EB]" />
              <button
                type="button"
                onClick={() => applyFormat('justifyLeft')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Align left"
              >
                <AlignLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyFormat('insertOrderedList')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Numbered list"
              >
                <ListOrdered className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyFormat('insertUnorderedList')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Bullet list"
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => applyFormat('formatBlock', 'blockquote')}
                className="rounded p-1.5 hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                title="Quote"
              >
                <Quote className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="relative">
              {!bodyHtml && (
                <span className="pointer-events-none absolute left-1 top-1 text-sm text-[#9CA3AF]">
                  Type Your Reply...
                </span>
              )}
              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                onInput={(e) => setBodyHtml(e.currentTarget.innerHTML)}
                className="min-h-[300px] w-full px-1 py-1 text-sm leading-relaxed text-[#111827] focus:outline-none"
              />
            </div>
          </div>

          {/* Attached Files Preview matching Figma */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-3 pt-1">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="group relative overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F9FAFB]"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.file.name}
                      className="h-24 w-36 object-cover"
                    />
                  ) : (
                    <div className="flex h-16 items-center gap-2 px-4 text-xs font-medium text-[#374151]">
                      <Paperclip className="h-3.5 w-3.5 text-[#16A34A]" />
                      <span className="max-w-[180px] truncate">{att.file.name}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
                      setAttachments((prev) => prev.filter((item) => item.id !== att.id));
                    }}
                    className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100 cursor-pointer"
                    aria-label={`Remove ${att.file.name}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
