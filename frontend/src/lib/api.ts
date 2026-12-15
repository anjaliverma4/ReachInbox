import type {
  AuthMeResponse,
  EmailStatsResponse,
  EmailsListResponse,
  EmailTab,
  ScheduleEmailPayload,
  ScheduleEmailResponse,
  Sender,
  SlackStatus,
} from '../types';

const API_BASE = import.meta.env.VITE_API_URL ?? '';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { error?: string; message?: string };
      message = data.error || data.message || message;
    } catch {
      // Ignore JSON parse failure on non-JSON error responses
    }
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as T;
}

export const api = {
  getGoogleAuthUrl(): string {
    return `${API_BASE}/api/auth/google`;
  },

  getSlackAuthorizeUrl(): string {
    return `${API_BASE}/api/integrations/slack/authorize`;
  },

  getBullBoardUrl(): string {
    return `${API_BASE}/admin/queues`;
  },

  getMe(): Promise<AuthMeResponse> {
    return request<AuthMeResponse>('/api/auth/me');
  },

  logout(): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  getSlackStatus(): Promise<SlackStatus> {
    return request<SlackStatus>('/api/integrations/slack/status');
  },

  disconnectSlack(): Promise<{ disconnected: boolean }> {
    return request<{ disconnected: boolean }>('/api/integrations/slack/disconnect', {
      method: 'POST',
    });
  },

  sendSlackTest(): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/integrations/slack/test', {
      method: 'POST',
    });
  },

  getSenders(): Promise<{ senders: Sender[] }> {
    return request<{ senders: Sender[] }>('/api/senders');
  },

  createSender(payload: { name?: string; hourlyLimit?: number }): Promise<{ sender: Sender }> {
    return request<{ sender: Sender }>('/api/senders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getEmails(params: {
    tab: EmailTab;
    q?: string;
    page?: number;
    limit?: number;
  }): Promise<EmailsListResponse> {
    const search = new URLSearchParams({
      tab: params.tab,
      page: String(params.page ?? 1),
      limit: String(params.limit ?? 25),
    });
    if (params.q?.trim()) {
      search.set('q', params.q.trim());
    }
    return request<EmailsListResponse>(`/api/emails?${search.toString()}`);
  },

  getStats(): Promise<EmailStatsResponse> {
    return request<EmailStatsResponse>('/api/emails/stats');
  },

  scheduleEmails(payload: ScheduleEmailPayload): Promise<ScheduleEmailResponse> {
    return request<ScheduleEmailResponse>('/api/emails/schedule', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  cancelEmail(emailId: string): Promise<{ cancelled: boolean; id: string }> {
    return request<{ cancelled: boolean; id: string }>(`/api/emails/${emailId}`, {
      method: 'DELETE',
    });
  },
};
