import { Filter, LogOut, MessageSquare, RotateCw, Search } from 'lucide-react';
import type { EmailStatus, SlackStatus, User } from '../types';

interface TopBarProps {
  user: User;
  slack: SlackStatus;
  searchQuery: string;
  statusFilter: EmailStatus | 'all';
  availableStatuses: EmailStatus[];
  loading: boolean;
  onSearchChange: (value: string) => void;
  onStatusFilterChange: (status: EmailStatus | 'all') => void;
  onRefresh: () => void;
  onConnectSlack: () => void;
  onLogout: () => Promise<void>;
}

export function TopBar({
  user,
  slack,
  searchQuery,
  statusFilter,
  availableStatuses,
  loading,
  onSearchChange,
  onStatusFilterChange,
  onRefresh,
  onConnectSlack,
  onLogout,
}: TopBarProps) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0F1F3] bg-white px-6 py-3.5">
      {/* Search + Filter + Refresh matching Figma */}
      <div className="flex flex-1 items-center gap-2.5 min-w-[260px]">
        <div className="flex w-full max-w-[540px] items-center gap-2.5 rounded-full bg-[#F4F5F7] px-4 py-2 focus-within:ring-2 focus-within:ring-[#22C55E]/30">
          <Search className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search"
            className="w-full bg-transparent text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
            aria-label="Search emails"
          />
        </div>

        <div className="relative flex items-center">
          <Filter className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#9CA3AF]" />
          <select
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value as EmailStatus | 'all')}
            className="appearance-none rounded-lg border border-transparent bg-transparent py-1.5 pl-7 pr-6 text-xs font-medium text-[#6B7280] hover:bg-[#F4F5F7] focus:outline-none cursor-pointer"
            aria-label="Filter by status"
          >
            <option value="all">All</option>
            {availableStatuses.map((st) => (
              <option key={st} value={st}>
                {st.replace('_', ' ')}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="rounded-lg p-2 text-[#6B7280] hover:bg-[#F4F5F7] hover:text-[#111827] cursor-pointer"
          title="Refresh emails"
          aria-label="Refresh emails"
        >
          <RotateCw className={`h-4 w-4 ${loading ? 'animate-spin text-[#16A34A]' : ''}`} />
        </button>
      </div>

      {/* Top header user identity + Slack quick trigger + Logout */}
      <div className="flex items-center gap-3">
        {!slack.connected && (
          <button
            type="button"
            onClick={onConnectSlack}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:border-[#22C55E] hover:text-[#16A34A] cursor-pointer"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Connect Slack
          </button>
        )}

        <div className="hidden md:flex items-center gap-2 rounded-full border border-[#F0F1F3] bg-[#FAFAFA] py-1 pl-1.5 pr-3">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.name}
              className="h-6 w-6 rounded-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#EAF7EF] text-[10px] font-semibold text-[#15803D]">
              {user.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="text-left leading-tight">
            <p className="text-xs font-medium text-[#111827]">{user.name}</p>
            <p className="text-[10px] text-[#6B7280]">{user.email}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void onLogout()}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer"
          title="Logout"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Logout</span>
        </button>
      </div>
    </header>
  );
}
