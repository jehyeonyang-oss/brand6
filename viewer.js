'use strict';
const $ = (s) => document.querySelector(s);
const valid = /^[A-Za-z0-9_-]{43}$/;
const secret = location.hash.slice(1);
const query = new URLSearchParams(location.search);
const pdfIndex = query.get('pdf');
const reportIndex = query.get('b');
const base = new URL('./', location.href).href;
const target = (q = '') => base + q + '#' + secret;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let key;

function unlock(message) {
  $('#caption').textContent = '열람 링크가 필요합니다';
  $('#message').textContent = message;
  $('progress').hidden = true;
  $('progress').style.display = 'none';
  $('#unlock').hidden = false;
  $('#open').onclick = () => {
    const token = $('#link').value.trim().split('#').pop();
    if (!valid.test(token)) {
      $('#message').textContent = '링크 끝까지 복사했는지 확인해 주세요.';
      return;
    }
    location.replace(location.pathname + location.search + '#' + token);
    location.reload();
  };
  $('#link').onkeydown = (event) => { if (event.key === 'Enter') $('#open').click(); };
}

async function read(name) {
  const resp = await fetch('data/' + name + '.bin?v=20261222', { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!resp.ok) throw new Error('Fetch failed');
  const meter = $('progress');
  const total = Number(resp.headers.get('Content-Length'));
  let bytes;
  if (total && resp.body && total < 100000000 && !resp.headers.get('content-encoding')) {
    const reader = resp.body.getReader();
    bytes = new Uint8Array(total);
    let offset = 0;
    meter.max = total;
    meter.value = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value, offset);
      offset += value.byteLength;
      meter.value = offset;
      if (total > 1000000) $('#message').textContent = (offset/1e6).toFixed(1) + ' / ' + (total/1e6).toFixed(1) + ' MB';
    }
    if (offset !== total) throw new Error('Truncated response');
  } else {
    bytes = new Uint8Array(await resp.arrayBuffer());
  }
  return new Uint8Array(await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: encoder.encode(name)
  }, key, bytes.subarray(12)));
}

function render(markup) {
  const doc = new DOMParser().parseFromString(markup, 'text/html');
  doc.querySelectorAll('script').forEach(node => node.remove());
  doc.querySelectorAll('[onclick]').forEach(node => node.removeAttribute('onclick'));
  doc.querySelectorAll('a').forEach(a => { a.rel = 'noopener noreferrer'; });
  document.title = doc.title;
  $('#loader').replaceWith(doc.querySelector('style'));
  document.body.replaceWith(doc.body);
}

function showHome(doc) {
  render(doc);
  document.querySelectorAll('.c').forEach((card, position) => {
    const i = card.dataset.report ?? position;
    card.href = target('?b=' + i);
    const pdf = card.querySelector('u');
    const link = document.createElement('a');
    link.href = target('?pdf=' + i);
    link.style.color = 'inherit';
    link.textContent = pdf.textContent;
    link.setAttribute('aria-label', card.querySelector('b').textContent + ' PDF');
    link.addEventListener('click', e => e.stopPropagation());
    pdf.replaceWith(link);
  });
}

function asDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// The two interactive documents run with an opaque origin, isolated from the URL key.
function openInteractive(markup, title) {
  document.title = title;
  document.body.className = 'pdf';
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
  frame.setAttribute('allowfullscreen', '');
  frame.referrerPolicy = 'no-referrer';
  frame.srcdoc = markup;
  document.body.replaceChildren(frame);
  frame.focus();
}

async function showReport(bytes) {
  const offset = 4 + new DataView(bytes.buffer).getUint32(0, true);
  const bundle = JSON.parse(decoder.decode(bytes.subarray(4, offset)));
  let markup = bundle.html;
  let pos = offset;
  const replacements = new Map();
  for (const [path, size, type] of bundle.assets) {
    const blob = new Blob([bytes.subarray(pos, pos + size)], { type });
    pos += size;
    replacements.set(path, bundle.interactive ? asDataURL(blob) : URL.createObjectURL(blob));
  }
  if (pos !== bytes.length) throw new Error('Invalid data');
  if (bundle.interactive) {
    await Promise.all([...replacements].map(async ([path, url]) => replacements.set(path, await url)));
    markup = markup.replace(/src="(assets\/[^"]+)"/g, (attr, path) => {
      if (!replacements.has(path)) throw new Error('Image missing from report');
      return 'src="' + replacements.get(path) + '"';
    });
    return openInteractive(markup, bundle.title);
  }
  for (const [path, url] of replacements) markup = markup.replaceAll(path, url);
  render(markup);
  const resize = () => {
    const zoom = innerWidth < 1300 ? innerWidth / 1300 : '';
    document.querySelectorAll('.sl').forEach(s => { s.style.zoom = zoom; });
  };
  resize();
  window.addEventListener('resize', resize, { passive: true });
}

function showPDF(home, data, i) {
  const doc = new DOMParser().parseFromString(home, 'text/html');
  const card = doc.querySelector('.c[data-report="' + i + '"]') || doc.querySelectorAll('.c')[i];
  const name = card.querySelector('b').textContent;
  const filename = card.dataset.filename || card.getAttribute('href').split('/')[0] + '_story.pdf';
  const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
  document.title = name + ' · PDF';
  document.body.className = 'pdf';
  const nav = document.createElement('nav');
  const back = document.createElement('a');
  back.href = target();
  back.textContent = '목록';
  const label = document.createElement('strong');
  label.textContent = name;
  const save = document.createElement('a');
  save.href = url;
  save.download = filename;
  save.textContent = 'PDF 저장';
  nav.append(back, label, save);
  document.body.replaceChildren(nav);
  if (navigator.pdfViewerEnabled === false || /iPhone|iPod|iPad|Android/.test(navigator.userAgent)) {
    const panel = document.createElement('main');
    const open = document.createElement('a');
    open.href = url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.textContent = 'PDF 열기';
    const desc = document.createElement('p');
    desc.textContent = '기기에서 원본 PDF를 열거나 저장할 수 있어요.';
    desc.style.marginBottom = '18px';
    panel.append(desc, open);
    document.body.append(panel);
  } else {
    const frame = document.createElement('iframe');
    frame.title = name + ' PDF';
    frame.src = url;
    document.body.append(frame);
  }
}

async function start() {
  if (!valid.test(secret)) return unlock('전달받은 전체 링크를 붙여넣어 주세요.');
  const bytes = Uint8Array.from(atob(secret.replace(/_/g,'/').replace(/-/g,'+') + '='), s => s.charCodeAt(0));
  key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
  const home = decoder.decode(await read('home'));
  if (/^[0-7]$/.test(pdfIndex)) {
    $('#caption').textContent = '원본 PDF를 열고 있어요';
    showPDF(home, await read('p' + pdfIndex), Number(pdfIndex));
  } else if (/^[0-7]$/.test(reportIndex)) {
    await showReport(await read('r' + reportIndex));
  } else {
    showHome(home);
  }
}
window.addEventListener('hashchange', () => location.reload());
start().catch(error => {
  if (error.name === 'OperationError') return unlock('링크가 올바른지 확인해 주세요.');
  if (!$('main')) return;
  $('#caption').textContent = '자료를 불러오지 못했어요';
  $('#message').textContent = '인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
  $('progress').style.display = 'none';
  $('#retry').hidden = false;
  $('#retry').onclick = () => location.reload();
});
