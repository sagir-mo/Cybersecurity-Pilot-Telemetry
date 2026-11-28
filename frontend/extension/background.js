// One MV3 worker relays authenticated API calls; content scripts never receive the token.
const BACKEND_URL = 'http://127.0.0.1:3001';
let queueWork = Promise.resolve();
const serialQueue = action => {
  const result = queueWork.then(action);
  queueWork = result.catch(() => {});
  return result;
};
async function api(path, method = 'GET', body, suppliedToken) {
  if (!/^\/api\/(challenges|sessions|attempts(?:\/active|\/[0-9a-f-]+(?:\/end|\/chat|\/navigation)?)?|telemetry|gemini)$/.test(path) || !['GET','POST'].includes(method)) {
    throw new Error('Unsupported API request.');
  }
  const token = suppliedToken || (await chrome.storage.session.get('accessToken')).accessToken;
  if (!token) throw Object.assign(new Error('Open the dashboard and pair this extension first.'), { status: 401 });
  const response = await fetch(`${BACKEND_URL}${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(path === '/api/gemini' ? {...body,async:true} : body) } : {}), credentials: 'omit',
    // AI submission acknowledges promptly; the panel's existing chat poll retrieves the result.
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || `Backend returned ${response.status}.`), { status: response.status });
  return data;
}
async function flush() {
  return serialQueue(async () => {
    const { pendingEvents = [] } = await chrome.storage.local.get('pendingEvents');
    for (const item of pendingEvents) {
      if (item.blocked) continue;
      try {
        await api('/api/telemetry', 'POST', item.event);
        item.sent = true;
      } catch (error) {
        item.error = error.message;
        if (error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 429) item.blocked = true;
        else break;
      }
    }
    await chrome.storage.local.set({ pendingEvents: pendingEvents.filter(item => !item.sent) });
  });
}
chrome.alarms.create('flush-telemetry', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => { flush().catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { flush().catch(() => {}); });
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const task = async () => {
    if (message.action === 'pair') {
      if (!sender.url?.startsWith(chrome.runtime.getURL('popup.html'))) throw new Error('Pair from the extension popup.');
      await api('/api/sessions', 'GET', undefined, message.token);
      await chrome.storage.session.set({ accessToken: message.token });
      flush().catch(() => {});
      return { paired: true };
    }
    if (message.action === 'api') return api(message.path, message.method, message.body);
    if (message.action === 'queue_event') {
      await serialQueue(async () => {
        const { pendingEvents = [] } = await chrome.storage.local.get('pendingEvents');
        if (pendingEvents.length >= 500) throw new Error('Telemetry queue is full. Export it from the popup and restore the backend connection.');
        if (!pendingEvents.some(item => item.event.event_id === message.event.event_id)) pendingEvents.push({ event: message.event });
        await chrome.storage.local.set({ pendingEvents });
      });
      flush().catch(() => {});
      return { queued: true };
    }
    if (message.action === 'retry_events') {
      await serialQueue(async () => {
        const { pendingEvents = [] } = await chrome.storage.local.get('pendingEvents');
        pendingEvents.forEach(item => { item.blocked = false; });
        await chrome.storage.local.set({ pendingEvents });
      });
      await flush();
      return { retried: true };
    }
    throw new Error('Unsupported extension action.');
  };
  task().then(data => sendResponse({ ok: true, data }), error => sendResponse({ ok: false, error: error.message, status: error.status }));
  return true;
});
