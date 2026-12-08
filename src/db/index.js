'use strict';
const { MemoryStore } = require('./store-memory');

/** Có DATABASE_URL thì dùng PostgreSQL; không có thì dùng kho bộ nhớ (chỉ để chạy thử). */
function createStore(config) {
  if (config.databaseUrl) {
    const { PgStore } = require('./store-pg');
    return new PgStore({ databaseUrl: config.databaseUrl, ssl: config.databaseSsl });
  }
  return new MemoryStore();
}

module.exports = { createStore, MemoryStore };
