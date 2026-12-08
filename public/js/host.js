/* Màn hình trình chiếu và điều khiển của giáo viên. Cần đăng nhập giáo viên. */
(function () {
  'use strict';
  const { h, mount, api, levelBadge, Countdown, openStream } = window.PTA;
  const app = document.getElementById('app');
  const code = (new URLSearchParams(location.search).get('code') || '').replace(/\D/g, '').slice(0, 6);
  const KEYS = ['A', 'B', 'C', 'D'];

  let view = null;
  let joinUrl = '';
  let busy = false;
  let message = '';
  let answered = 0;
  let stream = null;
  let connOk = false;
  const countdown = new Countdown();
  let timerText = null;
  let timerBar = null;
  let progressEl = null;

  async function act(action, extra) {
    if (busy) return;
    busy = true; message = '';
    try { await api(`/api/admin/rooms/${code}/action`, { method: 'POST', body: { action, ...extra } }); }
    catch (e) { message = e.message; }
    busy = false;
    render();
  }

  function header(v) {
    return h('header', { class: 'host-top' },
      h('div', { class: 'brand' }, 'Periodic Table Adventure'),
      h('div', { class: 'host-title' }, v.title || 'Phòng chơi'),
      h('div', { class: 'host-meta' },
        h('span', null, `Mã phòng `, h('b', null, v.code)),
        h('span', null, `${v.players} học sinh`),
        connOk ? null : h('span', { class: 'warn' }, 'Mất kết nối…')));
  }

  function lobby(v) {
    const list = (v.playerList || []).map((p) => h('li', { class: 'chip' },
      h('span', null, p.name + (p.className ? ` · ${p.className}` : '')),
      h('button', { class: 'x', type: 'button', title: 'Xoá khỏi phòng', 'aria-label': `Xoá ${p.name}`, onclick: () => act('kick', { playerId: p.id }) }, '×')));
    return h('div', { class: 'lobby' },
      h('section', { class: 'join-box' },
        h('img', { class: 'qr', src: `/api/qr.svg?text=${encodeURIComponent(joinUrl)}`, alt: 'Mã QR vào phòng', width: '320', height: '320' }),
        h('p', { class: 'join-hint' }, 'Quét mã QR hoặc mở'),
        h('p', { class: 'join-url' }, joinUrl.replace(/\?code=\d+$/, '')),
        h('p', { class: 'join-hint' }, 'và nhập mã phòng'),
        h('p', { class: 'room-code' }, v.code)),
      h('section', { class: 'players' },
        h('h2', null, `Đã vào phòng: ${v.players}`),
        v.players ? h('ul', { class: 'chips' }, list) : h('p', { class: 'muted' }, 'Chờ học sinh tham gia…')));
  }

  function question(v) {
    timerText = h('span', { class: 'timer-text' });
    timerBar = h('div', { class: 'timer-fill' });
    progressEl = h('span', { class: 'progress-text' }, `Đã trả lời: ${answered}/${v.players}`);
    const closed = v.state === 'closed';
    const dist = v.distribution || {};
    const max = Math.max(1, ...KEYS.map((k) => dist[k] || 0));
    const opts = KEYS.map((k) => h('div', { class: `opt opt-${k}${closed ? (k === v.correct ? ' correct' : ' dim') : ''}` },
      h('span', { class: 'opt-key' }, k),
      h('span', { class: 'opt-text' }, v.options[k]),
      closed ? h('span', { class: 'dist' }, h('i', { style: { width: `${Math.round(((dist[k] || 0) / max) * 100)}%` } }), h('b', null, String(dist[k] || 0))) : null));
    const q = h('section', { class: 'q-wrap' },
      h('div', { class: 'q-meta' }, h('span', { class: 'q-count' }, `Câu ${v.index + 1}/${v.total}`), levelBadge(v.level),
        closed ? h('span', { class: 'progress-text' }, `${v.answered != null ? v.answered : answered}/${v.players} đã trả lời`) : progressEl,
        closed ? null : timerText),
      closed ? null : h('div', { class: 'timer' }, timerBar),
      h('h2', { class: 'q-text' }, v.content),
      h('div', { class: 'options' }, opts),
      closed ? h('p', { class: 'explain' }, h('b', null, `Đáp án ${v.correct}. `), v.explanation) : null);
    if (!closed) countdown.bind(timerText, timerBar);
    return h('div', { class: 'q-layout' }, q, closed ? board(v.top, 'Bảng xếp hạng tạm thời') : null);
  }

  function board(top, title) {
    return h('aside', { class: 'board' }, h('h2', null, title),
      h('ol', { class: 'toplist' }, (top || []).map((p) => h('li', null,
        h('span', { class: 'rk' }, String(p.rank)), h('span', { class: 'nm' }, p.name + (p.className ? ` (${p.className})` : '')),
        h('span', { class: 'sc' }, `${p.score} đ`)))));
  }

  function finished(v) {
    return h('div', { class: 'finish-layout' },
      h('h2', { class: 'finish-title' }, 'Kết thúc — Bảng xếp hạng'),
      board(v.top, `Top ${Math.min(10, (v.top || []).length)} / ${v.players} học sinh`));
  }

  function controls(v) {
    const b = (label, cls, onclick, disabled) => h('button', { class: `btn ${cls || ''}`, type: 'button', disabled: busy || disabled, onclick }, label);
    const items = [];
    if (v.state === 'lobby') items.push(b('Bắt đầu', 'primary', () => act('start'), v.players < 1));
    if (v.state === 'open') {
      items.push(b(v.paused ? 'Tiếp tục' : 'Tạm dừng', '', () => act(v.paused ? 'resume' : 'pause')));
      items.push(b('Đóng câu ngay', 'primary', () => act('close')));
    }
    if (v.state === 'closed') items.push(b(v.index + 1 < v.total ? 'Câu tiếp theo →' : 'Xem kết quả cuối', 'primary', () => act('next')));
    if (v.state !== 'finished') items.push(b('Kết thúc sớm', 'danger', () => { if (confirm('Kết thúc phòng chơi ngay bây giờ?')) act('finish'); }));
    if (v.state === 'finished') {
      items.push(h('a', { class: 'btn primary', href: `/api/admin/rooms/${code}/results.xlsx` }, 'Tải kết quả (Excel)'));
      items.push(h('a', { class: 'btn', href: '/admin.html' }, 'Về trang giáo viên'));
    }
    return h('footer', { class: 'controls' }, message ? h('span', { class: 'error' }, message) : null, items);
  }

  function render() {
    if (!view) return;
    let body;
    if (view.state === 'lobby') body = lobby(view);
    else if (view.state === 'finished') body = finished(view);
    else body = question(view);
    mount(app, header(view), h('main', { class: 'host-main' }, body), controls(view));
  }

  async function init() {
    if (!/^\d{6}$/.test(code)) { mount(app, h('p', { class: 'center big' }, 'Thiếu mã phòng. Hãy mở từ trang giáo viên.')); return; }
    try {
      const me = await api('/api/admin/me');
      if (!me.admin) { location.replace(`/admin.html?next=host&code=${code}`); return; }
      const info = await api(`/api/admin/rooms/${code}`);
      joinUrl = info.joinUrl; view = info.view; answered = view.answered || 0;
    } catch (e) {
      mount(app, h('p', { class: 'center big' }, e.status === 404 ? 'Không tìm thấy phòng này.' : e.message), h('p', { class: 'center' }, h('a', { href: '/admin.html' }, 'Về trang giáo viên')));
      return;
    }
    render();
    countdown.start();
    stream = openStream(`/api/admin/rooms/${code}/events`, {
      open: () => { connOk = true; },
      state: (v) => {
        connOk = true;
        if (!view || v.index !== view.index || v.state !== view.state) answered = v.answered || 0; else answered = v.answered != null ? v.answered : answered;
        view = v; countdown.set(v); render();
      },
      progress: (d) => {
        answered = d.answered;
        if (progressEl) progressEl.textContent = `Đã trả lời: ${d.answered}/${d.players}`;
      },
      end: (d) => { connOk = false; message = d.reason === 'deleted' ? 'Phòng đã bị xoá.' : 'Máy chủ đang khởi động lại, hãy tải lại trang.'; render(); },
      error: () => { connOk = false; render(); },
    });
  }

  init();
})();
