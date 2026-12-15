import { redis } from '../lib/redis';
import { env } from '../config/env';

/**
 * Formats a UTC hour window key, e.g. "2026-12-15T06".
 */
export function getHourWindow(date: Date = new Date()): string {
  return date.toISOString().slice(0, 13);
}

/**
 * Returns epoch milliseconds of the start of the next UTC hour.
 */
export function getNextHourStartMs(date: Date = new Date()): number {
  const msPerHour = 3_600_000;
  return (Math.floor(date.getTime() / msPerHour) + 1) * msPerHour;
}

export interface AcquireSlotParams {
  senderId: string;
  senderHourlyLimit: number;
  globalHourlyLimit?: number;
  minDelayMs: number;
  now?: Date;
}

export interface AcquireSlotResult {
  status: 'acquired' | 'rate_limited' | 'spacing_delayed';
  limitScope?: 'sender' | 'global';
  hourWindow: string;
  senderCount: number;
  globalCount: number;
  retryAtMs: number;
}

/**
 * Atomic Redis Lua script enforcing:
 * 1. Per-sender hourly limit
 * 2. Global hourly limit
 * 3. Minimum delay between consecutive sends for the same sender
 *
 * Safe across multiple concurrent workers and server instances.
 */
const ACQUIRE_SLOT_LUA = `
local senderKey = KEYS[1]
local globalKey = KEYS[2]
local spacingKey = KEYS[3]

local nowMs = tonumber(ARGV[1])
local senderLimit = tonumber(ARGV[2])
local globalLimit = tonumber(ARGV[3])
local minDelayMs = tonumber(ARGV[4])
local nextHourMs = tonumber(ARGV[5])

local senderCount = tonumber(redis.call('GET', senderKey) or '0')
local globalCount = tonumber(redis.call('GET', globalKey) or '0')

if senderCount >= senderLimit then
  return {0, nextHourMs, senderCount, globalCount, 'sender'}
end

if globalCount >= globalLimit then
  return {0, nextHourMs, senderCount, globalCount, 'global'}
end

local nextAllowedMs = tonumber(redis.call('GET', spacingKey) or '0')
if nextAllowedMs > nowMs then
  return {2, nextAllowedMs, senderCount, globalCount, 'spacing'}
end

local newSenderCount = redis.call('INCR', senderKey)
if newSenderCount == 1 then
  redis.call('EXPIRE', senderKey, 7200)
end

local newGlobalCount = redis.call('INCR', globalKey)
if newGlobalCount == 1 then
  redis.call('EXPIRE', globalKey, 7200)
end

if minDelayMs > 0 then
  redis.call('SET', spacingKey, tostring(nowMs + minDelayMs), 'EX', 7200)
end

return {1, nowMs, newSenderCount, newGlobalCount, 'ok'}
`;

export async function acquireSendSlot(params: AcquireSlotParams): Promise<AcquireSlotResult> {
  if (redis.status === 'wait') {
    await redis.connect();
  }

  const now = params.now ?? new Date();
  const nowMs = now.getTime();
  const hourWindow = getHourWindow(now);
  const nextHourMs = getNextHourStartMs(now);

  const senderKey = `rl:sender:${params.senderId}:${hourWindow}`;
  const globalKey = `rl:global:${hourWindow}`;
  const spacingKey = `rl:spacing:${params.senderId}`;

  const globalLimit = params.globalHourlyLimit ?? env.MAX_EMAILS_PER_HOUR_GLOBAL;

  const rawResult = (await redis.eval(
    ACQUIRE_SLOT_LUA,
    3,
    senderKey,
    globalKey,
    spacingKey,
    String(nowMs),
    String(params.senderHourlyLimit),
    String(globalLimit),
    String(params.minDelayMs),
    String(nextHourMs),
  )) as [number, number, number, number, string];

  const [code, ts, senderCount, globalCount, scope] = rawResult;

  if (code === 1) {
    return {
      status: 'acquired',
      hourWindow,
      senderCount: Number(senderCount),
      globalCount: Number(globalCount),
      retryAtMs: Number(ts),
    };
  }

  if (code === 2) {
    return {
      status: 'spacing_delayed',
      hourWindow,
      senderCount: Number(senderCount),
      globalCount: Number(globalCount),
      retryAtMs: Number(ts),
    };
  }

  return {
    status: 'rate_limited',
    limitScope: scope === 'global' ? 'global' : 'sender',
    hourWindow,
    senderCount: Number(senderCount),
    globalCount: Number(globalCount),
    retryAtMs: Number(ts),
  };
}

/**
 * Reserves an ordered, staggered timestamp in future hour windows when the current
 * hour window is exhausted, preventing thundering-herd spikes at the top of the hour.
 */
export async function reserveOverflowTimestamp(
  senderId: string,
  senderHourlyLimit: number,
  minDelayMs: number,
  now: Date = new Date(),
): Promise<number> {
  if (redis.status === 'wait') {
    await redis.connect();
  }

  const hourWindow = getHourWindow(now);
  const nextHourStartMs = getNextHourStartMs(now);
  const overflowKey = `rl:overflow:${senderId}:${hourWindow}`;

  const seq = await redis.incr(overflowKey);
  if (seq === 1) {
    await redis.expire(overflowKey, 7200);
  }

  const zeroIndex = seq - 1;
  const effectiveLimit = Math.max(1, senderHourlyLimit);
  const effectiveSpacing = Math.max(250, minDelayMs);

  const extraHours = Math.floor(zeroIndex / effectiveLimit);
  const slotInHour = zeroIndex % effectiveLimit;

  // Keep slots inside their assigned hour window even if minDelayMs * limit > 1h
  const maxSlotOffset = Math.min(slotInHour * effectiveSpacing, 3_540_000);
  return nextHourStartMs + extraHours * 3_600_000 + maxSlotOffset;
}

export async function getSenderHourlyUsage(
  senderId: string,
  now: Date = new Date(),
): Promise<{ hourWindow: string; senderCount: number; globalCount: number }> {
  if (redis.status === 'wait') {
    await redis.connect();
  }

  const hourWindow = getHourWindow(now);
  const [senderRaw, globalRaw] = await redis.mget(
    `rl:sender:${senderId}:${hourWindow}`,
    `rl:global:${hourWindow}`,
  );

  return {
    hourWindow,
    senderCount: Number(senderRaw ?? 0),
    globalCount: Number(globalRaw ?? 0),
  };
}
