import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ComposeView } from '../components/ComposeView';
import { EmailDetailModal } from '../components/EmailDetailModal';
import { EmailList } from '../components/EmailList';
import { Sidebar } from '../components/Sidebar';
import { TopBar } from '../components/TopBar';
import { Spinner } from '../components/ui/Spinner';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../lib/api';
import type { EmailItem, EmailStatsResponse, EmailStatus, EmailTab, Sender } from '../types';

export function DashboardPage() {
  const { user, slack, loading: authLoading, refreshAuth, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState<EmailTab>('scheduled');
  const [isComposing, setIsComposing] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<EmailStatus | 'all'>('all');

  const [page, setPage] = useState(1);
  const limit = 25;

  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [total, setTotal] = useState(0);
  const [searchSource, setSearchSource] = useState<'elasticsearch' | 'postgres'>('postgres');
  const [loadingEmails, setLoadingEmails] = useState(true);

  const [stats, setStats] = useState<EmailStatsResponse | null>(null);
  const [senders, setSenders] = useState<Sender[]>([]);
  const [selectedEmail, setSelectedEmail] = useState<EmailItem | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/login', { replace: true });
    }
  }, [authLoading, user, navigate]);

  // Handle Slack OAuth redirect feedback
  useEffect(() => {
    const slackParam = searchParams.get('slack');
    const slackError = searchParams.get('slack_error');
    if (slackParam === 'connected') {
      showToast('Slack workspace connected! Rate-limit alerts are active.', 'success');
      void refreshAuth();
      setSearchParams({}, { replace: true });
    } else if (slackError) {
      showToast(`Slack connection failed: ${slackError.replace(/_/g, ' ')}`, 'error');
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, showToast, refreshAuth]);

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const fetchDashboardData = useCallback(async () => {
    if (!user) return;
    setLoadingEmails(true);
    try {
      const [emailsRes, statsRes, sendersRes] = await Promise.all([
        api.getEmails({ tab: activeTab, q: debouncedQuery, page, limit }),
        api.getStats(),
        api.getSenders(),
      ]);
      setEmails(emailsRes.emails);
      setTotal(emailsRes.total);
      setSearchSource(emailsRes.source);
      setStats(statsRes);
      setSenders(sendersRes.senders);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load dashboard data', 'error');
    } finally {
      setLoadingEmails(false);
    }
  }, [user, activeTab, debouncedQuery, page, showToast]);

  useEffect(() => {
    void fetchDashboardData();
  }, [fetchDashboardData]);

  // Keep scheduled/sent counts & statuses fresh while jobs are actively processing
  useEffect(() => {
    if (!user || isComposing) return;
    const interval = window.setInterval(() => {
      void fetchDashboardData();
    }, 8000);
    return () => window.clearInterval(interval);
  }, [user, isComposing, fetchDashboardData]);

  const availableStatuses: EmailStatus[] = useMemo(
    () =>
      activeTab === 'scheduled'
        ? ['scheduled', 'processing', 'rate_limited']
        : ['sent', 'failed'],
    [activeTab],
  );

  const visibleEmails = useMemo(() => {
    if (statusFilter === 'all') return emails;
    return emails.filter((e) => e.status === statusFilter);
  }, [emails, statusFilter]);

  const scheduledCount =
    (stats?.emails.scheduled ?? 0) +
    (stats?.emails.rateLimited ?? 0) +
    (stats?.emails.processing ?? 0);
  const sentCount = (stats?.emails.sent ?? 0) + (stats?.emails.failed ?? 0);

  const handleConnectSlack = () => {
    window.location.href = api.getSlackAuthorizeUrl();
  };

  const handleDisconnectSlack = async () => {
    try {
      await api.disconnectSlack();
      await refreshAuth();
      showToast('Slack integration disconnected.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to disconnect Slack', 'error');
    }
  };

  const handleTestSlack = async () => {
    try {
      await api.sendSlackTest();
      showToast('Test Slack alert delivered!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send test Slack alert', 'error');
    }
  };

  const handleAddSender = async () => {
    try {
      const res = await api.createSender({});
      setSenders((prev) => [...prev, res.sender]);
      showToast(`Added Ethereal sender: ${res.sender.email}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create sender', 'error');
    }
  };

  const handleCancelEmail = async (emailId: string) => {
    try {
      await api.cancelEmail(emailId);
      showToast('Scheduled email cancelled.', 'info');
      await fetchDashboardData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to cancel email', 'error');
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  if (authLoading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <Spinner size="lg" />
      </div>
    );
  }

  if (isComposing) {
    return (
      <ComposeView
        senders={senders}
        onBack={() => setIsComposing(false)}
        onSenderCreated={(newSender) => setSenders((prev) => [...prev, newSender])}
        onScheduled={async () => {
          setIsComposing(false);
          setActiveTab('scheduled');
          setPage(1);
          await fetchDashboardData();
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-white lg:flex-row">
      <Sidebar
        user={user}
        slack={slack}
        activeTab={activeTab}
        scheduledCount={scheduledCount}
        sentCount={sentCount}
        senders={senders}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setStatusFilter('all');
          setPage(1);
        }}
        onCompose={() => setIsComposing(true)}
        onConnectSlack={handleConnectSlack}
        onDisconnectSlack={handleDisconnectSlack}
        onTestSlack={handleTestSlack}
        onAddSender={handleAddSender}
        onLogout={handleLogout}
      />

      <main className="flex min-w-0 flex-1 flex-col bg-white">
        <TopBar
          user={user}
          slack={slack}
          searchQuery={searchQuery}
          statusFilter={statusFilter}
          availableStatuses={availableStatuses}
          loading={loadingEmails}
          onSearchChange={setSearchQuery}
          onStatusFilterChange={setStatusFilter}
          onRefresh={() => void fetchDashboardData()}
          onConnectSlack={handleConnectSlack}
          onLogout={handleLogout}
        />

        <EmailList
          tab={activeTab}
          emails={visibleEmails}
          loading={loadingEmails}
          searchQuery={debouncedQuery}
          searchSource={searchSource}
          page={page}
          limit={limit}
          total={total}
          onPageChange={setPage}
          onSelectEmail={setSelectedEmail}
          onCancelEmail={handleCancelEmail}
          onCompose={() => setIsComposing(true)}
        />
      </main>

      <EmailDetailModal email={selectedEmail} onClose={() => setSelectedEmail(null)} />
    </div>
  );
}
