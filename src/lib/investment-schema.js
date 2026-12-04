'use strict';
/**
 * 投资与证券持仓表结构（幂等，随 db.ensureCoreSchema / db.init 自动建表及热恢复迁移）
 * - investment_holdings：挂在 type='investment' 投资账户下的多只基金 / 股票 / ETF / 手工标的
 * - investment_quotes：每日官方净值/收盘价与当日盈亏流水关联，UNIQUE(holding_id, quote_date) 保证幂等
 */
function ensure(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS investment_holdings (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_id       INTEGER NOT NULL,
      account_id      INTEGER NOT NULL,
      market          TEXT NOT NULL,
      code            TEXT NOT NULL,
      name            TEXT NOT NULL,
      currency        TEXT NOT NULL DEFAULT 'CNY',
      valuation_mode  TEXT NOT NULL DEFAULT 'nav',
      shares          REAL NOT NULL DEFAULT 0,
      cost_cents      INTEGER NOT NULL DEFAULT 0,
      last_price      REAL,
      last_price_date TEXT,
      last_pnl_cents  INTEGER NOT NULL DEFAULT 0,
      last_sync_at    TEXT,
      last_sync_error TEXT,
      auto_sync       INTEGER NOT NULL DEFAULT 1,
      is_archived     INTEGER NOT NULL DEFAULT 0,
      note            TEXT,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL,
      UNIQUE(ledger_id, account_id, market, code)
    );
    CREATE INDEX IF NOT EXISTS idx_inv_hold_ledger ON investment_holdings(ledger_id, is_archived);
    CREATE INDEX IF NOT EXISTS idx_inv_hold_account ON investment_holdings(ledger_id, account_id);

    CREATE TABLE IF NOT EXISTS investment_quotes (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_id       INTEGER NOT NULL,
      holding_id      INTEGER NOT NULL,
      quote_date      TEXT NOT NULL,
      price           REAL NOT NULL,
      prev_price      REAL,
      change_pct      REAL,
      shares_snapshot REAL NOT NULL DEFAULT 0,
      pnl_cents       INTEGER NOT NULL DEFAULT 0,
      transaction_id  INTEGER,
      source          TEXT NOT NULL DEFAULT 'auto',
      created_at      TEXT NOT NULL,
      UNIQUE(holding_id, quote_date)
    );
    CREATE INDEX IF NOT EXISTS idx_inv_quote_holding ON investment_quotes(holding_id, quote_date DESC);
  `);
}

module.exports = { ensure };
