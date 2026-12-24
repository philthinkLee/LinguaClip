import { labBuild } from './labBuild';

// Only the signed Mac preview uses this store. Android, the web build and tests
// retain their native settings path. Persist secrets separately from backup data.
type Vault = Record<string, Record<string, string>>;
let vault: Vault = {};
let ready = false;
let writes = Promise.resolve();
let failed = false;
type Bridge = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
let invoke: Bridge;

export async function loadLabCredentials(bridge: Bridge) {
  invoke = bridge;
  if (!labBuild) return;
  const json = await invoke<string>('lab_read_keys');
  vault = json ? JSON.parse(json) : {};
  ready = true;
}

function visit(value: Record<string, unknown>, path: string, fn: (slot: string, secret: string) => string) {
  for (const [name, child] of Object.entries(value)) {
    if (child && typeof child === 'object') visit(child as Record<string, unknown>, path + '/' + name, fn);
    else if (/^(apiKey|groqKey|bailianKey|customKey)$/.test(name) && typeof child === 'string') {
      const host = name === 'apiKey' ? value.baseUrl : name === 'customKey' ? value.customUrl : '';
      value[name] = fn(JSON.stringify([path, name, host]), child);
    }
  }
}

export function readSettings(key: string) {
  const json = localStorage.getItem(key);
  if (!labBuild || !ready || !json) return json;
  const config = JSON.parse(json);
  visit(config, '', (slot, secret) => secret || vault[key]?.[slot] || '');
  return JSON.stringify(config);
}

export function writeSettings(key: string, json: string) {
  if (!labBuild) return localStorage.setItem(key, json);
  if (!ready) throw new Error('Keychain unavailable');
  const config = JSON.parse(json);
  const secrets: Record<string, string> = {};
  visit(config, '', (slot, secret) => { if (secret) secrets[slot] = secret; return ''; });
  localStorage.setItem(key, JSON.stringify(config));
  if (!failed && JSON.stringify(vault[key] ?? {}) === JSON.stringify(secrets)) return;
  vault[key] = secrets;
  writes = writes.then(async () => {
    await invoke('lab_write_keys', { json: JSON.stringify(vault) });
    failed = false;
  }).catch(() => {
    if (!failed) window.alert('无法写入 Mac 钥匙串，当前密钥可能仅本次有效。');
    failed = true;
  });
}
