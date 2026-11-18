const id = new URLSearchParams(location.search).get('id');
const out = document.getElementById('out');
const state = document.getElementById('state');
document.getElementById('title').textContent = id;
document.title = `yaver · ${id}`;
let since = 0;

async function poll() {
  const r = await chrome.runtime.sendMessage({ type: 'logs', profileId: id, since });
  if (!r?.ok) {
    state.textContent = r?.error || 'bağlantı yok';
    return;
  }
  state.textContent = r.status ? `· ${r.status}` : '';
  if (r.reset) {
    out.replaceChildren();
  }
  const frag = document.createDocumentFragment();
  for (const line of r.lines || []) {
    const span = document.createElement('span');
    if (line.stream === 'stderr') span.className = 'err';
    if (line.stream === 'yaver') span.className = 'sys';
    span.textContent = line.text + '\n';
    frag.append(span);
  }
  out.append(frag);
  since = r.next ?? since;
  if (document.getElementById('follow').checked && r.lines?.length) out.scrollTop = out.scrollHeight;
}

poll();
setInterval(poll, 1000);
