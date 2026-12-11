const KEY = 'nemotron-chats';
const $ = id => document.getElementById(id);
const input = $('input'), column = $('column'), scroller = $('scroll'), body = document.body;
const narrow = matchMedia('(max-width: 800px)');
let chats = [], current = null, controller = null;
try { chats = JSON.parse(localStorage.getItem(KEY)) || []; } catch {}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(chats)); }
  catch { note(column, 'This browser couldn’t save the chat. Delete old chats to free space.'); }
}
function make(tag, cls, text = '') {
  const el = document.createElement(tag);
  el.className = cls; el.textContent = text;
  return el;
}
function note(parent, text) {
  if (!parent.querySelector(':scope > .note')) parent.append(make('p', 'note', text));
}
function copyButton(label, text) {
  const b = make('button', 'copy', label);
  b.type = 'button';
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; }
    catch { b.textContent = 'Copy failed'; }
    setTimeout(() => b.textContent = label, 1500);
  };
  return b;
}
function render(el, md, done) {
  const stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  el.innerHTML = DOMPurify.sanitize(marked.parse(md, { breaks: true, gfm: true }));
  el.querySelectorAll('pre').forEach(pre => {
    const box = make('div', 'code');
    pre.replaceWith(box);
    box.append(copyButton('Copy', pre.textContent), pre);
  });
  el.querySelectorAll('table').forEach(t => {
    const box = make('div', 'table'); t.replaceWith(box); box.append(t);
  });
  if (done) el.append(copyButton('Copy answer', md));
  if (stick) scroller.scrollTop = scroller.scrollHeight;
}
function list() {
  $('title').textContent = current?.title || '';
  let group = '';
  $('list').replaceChildren(...chats.flatMap(chat => {
    const row = make('div', chat === current ? 'row on' : 'row');
    const open = make('button', 'open', chat.title);
    open.onclick = () => show(chat);
    const del = make('button', 'del', '×');
    del.setAttribute('aria-label', 'Delete chat');
    del.onclick = () => {
      if (!confirm('Delete this chat?')) return;
      chats = chats.filter(c => c !== chat);
      save();
      current === chat ? show(null) : list();
    };
    row.append(open, del);
    const label = new Date(chat.id).toDateString() === new Date().toDateString() ? 'Today' : 'Earlier';
    if (label === group) return [row];
    group = label;
    return [make('p', 'group', label), row];
  }));
}
function show(chat) {
  if (chat && chat === current) { if (narrow.matches) body.classList.remove('drawer'); return; }
  controller?.abort();
  current = chat;
  body.classList.toggle('home', !chat);
  if (narrow.matches) body.classList.remove('drawer');
  $('greet').textContent = greeting();
  column.replaceChildren();
  for (const m of chat?.messages || []) {
    const el = make('div', m.role === 'user' ? 'user' : 'bot', m.content);
    column.append(el);
    if (m.role === 'assistant') render(el, m.content, true);
  }
  scroller.scrollTop = scroller.scrollHeight;
  list();
}
function greeting() {
  const h = new Date().getHours();
  return `Good ${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}. How can I help?`;
}
function resize() {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 180) + 'px';
}
function busy(on) {
  $('send').textContent = on ? '■' : '↑';
  $('send').setAttribute('aria-label', on ? 'Stop' : 'Send');
}

async function ask(text) {
  if (controller) return;
  const chat = current || { id: Date.now(), title: text.slice(0, 48), messages: [] };
  if (!current) { column.replaceChildren(); chats.unshift(chat); current = chat; body.classList.remove('home'); }
  const question = { role: 'user', content: text };
  chat.messages.push(question);
  save(); list();
  const bot = make('div', 'bot thinking', 'Thinking');
  column.append(make('div', 'user', text), bot);
  scroller.scrollTop = scroller.scrollHeight;
  const request = controller = new AbortController();
  busy(true);
  let answer = '', problem = '', frame = 0;
  const reply = { role: 'assistant', content: '' };
  const keep = () => {
    if (!answer || !chats.includes(chat)) return;
    reply.content = answer;
    if (!chat.messages.includes(reply)) chat.messages.splice(chat.messages.indexOf(question) + 1, 0, reply);
    save();
  };
  addEventListener('pagehide', keep, { once: true });
  try {
    const res = await fetch('/.netlify/functions/chat', {
      method: 'POST', signal: request.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: chat.messages.slice(-19).map(m => ({
        role: m.role, content: m.content })) })
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      for (const part of parts) {
        const data = part.slice(6);
        if (!part.startsWith('data: ') || data === '[DONE]') continue;
        answer += JSON.parse(data);
        frame ||= requestAnimationFrame(() => { frame = 0; bot.classList.remove('thinking'); render(bot, answer); });
      }
    }
    if (!answer) problem = 'No answer came back. Send your message again.';
  } catch (err) {
    problem = err.name === 'AbortError' ? 'Stopped.' : `Couldn’t get an answer: ${err.message}`;
  }
  cancelAnimationFrame(frame);
  removeEventListener('pagehide', keep);
  if (controller === request) { controller = null; busy(false); }
  bot.classList.remove('thinking');
  const alive = chats.includes(chat);
  if (alive && answer) keep();
  if (alive && !answer) {
    chat.messages.splice(chat.messages.indexOf(question), 1);
    if (!chat.messages.length) {
      chats = chats.filter(c => c !== chat);
      if (current === chat) current = null;
    }
    save(); list();
    if ((current === chat || !current) && body.contains(bot) && !input.value) { input.value = text; resize(); }
  }
  if (answer) render(bot, answer, true); else bot.textContent = '';
  if (problem) note(bot, problem);
}

$('form').onsubmit = e => {
  e.preventDefault();
  if (controller) return controller.abort();
  const text = input.value.trim();
  if (!text) return;
  input.value = ''; resize();
  ask(text);
};
input.oninput = resize;
input.onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) {
    e.preventDefault();
    if (!controller) $('form').requestSubmit();
  }
};
$('new').onclick = $('top-new').onclick = () => show(null);
const track = () => $('down').hidden = body.classList.contains('home') || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
scroller.onscroll = track;
new ResizeObserver(track).observe(column);
$('down').onclick = () => scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
$('menu').onclick = () => body.classList.toggle('drawer');
$('shade').onclick = () => body.classList.remove('drawer');
narrow.onchange = () => body.classList.toggle('drawer', !narrow.matches);

// keep the composer above the iPhone keyboard
const fit = () => {
  if (visualViewport.scale > 1.01) return;
  document.documentElement.style.setProperty('--app', visualViewport.height + 'px');
  scrollTo(0, 0);
};
visualViewport?.addEventListener('resize', fit);

body.classList.toggle('drawer', !narrow.matches);
show(null);
