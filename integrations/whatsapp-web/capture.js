let chat;
let warmingUntil = 0;
let seen = new Set();
let running = false;
let lastState;

async function report(state) {
  if (state === lastState) return;
  await chrome.runtime.sendMessage({ type: 'advocate360-whatsapp-state', state });
  lastState = state;
}

async function scan() {
  if (running) return;
  const pane = document.querySelector('#main');
  const header = pane?.querySelector('header');
  const title = header?.querySelector('[title]')?.getAttribute('title') ?? header?.textContent;
  const rows = [...(pane?.querySelectorAll('[data-id]') ?? [])].filter((node) =>
    /^(true|false)_\d+@(?:c\.us|lid)_/.test(node.getAttribute('data-id')));
  const current = rows.at(-1)?.getAttribute('data-id').split('_')[1];
  const visiblePhone = [...(header?.querySelectorAll('[title]') ?? [])]
    .map((element) => element.title.replace(/[\s().-]/g, ''))
    .find((value) => /^\+91[6-9]\d{9}$/.test(value));
  const phone = current?.endsWith('@c.us') ? current.split('@')[0]
    : /^\+91[6-9]\d{9}$/.test(visiblePhone ?? '') ? visiblePhone : null;
  const chatKey = title && current ? title + ':' + current : null;
  if (!chatKey || chatKey !== chat) {
    chat = chatKey;
    seen = new Set();
    warmingUntil = Date.now() + 3000;
  }
  if (!chatKey) return report(pane ? 'unsupported' : 'closed');
  if (!phone) return report('hidden');
  await report(Date.now() < warmingUntil ? 'warming' : 'ready');
  running = true;
  try {
    for (const row of rows) {
      const id = row.getAttribute('data-id');
      if (seen.has(id)) continue;
      if (Date.now() < warmingUntil || !id.startsWith('false_' + current + '_')) {
        seen.add(id);
        continue;
      }
      const body = row.querySelector('.selectable-text.copyable-text, [data-pre-plain-text] .selectable-text')?.innerText?.trim();
      if (!body || body.length > 4000) continue;
      const bytes = new TextEncoder().encode(id);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const result = await chrome.runtime.sendMessage({ type: 'advocate360-whatsapp', id: key, phone, body });
      if (result && !result.retry) seen.add(id);
    }
  } finally {
    running = false;
  }
}

setInterval(() => void scan().catch(() => {}), 2000);
