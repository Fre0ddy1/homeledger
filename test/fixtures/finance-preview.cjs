'use strict';
if(!process.env.DATA_DIR||!/data-ui-(preview|browser)/.test(process.env.DATA_DIR))throw Error('金融演示只允许隔离UI目录');
const db=require('../../src/db'),txn=require('../../src/lib/txn'),loans=require('../../src/lib/finance/loans'),cards=require('../../src/lib/finance/cards'),payments=require('../../src/lib/finance/payments'),borrow=require('../../src/lib/borrowing');
const uid=db.get("SELECT id FROM users WHERE username='admin'").id,lid=db.get('SELECT ledger_id FROM ledger_members WHERE user_id=? ORDER BY ledger_id',uid).ledger_id,cash=db.get("SELECT id FROM accounts WHERE ledger_id=? AND type='cash'",lid).id,card=db.get("SELECT id FROM accounts WHERE ledger_id=? AND type='credit'",lid).id;
if(!db.get("SELECT id FROM finance_contracts WHERE ledger_id=? AND name='家用车贷'",lid)){
 const loan=loans.create(lid,uid,{name:'家用车贷',kind:'car',institution:'示例银行',remaining_principal_cents:12000000,term_n:36,annual_rate:3.6,method:'equal_principal',start_date:'2026-09-01',due_day:20});payments.payLoan(lid,uid,loan.id,{account_id:cash,principal_cents:100000,interest_cents:36000,operation_key:'demo-loan-paid',date:'2026-10-20'});
 cards.configure(lid,card,{bill_day:20,due_day:10,due_month_offset:1});txn.createTransaction(lid,uid,{type:'expense',amount_cents:360000,account_id:card,txn_date:'2026-10-15',note:'家电消费 · 账单示例'});cards.refresh(lid,card);const bill=cards.statements(lid,card).find(s=>s.closing_date==='2026-10-20');if(bill)cards.confirmStatement(lid,bill.id,{confirm:true,note:'示例银行账单'});payments.payCard(lid,uid,card,{account_id:cash,amount_cents:100000,operation_key:'demo-card-paid',date:'2026-11-05'});
 borrow.create(lid,uid,{counterparty:'亲友周转示例',direction:'receivable',amount_cents:500000,account_id:cash,create_txn:true,operation_key:'demo-borrowing'});
}
if(!db.get("SELECT id FROM accounts WHERE ledger_id=? AND type='credit_line'",lid)){
 const hb=Number(db.run("INSERT INTO accounts(ledger_id,name,type,icon,currency,initial_cents,balance_cents,credit_limit,bill_day,due_day,billing_mode,due_month_offset,institution,include_in_net,sort_order,created_at)VALUES(?,?,'credit_line','⚡','CNY',0,0,3000000,1,9,'statement',0,'蚂蚁消费金融',1,20,?)",lid,'支付宝花呗',db.nowStr()).lastInsertRowid);
 const bt=Number(db.run("INSERT INTO accounts(ledger_id,name,type,icon,currency,initial_cents,balance_cents,credit_limit,bill_day,due_day,billing_mode,due_month_offset,institution,include_in_net,sort_order,created_at)VALUES(?,?,'credit_line','⚡','CNY',0,0,1500000,15,10,'statement',1,'京东金融',1,21,?)",lid,'京东白条',db.nowStr()).lastInsertRowid);
 const ff=Number(db.run("INSERT INTO accounts(ledger_id,name,type,icon,currency,initial_cents,balance_cents,credit_limit,billing_mode,due_month_offset,institution,include_in_net,sort_order,created_at)VALUES(?,?,'credit_line','⚡','CNY',0,0,1000000,'revolving',0,'财付通',1,22,?)",lid,'微信分付',db.nowStr()).lastInsertRowid);
 cards.configure(lid,hb,{bill_day:1,due_day:9,due_month_offset:0});
 cards.configure(lid,bt,{bill_day:15,due_day:10,due_month_offset:1});
 txn.createTransaction(lid,uid,{type:'expense',amount_cents:284050,account_id:hb,txn_date:db.todayStr(),merchant:'山姆会员商店',note:'花呗日用采购'});
 txn.createTransaction(lid,uid,{type:'expense',amount_cents:184000,account_id:bt,txn_date:db.todayStr(),merchant:'京东自营',note:'白条数码配件'});
 txn.createTransaction(lid,uid,{type:'expense',amount_cents:62000,account_id:ff,txn_date:db.todayStr(),merchant:'星巴克与商超',note:'微信分付消费'});
}
console.log('金融演示数据已就绪');
