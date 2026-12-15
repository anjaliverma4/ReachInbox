import { useState } from 'react';
import {
  Activity,
  ChevronDown,
  Clock,
  LogOut,
  MessageSquare,
  Plus,
  Send,
  Unplug,
} from 'lucide-react';
import type { EmailTab, Sender, SlackStatus, User } from '../types';
import { api } from '../lib/api';
import { Button } from './ui/Button';
import { Logo } from './Logo';

interface SidebarProps {
  user: User;
  slack: SlackStatus;
  activeTab: EmailTab;
  scheduledCount: number;
  sentCount: number;
  senders: Sender[];
  onSelectTab: (tab: EmailTab) => void;
  onCompose: () => void;
  onConnectSlack: () => void;
  onDisconnectSlack: () => Promise<void>;
  onTestSlack: () => Promise<void>;
  onAddSender: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function Sidebar({
  user,
  slack,
  activeTab,
  scheduledCount,
  sentCount,
  senders,
  onSelectTab,
  onCompose,
  onConnectSlack,
  onDisconnectSlack,
  onTestSlack,
  onAddSender,
  onLogout,
}: SidebarProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const initials = user.name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <aside className="flex w-full flex-col justify-between border-b border-[#F0F1F3] bg-white px-4 py-5 lg:h-screen lg:w-[260px] lg:shrink-0 lg:border-r lg:border-b-0">
      <div>
        <div className="mb-5 px-1">
          <Logo />
        </div>

        {/* User profile pill matching Figma */}
        <div className="relative mb-4">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2.5 rounded-xl bg-[#F7F8FA] px-3 py-2.5 text-left transition-colors hover:bg-[#F0F2F5] cursor-pointer"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.name}
                  className="h-9 w-9 shrink-0 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EAF7EF] text-xs font-semibold text-[#15803D]">
                  {initials || 'U'}
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#111827]">{user.name}</p>
                <p className="truncate text-xs text-[#6B7280]">{user.email}</p>
              </div>
            </div>
            <ChevronDown className="h-4 w-4 shrink-0 text-[#6B7280]" />
          </button>

          {menuOpen && (
            <div className="absolute left-0 right-0 top-full z-30 mt-1.5 rounded-xl border border-[#E5E7EB] bg-white p-1.5 shadow-xl">
              <div className="border-b border-[#F3F4F6] px-2.5 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                  Senders ({senders.length})
                </p>
                <div className="mt-1.5 space-y-1">
                  {senders.slice(0, 3).map((s) => (
                    <p key={s.id} className="truncate text-xs text-[#374151]">
                      {s.email}
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    setMenuOpen(false);
                    await onAddSender();
                  }}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#16A34A] hover:underline cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Ethereal Sender
                </button>
              </div>

              <a
                href={api.getBullBoardUrl()}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6]"
              >
                <Activity className="h-3.5 w-3.5 text-[#6B7280]" />
                BullMQ Queue Dashboard
              </a>

              <button
                type="button"
                onClick={async () => {
                  setMenuOpen(false);
                  await onLogout();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                Logout
              </button>
            </div>
          )}
        </div>

        {/* Compose primary outline button */}
        <Button
          variant="outlineGreen"
          onClick={onCompose}
          className="mb-6 w-full rounded-full py-2.5 font-semibold"
        >
          Compose
        </Button>

        {/* Core navigation */}
        <div>
          <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
            CORE
          </p>
          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => onSelectTab('scheduled')}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm transition-colors cursor-pointer ${
                activeTab === 'scheduled'
                  ? 'bg-[#EAF7EF] font-semibold text-[#111827]'
                  : 'font-medium text-[#4B5563] hover:bg-[#F9FAFB]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Clock className="h-4 w-4 text-[#4B5563]" />
                Scheduled
              </span>
              <span className="text-xs font-medium text-[#6B7280]">{scheduledCount}</span>
            </button>

            <button
              type="button"
              onClick={() => onSelectTab('sent')}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm transition-colors cursor-pointer ${
                activeTab === 'sent'
                  ? 'bg-[#EAF7EF] font-semibold text-[#111827]'
                  : 'font-medium text-[#4B5563] hover:bg-[#F9FAFB]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Send className="h-4 w-4 text-[#4B5563]" />
                Sent
              </span>
              <span className="text-xs font-medium text-[#6B7280]">{sentCount}</span>
            </button>
          </nav>
        </div>
      </div>

      {/* Slack Integration & Queue Visibility Footer */}
      <div className="mt-6 space-y-2.5 border-t border-[#F0F1F3] pt-4">
        <div className="rounded-xl border border-[#F0F1F3] bg-[#FAFAFA] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
              <MessageSquare className="h-3.5 w-3.5 text-[#16A34A]" />
              Slack Alerts
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                slack.connected
                  ? 'bg-[#EAF7EF] text-[#15803D]'
                  : 'bg-[#F3F4F6] text-[#6B7280]'
              }`}
            >
              {slack.connected ? 'Connected' : 'Off'}
            </span>
          </div>

          {slack.connected ? (
            <div className="mt-2 space-y-2">
              <p className="truncate text-[11px] text-[#6B7280]">
                {slack.teamName || 'Workspace'}
                {slack.channelName ? ` • ${slack.channelName}` : ''}
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void onTestSlack()}
                  className="flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6] cursor-pointer"
                >
                  Test Alert
                </button>
                <button
                  type="button"
                  onClick={() => void onDisconnectSlack()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2 py-1 text-[11px] font-medium text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                  title="Disconnect Slack"
                >
                  <Unplug className="h-3 w-3" />
                  Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2">
              <p className="mb-2 text-[11px] text-[#6B7280]">
                Get instant Slack alerts when an hourly limit is reached.
              </p>
              <button
                type="button"
                onClick={onConnectSlack}
                className="w-full rounded-lg border border-[#22C55E] bg-white px-2.5 py-1.5 text-xs font-medium text-[#16A34A] hover:bg-[#ECFDF5] cursor-pointer"
              >
                Connect Slack
              </button>
            </div>
          )}
        </div>

        <a
          href={api.getBullBoardUrl()}
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-[#6B7280] hover:bg-[#F4F5F7] hover:text-[#111827]"
        >
          <span className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5" />
            Live Queue Monitor
          </span>
          <span className="text-[11px]">↗</span>
        </a>
      </div>
    </aside>
  );
}
