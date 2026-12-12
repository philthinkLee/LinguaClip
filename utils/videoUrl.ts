// 手机和桌面共用纯链接解析，避免手机 Web 引入桌面原生命令。
export const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const matchesDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function httpHostOf(input: string): string | null {
  try {
    const u = new URL(input.trim());
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return null;
    return u.hostname.toLowerCase().replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

export function isYouTubeUrl(input: string): boolean {
  const host = httpHostOf(input);
  return !!host && (matchesDomain(host, 'youtube.com') || host === 'youtu.be');
}

export function isSupportedVideoUrl(input: string): boolean {
  const host = httpHostOf(input);
  if (!host) return false;
  return matchesDomain(host, 'youtube.com') || host === 'youtu.be'
    || matchesDomain(host, 'bilibili.com') || host === 'b23.tv'
    || matchesDomain(host, 'ted.com') || matchesDomain(host, 'vimeo.com');
}

export function youtubeVideoIdFromUrl(input: string): string | null {
  try {
    const u = new URL(input.trim());
    if (u.username || u.password || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') {
      id = /^\/([^/]+)\/?$/.exec(u.pathname)?.[1] ?? null;
    } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else id = /^\/(?:shorts|live|embed)\/([^/]+)(?:\/|$)/.exec(u.pathname)?.[1] ?? null;
    }
    return id && YT_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

export interface BilibiliVideo { id: string; page: number; short: boolean }

export function bilibiliVideo(input: string): BilibiliVideo | null {
  try {
    const url = new URL(input.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    if (url.hostname === 'b23.tv') {
      const id = /^\/([A-Za-z0-9]+)\/?$/.exec(url.pathname)?.[1];
      return id ? { id, page: 1, short: true } : null;
    }
    if (!matchesDomain(url.hostname, 'bilibili.com')) return null;
    const id = /^\/video\/(BV[A-Za-z0-9]{10}|av[1-9]\d*)\/?$/.exec(url.pathname)?.[1];
    const page = Number(url.searchParams.get('p') || 1);
    return id && Number.isSafeInteger(page) && page > 0 ? { id, page, short: false } : null;
  } catch { return null; }
}
