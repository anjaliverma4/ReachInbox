import { useState } from 'react';
import { Calendar } from 'lucide-react';
import { Button } from './ui/Button';

interface SendLaterPopoverProps {
  open: boolean;
  initialDate: Date;
  onCancel: () => void;
  onDone: (selectedDate: Date) => void;
}

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

function getTomorrowAt(hour: number, minute = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, minute, 0, 0);
  return d;
}

export function SendLaterPopover({
  open,
  initialDate,
  onCancel,
  onDone,
}: SendLaterPopoverProps) {
  const [value, setValue] = useState<string>(() => toLocalDateTimeInput(initialDate));

  if (!open) return null;

  const presets = [
    { label: 'Send Now', date: () => new Date() },
    { label: 'Tomorrow', date: () => getTomorrowAt(9, 0) },
    { label: 'Tomorrow, 10:00 AM', date: () => getTomorrowAt(10, 0) },
    { label: 'Tomorrow, 11:00 AM', date: () => getTomorrowAt(11, 0) },
    { label: 'Tomorrow, 3:00 PM', date: () => getTomorrowAt(15, 0) },
  ];

  const handleDone = () => {
    const parsed = new Date(value);
    onDone(Number.isNaN(parsed.getTime()) ? new Date() : parsed);
  };

  return (
    <div className="absolute right-0 top-full z-40 mt-2 w-[310px] rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-2xl">
      <h3 className="text-sm font-semibold text-[#111827]">Send Later</h3>

      <div className="mt-3 flex items-center gap-2 border-b border-[#F0F1F3] pb-2.5">
        <input
          type="datetime-local"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-full bg-transparent text-xs text-[#374151] focus:outline-none"
          aria-label="Pick date and time"
        />
        <Calendar className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
      </div>

      <div className="mt-2 space-y-1">
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => setValue(toLocalDateTimeInput(preset.date()))}
            className="w-full rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#374151] transition-colors hover:bg-[#F4F5F7] cursor-pointer"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-full px-3 py-1.5 text-xs font-medium text-[#4B5563] hover:bg-[#F3F4F6] cursor-pointer"
        >
          Cancel
        </button>
        <Button
          type="button"
          variant="outlineGreen"
          size="sm"
          onClick={handleDone}
          className="rounded-full px-4"
        >
          Done
        </Button>
      </div>
    </div>
  );
}
