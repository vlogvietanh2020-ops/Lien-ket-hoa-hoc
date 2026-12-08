'use strict';
/** Tạo lại các tệp Excel mẫu trong samples/.  Dùng:  npm run make:samples */
const fs = require('node:fs');
const path = require('node:path');
const { createTemplate, writeQuestions, buildXlsx, COLUMNS } = require('../src/xlsx');

const root = path.join(__dirname, '..');
const out = path.join(root, 'samples');
fs.mkdirSync(out, { recursive: true });
const bank = JSON.parse(fs.readFileSync(path.join(root, 'data', 'questions.json'), 'utf8'));

fs.writeFileSync(path.join(out, 'mau-nhap-cau-hoi.xlsx'), createTemplate());
fs.writeFileSync(path.join(out, 'ngan-hang-120-cau-chuong-3.xlsx'), writeQuestions(bank));

// Tệp cố ý có lỗi để thử: hàng 3 sai đáp án, hàng 4 thiếu phương án B, hàng 5 sai mức độ.
const bad = bank.slice(0, 4).map((q) => ({ ...q }));
bad[1].correct = 'E';
bad[2].option_b = '';
bad[3].level = 'Khó';
const rows = [COLUMNS.slice(), ...bad.map((q) => COLUMNS.map((c) => q[c]))];
fs.writeFileSync(path.join(out, 'mau-co-loi-de-thu-bao-loi.xlsx'), buildXlsx(rows, {}));
console.log('Đã tạo 3 tệp trong samples/');
