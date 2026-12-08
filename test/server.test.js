'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp, http, login, sse, sleep, PASSWORD } = require('./helpers-server');
const { parseXlsx } = require('../src/xlsx');

let ctx; let base; let cookie;
before(async () => { ctx = await startApp(); base = ctx.base; cookie = await login(base); });
after(async () => { await ctx.app.close(); });

const mkRoom = async (body = {}) => (await http(base, '/api/admin/rooms', { method: 'POST', cookie, body: { gameCodes: ['G1'], perGame: 3, ...body } }));
const peek = (code) => ctx.app.manager.get(code).room;       // chỉ dùng trong kiểm thử: biết phím đáp án đúng đang hiển thị
const displayedCorrect = (code) => peek(code)._current.q.correct;

describe('tệp tĩnh và tiêu đề bảo mật', () => {
  it('trang chủ, play, host, admin, css, js đều phục vụ được; /healthz báo kho dữ liệu', async () => {
    for (const p of ['/', '/play.html', '/host.html', '/admin.html', '/play', '/css/app.css', '/js/common.js', '/favicon.svg']) {
      const r = await http(base, p);
      assert.equal(r.status, 200, p);
    }
    const h = await http(base, '/healthz');
    assert.deepEqual(h.data, { ok: true, db: 'memory' });
  });

  it('tiêu đề bảo mật có mặt: CSP không cho script nội tuyến, nosniff, chống nhúng khung', async () => {
    const r = await http(base, '/');
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.ok(!/unsafe-inline/.test(csp.match(/script-src[^;]*/)[0]));
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
  });

  it('HTML không chứa script hoặc style nội tuyến (khớp CSP)', () => {
    for (const f of ['index.html', 'play.html', 'host.html', 'admin.html']) {
      const html = fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      assert.ok(!/<script(?![^>]*\ssrc=)/i.test(html), `${f}: có script nội tuyến`);
      assert.ok(!/\son\w+\s*=/i.test(html), `${f}: có thuộc tính sự kiện nội tuyến`);
    }
  });

  it('mọi tệp JS giao diện đúng cú pháp; HTML không dùng style=\"\" (CSP chặn); JS không gán thuộc tính style bằng chuỗi', () => {
    const { execFileSync } = require('node:child_process');
    const dir = path.join(__dirname, '..', 'public');
    for (const f of fs.readdirSync(path.join(dir, 'js'))) execFileSync(process.execPath, ['--check', path.join(dir, 'js', f)]);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.html'))) assert.ok(!/\sstyle\s*=/i.test(fs.readFileSync(path.join(dir, f), 'utf8')), `${f}: có style nội tuyến`);
    for (const f of fs.readdirSync(path.join(dir, 'js'))) assert.ok(!/style:\s*`|style:\s*'|setAttribute\(\s*'style'/.test(fs.readFileSync(path.join(dir, 'js', f), 'utf8')), `${f}: gán style bằng chuỗi`);
  });

  it('không thoát được ra ngoài thư mục public/ và không đọc được tệp ẩn', async () => {
    const secret = '"name": "periodic-table-adventure"';
    for (const p of ['/../package.json', '/%2e%2e/package.json', '/js/../../package.json', '/..%2fpackage.json', '/%2e%2e%2fserver.js', '/.env', '/js/.hidden', '/%00', '/..\\package.json']) {
      const r = await fetch(base + p);
      const t = await r.text();
      assert.ok(!t.includes(secret) && !t.includes('loadConfig'), `${p} đã lộ nội dung`);
      assert.notEqual(r.status, 200, `${p} trả 200`);
    }
  });

  it('phương thức lạ và đường dẫn không có: 404/405 dạng JSON', async () => {
    assert.equal((await http(base, '/khong-co-trang')).status, 404);
    assert.equal((await http(base, '/healthz', { method: 'POST' })).status, 405);
  });
});

describe('xác thực giáo viên', () => {
  it('mọi tuyến /api/admin/* (trừ đăng nhập) đều 401 khi chưa đăng nhập', async () => {
    const gets = ['/api/admin/rooms', '/api/admin/questions', '/api/admin/backup', '/api/admin/questions/export.xlsx', '/api/admin/questions/template.xlsx', '/api/admin/rooms/123456', '/api/admin/rooms/123456/events', '/api/admin/rooms/123456/results.xlsx'];
    for (const p of gets) assert.equal((await http(base, p)).status, 401, p);
    for (const [m, p] of [['POST', '/api/admin/rooms'], ['POST', '/api/admin/questions/import'], ['POST', '/api/admin/restore'], ['DELETE', '/api/admin/questions?all=1'], ['POST', '/api/admin/rooms/123456/action'], ['DELETE', '/api/admin/rooms/123456']]) {
      assert.equal((await http(base, p, { method: m, body: {} })).status, 401, `${m} ${p}`);
    }
    assert.equal((await http(base, '/api/admin/me')).data.admin, false);
  });

  it('cookie giả, cookie hết hạn, cookie ký bằng bí mật khác đều bị từ chối', async () => {
    const exp = Date.now() + 1e6;
    for (const c of ['pta_admin=abc', `pta_admin=${exp}.deadbeef`, `pta_admin=${Date.now() - 1000}.${'0'.repeat(64)}`, 'pta_admin=']) {
      assert.equal((await http(base, '/api/admin/rooms', { cookie: c })).status, 401, c);
    }
  });

  it('đăng nhập đúng: cookie HttpOnly + SameSite=Strict; sai mật khẩu: 401', async () => {
    assert.equal((await http(base, '/api/admin/login', { method: 'POST', body: { password: 'sai' } })).status, 401);
    const r = await http(base, '/api/admin/login', { method: 'POST', body: { password: PASSWORD } });
    assert.equal(r.status, 200);
    const sc = r.headers.get('set-cookie');
    assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/); assert.match(sc, /Path=\//);
    assert.ok(!/Secure/.test(sc), 'trên http thường không đặt Secure');
    assert.equal((await http(base, '/api/admin/me', { cookie: sc.split(';')[0] })).data.admin, true);
  });

  it('yêu cầu ghi từ trang khác nguồn (Origin lạ) bị chặn 403, kể cả khi có cookie hợp lệ', async () => {
    const r = await http(base, '/api/admin/rooms', { method: 'POST', cookie, headers: { origin: 'https://trang-la.example' }, body: { gameCodes: ['G1'] } });
    assert.equal(r.status, 403);
    const ok = await http(base, '/api/admin/rooms', { method: 'POST', cookie, headers: { origin: base }, body: { gameCodes: ['G1'], perGame: 2 } });
    assert.equal(ok.status, 201);
  });

  it('khoá thử mật khẩu sau 8 lần sai (429), không ảnh hưởng thiết bị khác khi tắt tin cậy proxy', async () => {
    const t = await startApp();
    try {
      let last;
      for (let i = 0; i < 9; i++) last = await http(t.base, '/api/admin/login', { method: 'POST', body: { password: 'sai-' + i } });
      assert.equal(last.status, 429);
      const good = await http(t.base, '/api/admin/login', { method: 'POST', body: { password: PASSWORD } });
      assert.equal(good.status, 429, 'đã bị khoá thì mật khẩu đúng cũng phải chờ');
    } finally { await t.app.close(); }
  });

  it('thân yêu cầu quá lớn bị từ chối 413', async () => {
    const r = await http(base, '/api/admin/login', { method: 'POST', raw: JSON.stringify({ password: 'x'.repeat(10000) }), headers: { 'content-type': 'application/json' } });
    assert.equal(r.status, 413);
  });
});

describe('tạo phòng', () => {
  it('kiểm tra tham số: trò chơi sai, số câu sai, thời gian sai, không có câu hỏi', async () => {
    assert.equal((await mkRoom({ gameCodes: [] })).status, 400);
    assert.equal((await mkRoom({ gameCodes: ['X1'] })).status, 400);
    assert.equal((await mkRoom({ perGame: 0.5 })).status, 400);
    assert.equal((await mkRoom({ perGame: 500 })).status, 400);
    assert.equal((await mkRoom({ seconds: { nb: 1 } })).status, 400);
    assert.equal((await mkRoom({ gameCodes: ['G9'] })).status, 409);
  });

  it('perGame giữ tỉ lệ ba mức độ; tất cả = 24 câu theo thứ tự Nhận biết → Thông hiểu → Vận dụng', async () => {
    const r = await mkRoom({ perGame: 6 });
    const room = peek(r.data.code);
    assert.equal(room.total, 6);
    const all = (await mkRoom({ perGame: '' }));
    assert.equal(peek(all.data.code).total, 24);
    const levels = peek(all.data.code)._questions.map((q) => q.level);
    assert.deepEqual(levels, [...levels].sort((a, b) => ['Nhận biết', 'Thông hiểu', 'Vận dụng'].indexOf(a) - ['Nhận biết', 'Thông hiểu', 'Vận dụng'].indexOf(b)));
  });

  it('chơi liên hoàn nhiều trò: câu của G1 rồi G2', async () => {
    const r = await mkRoom({ gameCodes: ['G1', 'G2'], perGame: 2 });
    assert.deepEqual(peek(r.data.code)._questions.map((q) => q.game_code), ['G1', 'G1', 'G2', 'G2']);
    assert.match(r.data.joinUrl, /\/play\.html\?code=\d{6}$/);
  });

  it('mã QR trả về SVG hợp lệ; nội dung lạ bị từ chối', async () => {
    const r = await http(base, '/api/qr.svg?text=' + encodeURIComponent('https://example.com/play.html?code=123456'));
    assert.equal(r.status, 200); assert.match(r.data, /^<svg /);
    assert.equal((await http(base, '/api/qr.svg?text=javascript:alert(1)')).status, 400);
    assert.equal((await http(base, '/api/qr.svg?text=' + 'h'.repeat(300))).status, 400);
  });
});

describe('một ván đầy đủ: giáo viên + 5 học sinh qua HTTP và SSE', () => {
  it('không lộ đáp án khi câu mở; chặn gửi hai lần; điểm 10/20/30; xếp hạng; xuất Excel', async () => {
    const created = await mkRoom({ gameCodes: ['G1'], perGame: 3, seconds: { nb: 30, th: 30, vd: 30 } });
    assert.equal(created.status, 201);
    const code = created.data.code;

    // 5 học sinh vào phòng
    const names = ['An', 'Bình', 'Chi', 'Dũng', 'Em'];
    const students = [];
    for (const n of names) {
      const j = await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: n, className: '10A1' } });
      assert.equal(j.status, 200);
      const stream = await sse(`${base}/api/rooms/${code}/events?player=${j.data.playerId}`);
      assert.equal(stream.status, 200);
      students.push({ n, id: j.data.playerId, stream });
    }
    const host = await sse(`${base}/api/admin/rooms/${code}/events`, { cookie });
    await host.waitFor((e) => e.event === 'state' && e.data.state === 'lobby' && e.data.players === 5 && e.data.playerList);
    assert.equal((await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'An', className: '10A1' } })).data.error, 'name_taken', 'đang kết nối thì không chiếm được tên');
    assert.equal(host.events.filter((e) => e.data.playerList).at(-1).data.playerList.length, 5);

    // Bắt đầu
    assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'start' } })).status, 200);
    const expectedPoints = ['Nhận biết', 'Thông hiểu', 'Vận dụng'].map((l) => ({ 'Nhận biết': 10, 'Thông hiểu': 20, 'Vận dụng': 30 }[l]));
    const levelsSeen = [];
    const score = Object.fromEntries(names.map((n) => [n, 0]));

    for (let qi = 0; qi < 3; qi++) {
      for (const s of students) await s.stream.waitFor((e) => e.data.state === 'open' && e.data.index === qi);
      const correct = displayedCorrect(code);
      const wrong = ['A', 'B', 'C', 'D'].find((k) => k !== correct);
      const level = peek(code)._current.q.level; levelsSeen.push(level);

      // Khi câu đang mở: KHÔNG có đáp án, lời giải, thống kê trong bất kỳ gói nào gửi cho học sinh hoặc màn hình trình chiếu
      const explanation = peek(code)._current.q.explanation;
      for (const src of [...students.map((s) => s.stream), host]) {
        const open = src.events.filter((e) => e.data.state === 'open' && e.data.index === qi);
        assert.ok(open.length >= 1);
        for (const e of open) {
          assert.equal(e.data.correct, undefined); assert.equal(e.data.explanation, undefined); assert.equal(e.data.distribution, undefined);
          const txt = JSON.stringify(e);
          assert.ok(!txt.includes(explanation), 'lộ lời giải khi câu đang mở');
          assert.ok(!txt.includes('"correct"') && !txt.includes('"explanation"'));
        }
      }

      // An, Bình, Chi đúng; Dũng sai; Em bỏ trống
      for (const [i, s] of students.slice(0, 4).entries()) {
        const r = await http(base, `/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: s.id, choice: i < 3 ? correct : wrong } });
        assert.equal(r.status, 200);
        assert.deepEqual(r.data, { ok: true }, 'phản hồi không được cho biết đúng/sai');
        if (i < 3) score[s.n] += expectedPoints[qi];
      }
      // Gửi lại: bị chặn
      const again = await http(base, `/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: students[3].id, choice: correct } });
      assert.equal(again.status, 409); assert.equal(again.data.error, 'already_answered');
      // Người lạ / lựa chọn sai
      assert.equal((await http(base, `/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: 'khong-co', choice: 'A' } })).status, 403);
      assert.equal((await http(base, `/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: students[4].id, choice: 'Z' } })).status, 400);

      // Em chưa trả lời nên chưa tự đóng; giáo viên đóng câu
      assert.equal(peek(code).state, 'open');
      assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'close' } })).status, 200);
      for (const s of students) await s.stream.waitFor((e) => e.data.state === 'closed' && e.data.index === qi);

      const closedHost = host.events.findLast((e) => e.data.state === 'closed').data;
      assert.equal(closedHost.correct, correct);
      assert.deepEqual(closedHost.distribution, { A: 0, B: 0, C: 0, D: 0, [correct]: 3, [wrong]: 1 });
      const mine = students[0].stream.events.findLast((e) => e.data.state === 'closed').data.me;
      assert.equal(mine.correct, true); assert.equal(mine.gained, expectedPoints[qi]);
      assert.equal(students[3].stream.events.findLast((e) => e.data.state === 'closed').data.me.correct, false);
      const silent = students[4].stream.events.findLast((e) => e.data.state === 'closed').data.me;
      assert.equal(silent.answered, false); assert.equal(silent.gained, 0);

      // Hết giờ/đã đóng thì không gửi được nữa
      assert.equal((await http(base, `/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: students[4].id, choice: correct } })).data.error, 'not_open');

      if (qi < 2) assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'next' } })).status, 200);
    }
    assert.deepEqual(levelsSeen, ['Nhận biết', 'Thông hiểu', 'Vận dụng']);

    assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'next' } })).status, 200);
    for (const s of students) await s.stream.waitFor((e) => e.data.state === 'finished');

    // Xếp hạng: An = Bình = Chi (60 điểm, 3 câu; phân hạng theo thời gian), Dũng 0, Em 0 → Dũng và Em đồng hạng 4
    const fin = host.events.findLast((e) => e.data.state === 'finished').data;
    assert.equal(fin.top.length, 5);
    assert.deepEqual(fin.top.slice(0, 3).map((p) => p.score), [60, 60, 60]);
    const tail = fin.top.slice(3);
    assert.deepEqual(tail.map((p) => [p.rank, p.score, p.correctCount]), [[4, 0, 0], [4, 0, 0]]);
    for (const s of students) {
      const me = s.stream.events.findLast((e) => e.data.state === 'finished').data.me;
      assert.equal(me.score, score[s.n]);
    }
    assert.equal((await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Muộn', className: '' } })).data.error, 'room_finished');

    // Xuất kết quả Excel
    const x = await http(base, `/api/admin/rooms/${code}/results.xlsx`, { cookie });
    assert.equal(x.status, 200);
    const sheet = parseXlsx(x.data);
    assert.equal(sheet.rows.length, 6);
    assert.deepEqual(sheet.rows[0].cells, ['Hạng', 'Họ và tên', 'Lớp', 'Điểm', 'Số câu đúng', 'Tổng thời gian trả lời đúng (giây)']);

    for (const s of students) s.stream.close();
    host.close();
  });

  it('cả lớp trả lời xong thì máy chủ tự đóng câu (autoClose); tắt autoClose thì không', async () => {
    for (const auto of [true, false]) {
      const code = (await mkRoom({ perGame: 1, autoClose: auto })).data.code;
      const ids = [];
      for (const n of ['P1', 'P2', 'P3']) ids.push((await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: n } })).data.playerId);
      await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'start' } });
      for (const id of ids) await http(base, `/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: id, choice: 'A' } });
      await sleep(80);
      assert.equal(peek(code).state, auto ? 'closed' : 'open');
    }
  });

  it('tạm dừng chặn gửi đáp án; tiếp tục thì gửi được', async () => {
    const code = (await mkRoom({ perGame: 1 })).data.code;
    const id = (await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Solo' } })).data.playerId;
    await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Hai' } });
    await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'start' } });
    assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'pause' } })).status, 200);
    assert.equal((await http(base, `/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: id, choice: 'A' } })).data.error, 'paused');
    await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'resume' } });
    assert.equal((await http(base, `/api/rooms/${code}/answer`, { method: 'POST', body: { playerId: id, choice: 'A' } })).status, 200);
  });

  it('thao tác sai trạng thái bị từ chối: bắt đầu khi chưa có học sinh, câu tiếp khi đang mở', async () => {
    const code = (await mkRoom({ perGame: 1 })).data.code;
    assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'start' } })).data.error, 'no_players');
    await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'X' } });
    await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'start' } });
    assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'next' } })).data.error, 'bad_state');
    assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'bay-ba' } })).data.error, 'bad_action');
  });

  it('xoá học sinh khỏi sảnh chờ; thiết bị của em đó nhận me = null', async () => {
    const code = (await mkRoom({ perGame: 1 })).data.code;
    const a = (await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Ở lại' } })).data.playerId;
    const b = (await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Bị xoá' } })).data.playerId;
    const sb = await sse(`${base}/api/rooms/${code}/events?player=${b}`);
    await sb.waitFor((e) => e.data.me);
    assert.equal((await http(base, `/api/admin/rooms/${code}/action`, { method: 'POST', cookie, body: { action: 'kick', playerId: b } })).status, 200);
    await sb.waitFor((e) => e.data.me === null);
    assert.equal(peek(code).playerCount, 1);
    assert.ok(peek(code).hasPlayer(a));
    sb.close();
  });

  it('SSE: người lạ không mở được luồng; mã phòng sai 404; có giới hạn dò mã', async () => {
    const code = (await mkRoom({ perGame: 1 })).data.code;
    assert.equal((await sse(`${base}/api/rooms/${code}/events?player=khong-co`)).status, 403);
    assert.equal((await sse(`${base}/api/rooms/999999/events?player=x`)).status, 404);
    const t = await startApp();
    try {
      let last;
      for (let i = 0; i < 62; i++) last = await http(t.base, `/api/rooms/${String(100000 + i)}/info`);
      assert.equal(last.status, 429);
    } finally { await t.app.close(); }
  });

  it('tên và lớp được chuẩn hoá: khoảng trắng thừa, kí tự điều khiển, đảo chiều chữ bị loại', async () => {
    const code = (await mkRoom({ perGame: 1 })).data.code;
    const r = await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: '  Nguyễn‮  Văn\u0000   An ', className: ' 10A3 ' } });
    assert.equal(r.status, 200);
    const p = [...peek(code)._players.values()][0];
    assert.equal(p.name, 'Nguyễn Văn An'); assert.equal(p.className, '10A3');
    assert.equal((await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'x'.repeat(31) } })).data.error, 'name_too_long');
    assert.equal((await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: '‮\u0000 ' } })).data.error, 'empty_name');
  });

  it('thiết bị mất kết nối có thể vào lại bằng đúng họ tên + lớp và giữ nguyên điểm', async () => {
    const code = (await mkRoom({ perGame: 2 })).data.code;
    const j = await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Quay lại', className: '10B' } });
    await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Bạn', className: '10B' } });
    const s = await sse(`${base}/api/rooms/${code}/events?player=${j.data.playerId}`);
    await s.waitFor((e) => e.data.me);
    assert.equal((await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Quay lại', className: '10B' } })).data.error, 'name_taken');
    s.close();
    await sleep(100);
    const again = await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'quay lại', className: '10b' } });
    assert.equal(again.status, 200); assert.equal(again.data.playerId, j.data.playerId); assert.equal(again.data.rejoined, true);
  });

  it('phòng đầy: không nhận thêm học sinh', async () => {
    const t = await startApp({ env: { MAX_PLAYERS: '3' } });
    try {
      const c = await login(t.base);
      const code = (await http(t.base, '/api/admin/rooms', { method: 'POST', cookie: c, body: { gameCodes: ['G1'], perGame: 1 } })).data.code;
      for (const n of ['a', 'b', 'c']) assert.equal((await http(t.base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: n } })).status, 200);
      assert.equal((await http(t.base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'd' } })).data.error, 'room_full');
    } finally { await t.app.close(); }
  });

  it('xoá phòng ngắt luồng SSE và bỏ phòng khỏi danh sách', async () => {
    const code = (await mkRoom({ perGame: 1 })).data.code;
    const id = (await http(base, `/api/rooms/${code}/join`, { method: 'POST', body: { name: 'Sắp mất phòng' } })).data.playerId;
    const s = await sse(`${base}/api/rooms/${code}/events?player=${id}`);
    await s.waitFor((e) => e.data.me);
    assert.equal((await http(base, `/api/admin/rooms/${code}`, { method: 'DELETE', cookie })).status, 200);
    await s.waitFor((e) => e.event === 'end' && e.data.reason === 'deleted');
    assert.equal((await http(base, `/api/rooms/${code}/info`)).status, 404);
    s.close();
  });
});
