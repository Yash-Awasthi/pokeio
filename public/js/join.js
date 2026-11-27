// The start screen's "join my game" address, and the copy button behind it.

const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|::1|\[::1\])$/i;
const SITE = /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;

// A page opened over the LAN already knows the right address. A host on localhost does not: it hands out a LAN IP.
export function joinLink({ origin = '', urls = [] } = {}) {
  let host = '';
  try {
    host = new URL(origin).hostname;
  } catch {}
  if (host && !LOCAL.test(host)) return new URL(origin).origin + '/';
  const lan = urls.find(u => SITE.test(u)) || urls[0] || '';
  if (lan) return lan.replace(/\/+$/, '') + '/';
  return host ? new URL(origin).origin + '/' : '';
}

// navigator.clipboard is refused on plain http:// LAN pages, so the old selection copy is the fallback.
export async function copyText(text, { nav = globalThis.navigator, doc = globalThis.document } = {}) {
  try {
    if (nav?.clipboard?.writeText) {
      await nav.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const box = doc.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.position = 'fixed';
    box.style.opacity = '0';
    doc.body.appendChild(box);
    box.select();
    const ok = doc.execCommand('copy');
    box.remove();
    return !!ok;
  } catch {
    return false;
  }
}
