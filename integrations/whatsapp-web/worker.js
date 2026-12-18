chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.origin !== 'https://web.whatsapp.com') return;
  if (message?.type === 'advocate360-whatsapp-state') {
    const states = {
      closed: 'Open a client chat in WhatsApp Web.',
      unsupported: 'No readable direct-chat messages are visible.',
      hidden: 'This chat hides the client phone number. Open a chat where the number is visible in its header.',
      warming: 'Reading the open chat. Wait a few seconds before sending a test message.',
      ready: 'Watching the open chat for new incoming text.',
    };
    if (!Object.hasOwn(states, message.state)) return;
    void chrome.storage.local.set({ captureStatus: states[message.state] }).then(() => reply(true));
    return true;
  }
  if (message?.type !== 'advocate360-whatsapp') return;
  void (async () => {
    const { token } = await chrome.storage.local.get('token');
    if (!token) return reply({ retry: true });
    const response = await fetch('http://127.0.0.1:3000/api/whatsapp-web/import', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ messageId: message.id, phone: message.phone, body: message.body }),
    });
    if (response.status === 401) throw new Error('Import token rejected. Copy the current token from backend/.env.');
    if (!response.ok) throw new Error('Import request failed (' + response.status + ').');
    const { status } = await response.json();
    await chrome.storage.local.set({ lastStatus: status === 'imported'
      ? 'Incoming message saved to the case.' : 'Message skipped. It may already be imported or lack a unique case match.' });
    reply({ retry: false });
  })().catch(async (error) => {
    await chrome.storage.local.set({ lastStatus: error instanceof TypeError
      ? 'Cannot reach Advocate 360 on port 3000. Check the backend.' : error.message });
    reply({ retry: true });
  });
  return true;
});
