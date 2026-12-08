'use strict';
/**
 * Điểm vào của ứng dụng:  npm start
 * Cấu hình qua biến môi trường (xem .env.example và docs/01-chay-thu-tren-may.md).
 */
const { loadConfig } = require('./src/config');
const { start } = require('./src/server');

const { cfg, errors, warnings } = loadConfig();

if (errors.length) {
  console.error('\nKhông khởi động được vì cấu hình chưa đúng:');
  for (const e of errors) console.error('  - ' + e);
  console.error('\nXem .env.example và docs/01-chay-thu-tren-may.md.\n');
  process.exit(1);
}
for (const w of warnings) console.warn('Cảnh báo: ' + w);

start(cfg)
  .then((app) => {
    console.log(`\nPeriodic Table Adventure đang chạy tại http://localhost:${app.port}  (kho dữ liệu: ${app.store.kind})`);
    console.log(`  Học sinh vào:  http://localhost:${app.port}/`);
    console.log(`  Giáo viên vào: http://localhost:${app.port}/admin.html`);
    if (cfg.adminPasswordGenerated) {
      console.log(`  Mật khẩu giáo viên (tự sinh cho lần chạy thử này): ${cfg.adminPassword}`);
      console.log('  Đặt ADMIN_PASSWORD trong .env để dùng mật khẩu cố định.');
    }
    console.log('');

    let stopping = false;
    const stop = (sig) => {
      if (stopping) return;
      stopping = true;
      console.log(`Nhận ${sig}, đang lưu dữ liệu và tắt máy chủ...`);
      const t = setTimeout(() => process.exit(1), 8000);
      t.unref();
      app.close().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
    };
    process.on('SIGTERM', () => stop('SIGTERM'));
    process.on('SIGINT', () => stop('SIGINT'));
  })
  .catch((e) => {
    console.error('Không khởi động được máy chủ:', e && e.message ? e.message : e);
    process.exit(1);
  });

process.on('unhandledRejection', (e) => console.error('Lời hứa bị từ chối chưa xử lý:', e));
