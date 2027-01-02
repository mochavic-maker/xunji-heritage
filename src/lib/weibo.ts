/**
 * Utilities for parsing, validating, normalizing, and formatting Weibo post URLs
 * pasted directly from iOS Weibo App or browser (e.g. https://weibo.com/6768684837/5381157883216911).
 */

export interface ParsedWeiboLink {
  url: string;
  uid?: string;
  mid?: string;
  extractedNote?: string;
}

const WEIBO_HOST_RE = /^(?:(?:www|m|s|share|card)\.)?(?:weibo\.(?:com|cn)|t\.cn)$/i;

/**
 * Extracts and normalizes a Weibo URL from raw pasted text (handles both bare URLs
 * and Weibo iOS App share text containing a URL).
 */
export function parseWeiboInput(raw: string): ParsedWeiboLink | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Find the first http(s) URL (or bare weibo.com/... without protocol)
  const urlMatch =
    trimmed.match(/https?:\/\/[^\s\u4e00-\u9fff"'<>]+/i) ||
    trimmed.match(/(?:(?:www|m)\.)?weibo\.(?:com|cn)\/[^\s\u4e00-\u9fff"'<>]+/i);

  if (!urlMatch) return null;

  let rawUrl = urlMatch[0].replace(/[.,;!?，。；！？）】》]+$/, '');
  if (!/^https?:\/\//i.test(rawUrl)) {
    rawUrl = `https://${rawUrl}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (!WEIBO_HOST_RE.test(parsed.hostname)) {
    return null;
  }

  // Upgrade http -> https and strip noisy tracking query parameters
  parsed.protocol = 'https:';
  const keepParams = new URLSearchParams();
  for (const [k, v] of parsed.searchParams.entries()) {
    if (k === 'id' || k === 'mid' || k === 'bid') {
      keepParams.set(k, v);
    }
  }
  const qs = keepParams.toString();
  const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/';
  const normalizedUrl = `${parsed.origin}${cleanPath}${qs ? `?${qs}` : ''}`;

  // Extract UID / MID from common Weibo URL formats:
  // 1) https://weibo.com/<uid>/<mid_or_bid>
  // 2) https://m.weibo.cn/detail/<mid> or /status/<mid>
  // 3) https://m.weibo.cn/statuses/show?id=<mid>
  let uid: string | undefined;
  let mid: string | undefined;

  const pcMatch = cleanPath.match(/^\/(\d{5,})\/([A-Za-z0-9]+)$/);
  if (pcMatch) {
    uid = pcMatch[1];
    mid = pcMatch[2];
  } else {
    const mobileMatch = cleanPath.match(/^\/(?:detail|status)\/([A-Za-z0-9]+)$/);
    if (mobileMatch) {
      mid = mobileMatch[1];
    } else if (keepParams.get('id')) {
      mid = keepParams.get('id') || undefined;
    }
  }

  // If user pasted a share snippet alongside the link, extract clean text as suggested note
  const leftover = trimmed
    .replace(urlMatch[0], '')
    .replace(/^[\s:：\-—·]+|[\s:：\-—·]+$/g, '')
    .trim();
  const extractedNote =
    leftover.length >= 2 && leftover.length <= 120 ? leftover : undefined;

  return {
    url: normalizedUrl,
    uid,
    mid,
    extractedNote,
  };
}

export function formatWeiboDisplayTitle(link: {
  note?: string;
  mid?: string;
  uid?: string;
  url: string;
}): string {
  if (link.note && link.note.trim()) return link.note.trim();
  if (link.mid) return `微博 · ${link.mid}`;
  try {
    const u = new URL(link.url);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return link.url;
  }
}
