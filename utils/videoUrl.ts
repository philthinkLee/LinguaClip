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
