/* Trang giáo viên: đăng nhập, tạo phòng, quản lý ngân hàng câu hỏi (nhập/xuất Excel), sao lưu – khôi phục. */
(function () {
  'use strict';
  const { h, mount, api } = window.PTA;
  const app = document.getElementById('app');
  const params = new URLSearchParams(location.search);

  let tab = 'rooms';
  let games = [];
  let rooms = [];
  let storeKind = '';
  let flash = null;            // { type: 'ok'|'err', text, list? }

  const setFlash = (type, text, list) => { flash = { type, text, list }; };
  const flashEl = () => (flash ? h('div', { class: `flash ${flash.type}`, role: 'status' },
    h('p', null, flash.text),
    flash.list && flash.list.length ? h('ul', { class: 'errlist' }, flash.list.slice(0, 100).map((m) => h('li', null, m))) : null,
    flash.list && flash.list.length > 100 ? h('p', { class: 'muted' }, `… và ${flash.list.length - 100} lỗi nữa.`) : null) : null);

  // ───────────── Đăng nhập ─────────────

  function renderLogin(error) {
    const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', placeholder: 'Mật khẩu giáo viên', 'aria-label': 'Mật khẩu giáo viên' });
    const err = h('p', { class: 'error', role: 'alert' }, error || '');
    const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Đăng nhập');
    mount(app,
      h('header', { class: 'brand-bar' }, h('span', { class: 'brand' }, 'Periodic Table Adventure'), h('span', { class: 'me-chip' }, 'Giáo viên')),
      h('form', { class: 'card form narrow', onsubmit: async (ev) => {
        ev.preventDefault(); btn.disabled = true; err.textContent = '';
        try {
          await api('/api/admin/login', { method: 'POST', body: { password: pw.value } });
          if (params.get('next') === 'host' && /^\d{6}$/.test(params.get('code') || '')) { location.replace(`/host.html?code=${params.get('code')}`); return; }
          await load(); render();
        } catch (e) { err.textContent = e.message; btn.disabled = false; pw.select(); }
      } }, h('h1', null, 'Đăng nhập giáo viên'), h('label', { for: 'pw' }, 'Mật khẩu'), pw, err, btn));
    pw.focus();
  }

  async function load() {
    const [g, r, me] = await Promise.all([api('/api/games'), api('/api/admin/rooms'), api('/api/admin/me')]);
    games = g.games; rooms = r.rooms; storeKind = me.store;
  }

  // ───────────── Khung chính ─────────────

  function shell(content) {
    const tabs = [['rooms', 'Phòng chơi'], ['bank', 'Ngân hàng câu hỏi'], ['backup', 'Sao lưu – khôi phục']];
    return [
      h('header', { class: 'brand-bar' }, h('span', { class: 'brand' }, 'Periodic Table Adventure'),
        h('button', { class: 'btn small', type: 'button', onclick: async () => { await api('/api/admin/logout', { method: 'POST' }); renderLogin(); } }, 'Đăng xuất')),
      storeKind === 'memory' ? h('div', { class: 'flash err' }, 'Đang dùng kho dữ liệu TẠM trong bộ nhớ (chưa có DATABASE_URL): mọi dữ liệu sẽ mất khi tắt máy chủ.') : null,
      h('nav', { class: 'tabs', role: 'tablist' }, tabs.map(([k, label]) => h('button', {
        class: 'tab' + (tab === k ? ' active' : ''), type: 'button', role: 'tab', 'aria-selected': tab === k ? 'true' : 'false',
        onclick: () => { tab = k; flash = null; render(); },
      }, label))),
      h('main', { class: 'admin-main' }, flashEl(), content),
    ];
  }

  function render() { mount(app, shell(tab === 'rooms' ? roomsTab() : tab === 'bank' ? bankTab() : backupTab())); }

  async function refresh(msg) {
    try { await load(); } catch (e) { if (e.status === 401) { renderLogin('Phiên đăng nhập đã hết hạn.'); return; } setFlash('err', e.message); }
    if (msg) setFlash(msg.type, msg.text, msg.list);
    render();
  }

  async function guarded(fn) {
    try { await fn(); } catch (e) {
      if (e.status === 401) { renderLogin('Phiên đăng nhập đã hết hạn.'); return; }
      setFlash('err', e.message, e.data && e.data.messages); render();
    }
  }

  // ───────────── Tab: phòng chơi ─────────────

  const STATE_LABEL = { lobby: 'Chờ học sinh', open: 'Đang chơi', closed: 'Đã đóng câu', finished: 'Đã kết thúc' };

  function roomsTab() {
    const title = h('input', { id: 'title', maxlength: '60', placeholder: 'Ví dụ: Hóa 10A3 – Ôn Chương 3' });
    const per = h('input', { id: 'per', type: 'number', min: '1', max: '200', placeholder: 'Tất cả' });
    const nb = h('input', { type: 'number', min: '5', max: '300', value: '20', id: 'snb' });
    const th = h('input', { type: 'number', min: '5', max: '300', value: '30', id: 'sth' });
    const vd = h('input', { type: 'number', min: '5', max: '300', value: '45', id: 'svd' });
    const auto = h('input', { type: 'checkbox', id: 'auto', checked: true });
    const checks = games.map((g) => h('label', { class: 'check game' + (g.questionCount ? '' : ' off') },
      h('input', { type: 'checkbox', name: 'game', value: g.code, disabled: !g.questionCount }),
      h('span', null, h('b', null, `${g.code} · ${g.name}`), h('small', null, `${g.lesson ? `Bài ${g.lesson} · ` : ''}${g.questionCount} câu`))));
    const form = h('form', { class: 'card form', onsubmit: (ev) => {
      ev.preventDefault();
      guarded(async () => {
        const codes = [...form.querySelectorAll('input[name=game]:checked')].map((i) => i.value);
        const r = await api('/api/admin/rooms', { method: 'POST', body: {
          title: title.value, gameCodes: codes, perGame: per.value, autoClose: auto.checked,
          seconds: { nb: nb.value, th: th.value, vd: vd.value },
        } });
        await load();
        setFlash('ok', `Đã tạo phòng ${r.code}. Bấm "Mở trình chiếu" để chiếu mã QR cho học sinh.`);
        render();
      });
    } },
    h('h2', null, 'Tạo phòng mới'),
    h('label', { for: 'title' }, 'Tên phòng (không bắt buộc)'), title,
    h('p', { class: 'label' }, 'Chọn trò chơi (chơi một trò hoặc nối nhiều trò liên tiếp):'),
    h('div', { class: 'games' }, checks),
    h('div', { class: 'grid3' },
      h('div', null, h('label', { for: 'per' }, 'Số câu mỗi trò'), per, h('small', { class: 'muted' }, 'Để trống = lấy tất cả; giữ tỉ lệ ba mức độ')),
      h('div', null, h('label', null, 'Thời gian mỗi câu (giây)'),
        h('div', { class: 'secs' }, h('label', { for: 'snb' }, 'NB'), nb, h('label', { for: 'sth' }, 'TH'), th, h('label', { for: 'svd' }, 'VD'), vd)),
      h('div', null, h('label', { class: 'check' }, auto, h('span', null, 'Tự đóng câu khi cả lớp đã trả lời')))),
    h('button', { class: 'btn primary', type: 'submit' }, 'Tạo phòng'));

    const rows = rooms.map((r) => h('tr', null,
      h('td', { class: 'mono' }, r.code),
      h('td', null, r.title || '—'),
      h('td', null, STATE_LABEL[r.state] || r.state),
      h('td', null, String(r.players)),
      h('td', null, r.state === 'lobby' ? '—' : `${Math.min(r.index + 1, r.total)}/${r.total}`),
      h('td', { class: 'actions' },
        h('a', { class: 'btn small primary', href: `/host.html?code=${r.code}` }, 'Mở trình chiếu'),
        r.players ? h('a', { class: 'btn small', href: `/api/admin/rooms/${r.code}/results.xlsx` }, 'Kết quả Excel') : null,
        h('button', { class: 'btn small danger', type: 'button', onclick: () => {
          if (!confirm(`Xoá phòng ${r.code}? Kết quả của phòng sẽ mất.`)) return;
          guarded(async () => { await api(`/api/admin/rooms/${r.code}`, { method: 'DELETE' }); await refresh({ type: 'ok', text: `Đã xoá phòng ${r.code}.` }); });
        } }, 'Xoá'))));
    const table = rooms.length
      ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, ['Mã', 'Tên phòng', 'Trạng thái', 'Học sinh', 'Câu', ''].map((x) => h('th', null, x)))), h('tbody', null, rows)))
      : h('p', { class: 'muted' }, 'Chưa có phòng nào.');
    return [form, h('section', { class: 'card' }, h('h2', null, 'Các phòng'), h('button', { class: 'btn small', type: 'button', onclick: () => refresh() }, 'Làm mới'), table)];
  }

  // ───────────── Tab: ngân hàng câu hỏi ─────────────

  let viewGame = '';
  let viewList = null;

  function bankTab() {
    const file = h('input', { type: 'file', accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', id: 'xfile' });
    const mode = h('select', { id: 'mode', 'aria-label': 'Chế độ nhập' },
      h('option', { value: 'append' }, 'Thêm vào ngân hàng hiện có'), h('option', { value: 'replace' }, 'Thay thế toàn bộ ngân hàng'));
    const counts = h('div', { class: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, ['Trò chơi', 'Bài', 'Số câu', ''].map((x) => h('th', null, x)))),
      h('tbody', null, games.map((g) => h('tr', null,
        h('td', null, `${g.code} · ${g.name}`), h('td', null, g.lesson ? String(g.lesson) : '—'), h('td', null, String(g.questionCount)),
        h('td', { class: 'actions' },
          h('button', { class: 'btn small', type: 'button', disabled: !g.questionCount, onclick: () => guarded(async () => { viewGame = g.code; viewList = (await api(`/api/admin/questions?game=${g.code}`)).questions; render(); }) }, 'Xem'),
          h('button', { class: 'btn small danger', type: 'button', disabled: !g.questionCount, onclick: () => {
            if (!confirm(`Xoá toàn bộ ${g.questionCount} câu của ${g.code}?`)) return;
            guarded(async () => { await api(`/api/admin/questions?game=${g.code}`, { method: 'DELETE', headers: { 'X-Confirm': 'delete' } }); viewList = null; await refresh({ type: 'ok', text: `Đã xoá câu hỏi của ${g.code}.` }); });
          } }, 'Xoá')))))));
    const upload = h('section', { class: 'card' },
      h('h2', null, 'Nhập từ Excel'),
      h('p', { class: 'muted' }, 'Tệp được kiểm tra toàn bộ trước khi ghi. Chỉ cần một dòng lỗi thì KHÔNG nhập câu nào và báo rõ dòng, cột lỗi.'),
      h('div', { class: 'row' }, file, mode),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          if (!file.files[0]) { setFlash('err', 'Hãy chọn tệp .xlsx.'); render(); return; }
          const replace = mode.value === 'replace';
          if (replace && !confirm('THAY THẾ toàn bộ ngân hàng câu hỏi hiện có bằng nội dung tệp này?')) return;
          guarded(async () => {
            const buf = await file.files[0].arrayBuffer();
            try {
              const r = await api(`/api/admin/questions/import?mode=${mode.value}`, { method: 'POST', body: buf, headers: replace ? { 'X-Confirm': 'replace' } : {} });
              await refresh({ type: 'ok', text: `Đã nhập ${r.inserted} câu (${Object.entries(r.summary.byGame).map(([k, v]) => `${k}: ${v}`).join(', ')}).` });
            } catch (e) {
              if (e.data && e.data.messages) { setFlash('err', `Không nhập câu nào: tệp có ${e.data.messages.length}${e.data.truncated ? '+' : ''} lỗi.`, e.data.messages); render(); } else throw e;
            }
          });
        } }, 'Nhập tệp'),
        h('a', { class: 'btn', href: '/api/admin/questions/template.xlsx' }, 'Tải tệp mẫu'),
        h('a', { class: 'btn', href: '/api/admin/questions/export.xlsx' }, 'Xuất ngân hàng hiện có')));
    const viewer = viewList ? h('section', { class: 'card' },
      h('h2', null, `Câu hỏi của ${viewGame}`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'qtable' },
        h('thead', null, h('tr', null, ['#', 'Mức độ', 'Nội dung', 'Đáp án'].map((x) => h('th', null, x)))),
        h('tbody', null, viewList.map((q, i) => h('tr', null, h('td', null, String(i + 1)), h('td', null, q.level), h('td', null, q.content), h('td', null, q.correct))))))) : null;
    return [h('section', { class: 'card' }, h('h2', null, 'Ngân hàng hiện có'), counts), upload, viewer];
  }

  // ───────────── Tab: sao lưu – khôi phục ─────────────

  function backupTab() {
    const file = h('input', { type: 'file', accept: '.json,application/json', id: 'bfile' });
    const sure = h('input', { type: 'checkbox', id: 'sure' });
    return [
      h('section', { class: 'card' },
        h('h2', null, 'Sao lưu'),
        h('p', { class: 'muted' }, 'Tệp .json chứa toàn bộ ngân hàng câu hỏi và các phòng chơi (kể cả kết quả học sinh). Hãy cất ở nơi an toàn: tệp có họ tên và lớp của học sinh.'),
        h('a', { class: 'btn primary', href: '/api/admin/backup' }, 'Tải bản sao lưu')),
      h('section', { class: 'card' },
        h('h2', null, 'Khôi phục'),
        h('p', { class: 'muted' }, 'Dữ liệu hiện tại sẽ bị THAY THẾ hoàn toàn. Tệp được kiểm tra toàn bộ (định dạng, mã kiểm tra, từng câu hỏi, từng phòng) trước khi ghi; lỗi thì dữ liệu hiện tại được giữ nguyên.'),
        h('div', { class: 'row' }, file),
        h('label', { class: 'check' }, sure, h('span', null, 'Tôi đã tải bản sao lưu hiện tại và hiểu dữ liệu hiện có sẽ bị thay thế.')),
        h('div', { class: 'row' }, h('button', { class: 'btn danger', type: 'button', onclick: () => {
          if (!file.files[0]) { setFlash('err', 'Hãy chọn tệp sao lưu .json.'); render(); return; }
          if (!sure.checked) { setFlash('err', 'Hãy đánh dấu ô xác nhận trước khi khôi phục.'); render(); return; }
          guarded(async () => {
            const buf = await file.files[0].arrayBuffer();
            try {
              const r = await api('/api/admin/restore', { method: 'POST', body: buf, headers: { 'X-Confirm': 'restore' } });
              await refresh({ type: 'ok', text: `Đã khôi phục ${r.counts.questions} câu hỏi và ${r.counts.rooms} phòng.` });
            } catch (e) {
              if (e.data && e.data.errors) { setFlash('err', 'Không khôi phục: tệp sao lưu không hợp lệ. Dữ liệu hiện tại được giữ nguyên.', e.data.errors); render(); } else throw e;
            }
          });
        } }, 'Khôi phục'))),
    ];
  }

  // ───────────── Khởi động ─────────────

  (async () => {
    try {
      const me = await api('/api/admin/me');
      if (!me.admin) { renderLogin(); return; }
      await load(); render();
    } catch (e) { renderLogin(e.status === 401 ? '' : e.message); }
  })();
})();
