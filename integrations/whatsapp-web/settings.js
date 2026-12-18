const status = document.querySelector('#status');
async function update() {
  const { token, lastStatus, captureStatus } = await chrome.storage.local.get(['token', 'lastStatus', 'captureStatus']);
  status.textContent = token ? [captureStatus || 'Reload WhatsApp Web to start watching.', lastStatus].filter(Boolean).join(' ') : 'Import paused.';
}
document.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  await chrome.storage.local.set({ token: document.querySelector('#token').value.trim(), lastStatus: '' });
  event.target.reset();
  await update();
});
document.querySelector('#stop').addEventListener('click', async () => {
  await chrome.storage.local.remove(['token', 'lastStatus']);
  await update();
});
chrome.storage.onChanged.addListener(update);
void update();
