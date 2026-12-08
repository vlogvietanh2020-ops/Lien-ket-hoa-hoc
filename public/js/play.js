/* Giao diện học sinh (điện thoại): vào phòng, trả lời, xem kết quả. */
(function () {
  'use strict';
  const { h, mount, api, safeStorage, levelBadge, Countdown, openStream } = window.PTA;
  const app = document.getElementById('app');
  const params = new URLSearchParams(location.search);
  const KEYS = ['A', 'B', 'C', 'D'];

  let code = (params.get('code') || '').replace(/\D/g, '').slice(0, 6);
  let session = null;          // { playerId, name, className }
  let view = null;
  let stream = null;
  let localChoice = null;      // { index, key } hiển thị ngay khi bấm, trước khi máy chủ xác nhận
  let sending = false;
  let notice = '';
  let connState = 'connecting';
  const countdown = new Countdown();
  let timerText = null;
  let timerBar = null;

  const skey = () => `pta:session:${code}`;

  // ───────────── Vào phòng ─────────────

  function renderJoin(error) {
    closeStream();
    const codeIn = h('input', { id: 'code', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '6', autocomplete: 'off', placeholder: '6 chữ số', value: code, 'aria-label': 'Mã phòng' });
    const nameIn = h('input', { id: 'name', maxlength: '30', autocomplete: 'name', placeholder: 'Ví dụ: Nguyễn Văn An', 'aria-label': 'Họ và tên' });
    const classIn = h('input', { id: 'cls', maxlength: '20', autocomplete: 'off', placeholder: 'Ví dụ: 10A3', 'aria-label': 'Lớp' });
    const err = h('p', { class: 'error', role: 'alert' }, error || '');
    const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Vào phòng');
    const form = h('form', { class: 'card form', novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      const c = codeIn.value.replace(/\D/g, '');
      if (c.length !== 6) { err.textContent = 'Mã phòng gồm 6 chữ số.'; return; }
      if (!nameIn.value.trim()) { err.textContent = 'Hãy nhập họ và tên.'; return; }
      btn.disabled = true; err.textContent = '';
      code = c;
      try {
        const r = await api(`/api/rooms/${code}/join`, { method: 'POST', body: { name: nameIn.value, className: classIn.value } });
        session = { playerId: r.playerId, name: nameIn.value.trim(), className: classIn.value.trim() };
        safeStorage.set(skey(), session);
        history.replaceState(null, '', `?code=${code}`);
        connect();
      } catch (e) {
        err.textContent = e.message;
        btn.disabled = false;
      }
    } },
    h('label', { for: 'code' }, 'Mã phòng'), codeIn,
    h('label', { for: 'name' }, 'Họ và tên'), nameIn,
    h('label', { for: 'cls' }, 'Lớp'), classIn,
    err, btn);
    mount(app, h('header', { class: 'brand-bar' }, h('span', { class: 'brand' }, 'Periodic Table Adventure')), form,
      h('p', { class: 'muted center' }, 'Chỉ nhập họ tên và lớp. Không cần tài khoản.'));
    (code ? nameIn : codeIn).focus();
  }

  // ───────────── Kết nối SSE ─────────────

  function closeStream() { if (stream) { stream.close(); stream = null; } countdown.stop(); }

  function connect() {
    closeStream();
    connState = 'connecting';
    view = null;
    render();
    stream = openStream(`/api/rooms/${code}/events?player=${encodeURIComponent(session.playerId)}`, {
      open: () => { connState = 'ok'; renderStatusOnly(); },
      state: (v) => {
        connState = 'ok';
        if (v.me === null) {                       // đã bị giáo viên xoá khỏi phòng
          safeStorage.del(skey()); session = null; closeStream();
          renderJoin('Bạn không còn trong phòng này (có thể giáo viên đã xoá). Hãy vào lại.');
          return;
        }
        if (!view || v.index !== view.index) localChoice = null;
        view = v;
        countdown.set(v);
        render();
      },
      end: (d) => { closeStream(); notice = d.reason === 'deleted' ? 'Giáo viên đã đóng phòng này.' : 'Máy chủ đang khởi động lại. Hãy tải lại trang sau ít giây.'; render(); },
      error: async () => {
        if (!stream) return;
        if (stream.readyState === EventSource.CLOSED) {      // máy chủ từ chối (không tự nối lại): thử vào lại bằng tên cũ
          closeStream();
          try {
            const r = await api(`/api/rooms/${code}/join`, { method: 'POST', body: { name: session.name, className: session.className } });
            session.playerId = r.playerId; safeStorage.set(skey(), session); connect();
          } catch (e) { safeStorage.del(skey()); session = null; renderJoin(e.status === 404 ? 'Phòng không còn tồn tại.' : e.message); }
        } else { connState = 'reconnecting'; renderStatusOnly(); }
      },
    });
    countdown.start();
  }

  // ───────────── Hiển thị ─────────────

  function statusBar() {
    const txt = connState === 'ok' ? '' : (connState === 'connecting' ? 'Đang kết nối…' : 'Mất kết nối, đang nối lại…');
    return h('div', { class: 'conn' + (txt ? ' show' : ''), id: 'conn', role: 'status' }, txt);
  }
  function renderStatusOnly() {
    const el = document.getElementById('conn');
    if (!el) return;
    const txt = connState === 'ok' ? '' : (connState === 'connecting' ? 'Đang kết nối…' : 'Mất kết nối, đang nối lại…');
    el.textContent = txt; el.classList.toggle('show', !!txt);
  }

  function topBar(v) {
    const me = v && v.me;
    return h('header', { class: 'brand-bar' },
      h('span', { class: 'brand' }, 'Periodic Table Adventure'),
      me ? h('span', { class: 'me-chip' }, me.name + (me.className ? ` · ${me.className}` : '')) : null);
  }

  async function choose(key) {
    if (sending || !view || view.state !== 'open' || view.paused) return;
    if ((view.me && view.me.answered) || localChoice) return;
    localChoice = { index: view.index, key };
    sending = true; notice = '';
    render();
    try {
      await api(`/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: session.playerId, choice: key } });
    } catch (e) {
      if (!(e.data && e.data.error === 'already_answered')) { localChoice = null; notice = e.message; }
    }
    sending = false;
    render();
  }

  function renderOpen(v) {
    const chosen = (v.me && v.me.choice) || (localChoice && localChoice.index === v.index ? localChoice.key : null);
    timerText = h('span', { class: 'timer-text' });
    timerBar = h('div', { class: 'timer-fill' });
    const opts = KEYS.map((k) => h('button', {
      class: `opt opt-${k}${chosen === k ? ' chosen' : ''}`, type: 'button', disabled: !!chosen || v.paused, onclick: () => choose(k),
      'aria-pressed': chosen === k ? 'true' : 'false',
    }, h('span', { class: 'opt-key' }, k), h('span', { class: 'opt-text' }, v.options[k])));
    const status = v.paused ? 'Giáo viên đang tạm dừng…' : (chosen ? 'Đã gửi đáp án. Chờ hết giờ hoặc cả lớp trả lời xong.' : 'Chọn một đáp án.');
    const sec = h('section', { class: 'card question' },
      h('div', { class: 'q-meta' }, h('span', { class: 'q-count' }, `Câu ${v.index + 1}/${v.total}`), levelBadge(v.level), timerText),
      h('div', { class: 'timer' }, timerBar),
      h('h2', { class: 'q-text' }, v.content),
      h('div', { class: 'options' }, opts),
      h('p', { class: 'status-line' }, status),
      notice ? h('p', { class: 'error', role: 'alert' }, notice) : null);
    countdown.bind(timerText, timerBar);
    return sec;
  }

  function renderClosed(v) {
    const me = v.me;
    const ok = me.correct;
    const verdict = !me.answered ? 'Bạn chưa trả lời câu này' : (ok ? `Chính xác! +${me.gained} điểm` : 'Chưa đúng');
    return h('section', { class: 'card result ' + (!me.answered ? 'none' : ok ? 'good' : 'bad') },
      h('div', { class: 'q-meta' }, h('span', { class: 'q-count' }, `Câu ${v.index + 1}/${v.total}`), levelBadge(v.level)),
      h('h2', { class: 'verdict' }, verdict),
      h('p', { class: 'q-text small' }, v.content),
      h('div', { class: 'answer-reveal' }, h('span', { class: `opt-key k-${v.correct}` }, v.correct), h('span', null, v.options[v.correct])),
      h('p', { class: 'explain' }, v.explanation),
      h('div', { class: 'stats' },
        h('div', null, h('b', null, String(me.score)), h('span', null, 'điểm')),
        h('div', null, h('b', null, String(me.correctCount)), h('span', null, 'câu đúng')),
        h('div', null, h('b', null, `${me.rank}/${v.players}`), h('span', null, 'xếp hạng'))),
      h('p', { class: 'muted center' }, v.index + 1 < v.total ? 'Chờ giáo viên chuyển sang câu tiếp theo…' : 'Chờ giáo viên kết thúc…'));
  }

  function renderFinished(v) {
    const me = v.me;
    return h('section', { class: 'card finish' },
      h('h2', null, 'Kết thúc!'),
      h('div', { class: 'big-rank' }, h('span', null, 'Xếp hạng'), h('b', null, `${me.rank}`), h('span', null, `trên ${v.players} bạn`)),
      h('div', { class: 'stats' },
        h('div', null, h('b', null, String(me.score)), h('span', null, 'điểm')),
        h('div', null, h('b', null, String(me.correctCount)), h('span', null, 'câu đúng'))),
      h('h3', null, 'Bảng xếp hạng'),
      topList(v.top || []),
      h('p', { class: 'muted center' }, 'Cảm ơn bạn đã tham gia!'));
  }

  function topList(top) {
    return h('ol', { class: 'toplist' }, top.map((p) => h('li', null,
      h('span', { class: 'rk' }, String(p.rank)), h('span', { class: 'nm' }, p.name + (p.className ? ` (${p.className})` : '')),
      h('span', { class: 'sc' }, `${p.score} đ`))));
  }

  function renderLobby(v) {
    return h('section', { class: 'card center waiting' },
      h('div', { class: 'pulse', 'aria-hidden': 'true' }),
      h('h2', null, v.title || 'Phòng chơi'),
      h('p', null, `Mã phòng ${v.code}`),
      h('p', { class: 'big' }, 'Đã vào phòng! Chờ giáo viên bắt đầu…'),
      h('p', { class: 'muted' }, `${v.players} bạn đã tham gia · ${v.total} câu hỏi`));
  }

  function render() {
    if (!session) return;
    let body;
    if (!view) body = h('section', { class: 'card center' }, h('p', null, 'Đang vào phòng…'));
    else if (view.state === 'lobby') body = renderLobby(view);
    else if (view.state === 'open') body = renderOpen(view);
    else if (view.state === 'closed') body = renderClosed(view);
    else body = renderFinished(view);
    mount(app, topBar(view), statusBar(), body, notice && view && view.state !== 'open' ? h('p', { class: 'error center' }, notice) : null);
    renderStatusOnly();
  }

  // ───────────── Khởi động ─────────────

  const saved = code ? safeStorage.get(skey()) : null;
  if (saved && saved.playerId) { session = saved; connect(); } else renderJoin();
})();
