export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}

export interface SlackStatus {
  connected: boolean;
  teamId?: string;
  teamName?: string | null;
  channelId?: string | null;
  channelName?: string | null;
  connectedAt?: string;
}

export interface AuthMeResponse {
  user: User;
  slack: SlackStatus;
}

export interface Sender {
  id: string;
  email: string;
  name: string;
  smtpHost: string;
  smtpPort: number;
  hourlyLimit: number;
  isActive: boolean;
  currentHourUsage?: number;
  hourWindow?: string;
  createdAt: string;
}

export type EmailStatus =
  | 'scheduled'
  | 'processing'
  | 'rate_limited'
  | 'sent'
  | 'failed';

export type EmailTab = 'scheduled' | 'sent';

export interface EmailItem {
  id: string;
  campaignId: string | null;
  senderId: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  body: string;
  status: EmailStatus;
  scheduledAt: string;
  sentAt: string | null;
  lastError?: string | null;
  etherealPreviewUrl: string | null;
  createdAt: string;
}

export interface EmailsListResponse {
  source: 'elasticsearch' | 'postgres';
  page: number;
  limit: number;
  total: number;
  emails: EmailItem[];
}

export interface EmailStatsResponse {
  emails: {
    scheduled: number;
    rateLimited: number;
    processing: number;
    sent: number;
    failed: number;
  };
  queue: {
    wait?: number;
    active?: number;
    delayed?: number;
    completed?: number;
    failed?: number;
  };
}

export interface ScheduleEmailPayload {
  subject: string;
  body: string;
  startTime: string;
  delayBetweenEmailsMs: number;
  hourlyLimit: number;
  senderId?: string;
  recipients: string[];
}

export interface ScheduleEmailResponse {
  campaignId: string;
  sender: {
    id: string;
    email: string;
    name: string;
  };
  scheduledCount: number;
  invalidCount: number;
  startTime: string;
  delayBetweenEmailsMs: number;
  hourlyLimit: number;
}
