'use strict';
const db=require('../../db'),c=require('./common'),crypto=require('node:crypto'),clock=require('../transaction-time');
const CREDIT_PRESETS = [
  { key: 'huabei', name: '支付宝花呗', institution: '蚂蚁消费金融', type: 'credit_line', icon: '⚡', billing_mode: 'statement', bill_day: 1, due_day: 9, due_month_offset: 0, hint: '1日出账 · 9日同月还' },
  { key: 'baitiao', name: '京东白条', institution: '京东金融', type: 'credit_line', icon: '⚡', billing_mode: 'statement', bill_day: 15, due_day: 10, due_month_offset: 1, hint: '15日出账 · 次月10日还' },
  { key: 'meituan', name: '美团月付', institution: '美团金融', type: 'credit_line', icon: '⚡', billing_mode: 'statement', bill_day: 1, due_day: 8, due_month_offset: 0, hint: '1日出账 · 8日同月还' },
  { key: 'douyin', name: '抖音月付', institution: '抖音支付', type: 'credit_line', icon: '⚡', billing_mode: 'statement', bill_day: 1, due_day: 6, due_month_offset: 0, hint: '1日出账 · 6日同月还' },
  { key: 'fenfu', name: '微信分付', institution: '财付通', type: 'credit_line', icon: '⚡', billing_mode: 'revolving', bill_day: null, due_day: null, due_month_offset: 0, hint: '随借随还 · 按日计息' },
  { key: 'credit', name: '银行信用卡', institution: '', type: 'credit', icon: '💳', billing_mode: 'statement', bill_day: 20, due_day: 10, due_month_offset: 1, hint: '自定义账单日与还款日' },
];
function creditMetrics(account, prof = null) {
  const isCredit = db.isCreditAccountType(account?.type);
  const balance = Number(account?.balance_cents || 0);
  const used_cents = isCredit ? Math.max(0, -balance) : 0;
  const overpaid_cents = isCredit ? Math.max(0, balance) : 0;
  const limit = isCredit && account?.credit_limit != null && Number(account.credit_limit) > 0 ? Number(account.credit_limit) : null;
  const available_cents = limit != null ? Math.max(0, limit + balance) : null;
  const utilization_pct = limit != null ? Math.min(100, Math.round((used_cents / limit) * 1000) / 10) : null;
  const billing_mode = isCredit && account?.billing_mode === 'revolving' ? 'revolving' : 'statement';
  const bill_day = prof?.bill_day ?? account?.bill_day ?? null;
  const due_day = prof?.due_day ?? account?.due_day ?? null;
  const due_month_offset = prof?.due_month_offset ?? (account?.due_month_offset ?? 1);
  let next_due_date = null, days_until_due = null;
  if (isCredit && billing_mode === 'statement' && bill_day && due_day) {
    const today = db.todayStr();
    const candidates = [-1, 0, 1].map((delta) => {
      const close = c.monthDate(today, delta, bill_day);
      return c.monthDate(close, due_month_offset, due_day);
    }).filter((d) => d >= today).sort();
    next_due_date = candidates[0] || null;
    if (next_due_date) {
      days_until_due = Math.round((Date.parse(next_due_date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
    }
  }
  return { is_credit: isCredit, billing_mode, used_cents, overpaid_cents, credit_limit: limit, available_cents, utilization_pct, bill_day, due_day, due_month_offset, next_due_date, days_until_due };
}
function profile(lid,id){const account=c.account(lid,id,{type:'credit'});const p=db.get('SELECT * FROM credit_profiles WHERE ledger_id=? AND account_id=?',lid,Number(id));if(!p)throw Error(account.type==='credit_line'?'请先设置此消费信用账户的账单日和还款日':'请先设置这张信用卡的账单日和还款日');p.rules=JSON.parse(p.rules_json||'[]');if(!p.rules.length)p.rules=[{effective_from:'0001-01-01',bill_day:p.bill_day,due_day:p.due_day,due_month_offset:p.due_month_offset}];return p;}
function ruleFor(p,date){return [...p.rules].reverse().find(r=>r.effective_from<=date)||p.rules[0];}
function closingFor(date,day){let close=c.monthDate(date,0,day);if(date>close)close=c.monthDate(date,1,day);return close;}
function nextClosing(p,after){for(let n=0;n<4;n++)for(const rule of p.rules){const close=c.monthDate(after,n,rule.bill_day);if(close>after&&ruleFor(p,close).bill_day===rule.bill_day)return close;}throw Error('无法推进账期');}
function previousClosing(p,close){const candidates=[];for(let n=0;n>=-3;n--)for(const rule of p.rules){const d=c.monthDate(close,n,rule.bill_day);if(d<close&&ruleFor(p,d).bill_day===rule.bill_day)candidates.push(d);}return candidates.sort().at(-1)||c.monthDate(close,-1,ruleFor(p,close).bill_day);}
function plannedClosing(ledgerId, accountId, date) {
  const p = profile(ledgerId, accountId);
  const rule = ruleFor(p, date);
  if (c.monthDate(date, 0, rule.bill_day) !== date) return null;
  return { closing_date: date, due_date: c.monthDate(date, rule.due_month_offset, rule.due_day) };
}
function configure(lid,id,body){return db.tx(()=>{
 const account=c.account(lid,id,{type:'credit'});c.baseCurrency(lid,account.currency);
 const old=db.get('SELECT * FROM credit_profiles WHERE ledger_id=? AND account_id=?',lid,Number(id)),bill=Number(body.bill_day??old?.bill_day??account.bill_day??20),due=Number(body.due_day??old?.due_day??account.due_day??10),offset=Number(body.due_month_offset??old?.due_month_offset??1);
 if(!Number.isInteger(bill)||bill<1||bill>31||!Number.isInteger(due)||due<1||due>31||!Number.isInteger(offset)||offset<0||offset>2||offset===0&&due<bill)throw Error('请核对账单日、还款日及还款月份偏移');
 let rules=old?profile(lid,id).rules:[],changed=!old||old.bill_day!==bill||old.due_day!==due||old.due_month_offset!==offset;
 if(changed){const last=db.get('SELECT MAX(closing_date) AS d FROM credit_statements WHERE ledger_id=? AND account_id=? AND confirmed_at IS NOT NULL',lid,Number(id))?.d;const effective=last?c.nextDay(last):'0001-01-01';if(!last)rules=[];rules=rules.filter(r=>r.effective_from<effective);rules.push({effective_from:effective,bill_day:bill,due_day:due,due_month_offset:offset});}
 const remind=body.remind_enabled===undefined?(old?.remind_enabled??1):([true,1,'1'].includes(body.remind_enabled)?1:0);
 db.run('INSERT INTO credit_profiles(account_id,ledger_id,bill_day,due_day,due_month_offset,remind_enabled,created_at,rules_json)VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET bill_day=excluded.bill_day,due_day=excluded.due_day,due_month_offset=excluded.due_month_offset,remind_enabled=excluded.remind_enabled,rules_json=excluded.rules_json',Number(id),lid,bill,due,offset,remind,db.nowStr(),JSON.stringify(rules));
 const opening=old?.opening_closing||c.date(body.opening_closing||closingFor(db.todayStr(),bill));db.run('UPDATE credit_profiles SET opening_closing=? WHERE ledger_id=? AND account_id=?',opening,lid,Number(id));
 db.run('UPDATE accounts SET bill_day=?,due_day=?,due_month_offset=?,billing_mode=? WHERE ledger_id=? AND id=?',bill,due,offset,'statement',lid,Number(id));refresh(lid,id);return detail(lid,id);
});}
function expected(lid,id){
 const p=profile(lid,id),groups=new Map(),plans=db.all('SELECT * FROM credit_plans WHERE ledger_id=? AND account_id=? AND deleted_at IS NULL',lid,Number(id)),planIds=new Set(plans.map(x=>x.transaction_id));
 function add(close,rule,item){const g=groups.get(close)||{closing_date:close,rule,items:[]};if(item)g.items.push(item);groups.set(close,g);}
 const currentRule=ruleFor(p,db.todayStr());add(closingFor(db.todayStr(),currentRule.bill_day),currentRule);
 const initial=Number(c.account(lid,id).initial_cents);if(initial&&p.opening_closing)add(p.opening_closing,ruleFor(p,p.opening_closing),{transaction_id:0,item_key:'opening:'+id,amount_cents:-initial,label:'账户期初余额（不计消费）'});
 const currency=c.account(lid,id).currency;
 for(const t of db.all("SELECT * FROM transactions WHERE ledger_id=? AND account_id=? AND deleted_at IS NULL AND status='cleared' AND type IN ('expense','fee','lend','repay_pay','transfer','invest_buy','refund','income','interest','reimburse','borrow','repay_receive')",lid,Number(id))){
  if(planIds.has(t.id))continue;
  const foreign=t.currency!==currency, value=t.amount_base_cents;
  if(!Number.isSafeInteger(value)||value<0||!Number.isFinite(t.rate)||t.rate<=0||(!foreign&&(t.rate!==1||value!==t.amount_cents)))throw Error('信用卡流水折算金额无效，请先核对流水 #'+t.id);
  const date=t.posted_date||t.txn_date,rule=ruleFor(p,date);
  const amount=['expense','fee','lend','repay_pay','transfer','invest_buy'].includes(t.type)?value:-value;
  let label=t.note||t.merchant||'信用卡流水';
  if(foreign){
   const basis=t.rate_source==='settlement'?'银行入账':t.rate_source==='manual'?'手填汇率':t.rate_source?'参考汇率':'历史折算，请核对';
   label+=` · ${require('../util').money(t.amount_cents,t.currency)} ${t.currency}（${basis}）`;
  }
  add(closingFor(date,rule.bill_day),rule,{transaction_id:t.id,item_key:'txn:'+t.id,amount_cents:amount,label});
 }
 for(const plan of plans){const t=db.get('SELECT * FROM transactions WHERE ledger_id=? AND id=? AND deleted_at IS NULL',lid,plan.transaction_id);if(!t)continue;const base=Math.floor(plan.principal_cents/plan.term_n);let remaining=plan.principal_cents,close=plan.first_closing;
  for(let i=0;i<plan.term_n;i++){if(i)close=nextClosing(p,close);const rule=ruleFor(p,close),amount=i===plan.term_n-1?remaining:base;remaining-=amount;add(close,rule,{transaction_id:t.id,item_key:'plan:'+plan.id+':'+i,amount_cents:amount,label:'分期本金 '+(i+1)+'/'+plan.term_n});}}
 return groups;
}
function fingerprint(items){return crypto.createHash('sha256').update(JSON.stringify([...items].sort((a,b)=>a.item_key.localeCompare(b.item_key)).map(i=>[i.item_key,i.transaction_id,i.amount_cents]))).digest('hex');}
function writeItems(lid,id,items){db.run('DELETE FROM credit_statement_items WHERE ledger_id=? AND statement_id=?',lid,id);for(const i of items)db.run('INSERT INTO credit_statement_items(ledger_id,statement_id,transaction_id,item_key,amount_cents,label)VALUES(?,?,?,?,?,?)',lid,id,i.transaction_id,i.item_key,i.amount_cents,i.label);}
function refresh(lid,id){return db.tx(()=>{
 const groups=expected(lid,id),known=db.all('SELECT * FROM credit_statements WHERE ledger_id=? AND account_id=? AND deleted_at IS NULL',lid,Number(id));
 const p=profile(lid,id);
 // Keep issued statement identities, including zero balances after refunds.
 for(const old of known)if(!groups.has(old.closing_date))groups.set(old.closing_date,{closing_date:old.closing_date,rule:ruleFor(p,old.closing_date),items:[]});
 for(const [close,g] of groups){const value=g.items.reduce((s,i)=>s+i.amount_cents,0),fp=fingerprint(g.items),existing=known.find(x=>x.closing_date===close);let sid=existing?.id;
  if(!sid){const due=c.monthDate(close,g.rule.due_month_offset,g.rule.due_day),start=c.nextDay(previousClosing(p,close));sid=db.run('INSERT INTO credit_statements(ledger_id,account_id,closing_date,period_start,due_date,computed_cents,fingerprint)VALUES(?,?,?,?,?,?,?)',lid,Number(id),close,start,due,value,fp).lastInsertRowid;writeItems(lid,sid,g.items);}
  else if(existing.confirmed_at){db.run('UPDATE credit_statements SET computed_cents=?,dirty=? WHERE id=?',value,fp!==existing.fingerprint?1:0,sid);}
  else{const paid=db.get("SELECT COALESCE(SUM(a.principal_cents),0) AS n FROM finance_allocations a JOIN finance_payments f ON f.id=a.payment_id WHERE a.ledger_id=? AND a.target_kind='card' AND a.target_id=? AND f.deleted_at IS NULL AND f.allocation_mode='manual'",lid,sid).n;if(paid>Math.max(0,value))throw Error('流水变更会使草稿账单核销超额，请先在付款详情释放对应账单分配再整理流水');writeItems(lid,sid,g.items);db.run('UPDATE credit_statements SET computed_cents=?,fingerprint=?,dirty=0,period_start=?,due_date=? WHERE id=?',value,fp,c.nextDay(previousClosing(p,close)),c.monthDate(close,g.rule.due_month_offset,g.rule.due_day),sid);}
 }
 require('./card-allocation').reconcile(lid,id);
 return statements(lid,id);
});}
function statements(lid,id){
 c.account(lid,id,{type:'credit'});
 const rows=db.all(`SELECT s.*,COALESCE(SUM(CASE WHEN p.deleted_at IS NULL THEN a.principal_cents ELSE 0 END),0) AS paid_cents,
 COALESCE(SUM(CASE WHEN p.deleted_at IS NULL AND p.allocation_mode='manual' THEN a.principal_cents ELSE 0 END),0) AS manual_paid_cents
 FROM credit_statements s LEFT JOIN finance_allocations a ON a.ledger_id=s.ledger_id AND a.target_kind='card' AND a.target_id=s.id
 LEFT JOIN finance_payments p ON p.id=a.payment_id AND p.ledger_id=s.ledger_id
 WHERE s.ledger_id=? AND s.account_id=? AND s.deleted_at IS NULL GROUP BY s.id ORDER BY s.closing_date DESC`,lid,Number(id))
 .map(row=>({...row,total_cents:row.confirmed_at?row.confirmed_cents:row.computed_cents,credit_applied_cents:0}));
 // A negative issued bill carries refund credit; it is not another payment.
 let credit=rows.filter(row=>row.closing_date<=db.todayStr()).reduce((sum,row)=>sum+Math.max(0,-row.total_cents),0);
 const issued=rows.filter(row=>row.closing_date<=db.todayStr()).sort((a,b)=>a.due_date.localeCompare(b.due_date)||a.id-b.id);
 for(const row of issued){row.credit_applied_cents=Math.min(credit,Math.max(0,row.total_cents-row.manual_paid_cents));credit-=row.credit_applied_cents;}
 return rows.map(row=>({...row,remaining_cents:Math.max(0,row.total_cents-row.paid_cents-row.credit_applied_cents)}));
}
function statementDetail(lid,id){const raw=c.row('credit_statements',lid,id);refresh(lid,raw.account_id);const s=statements(lid,raw.account_id).find(x=>x.id===raw.id),items=db.all('SELECT i.*,t.txn_date,CASE WHEN i.item_key LIKE \'txn:%\' THEN t.txn_time ELSE NULL END AS txn_time,t.posted_date,t.deleted_at AS transaction_deleted FROM credit_statement_items i LEFT JOIN transactions t ON t.id=i.transaction_id AND t.ledger_id=i.ledger_id WHERE i.ledger_id=? AND i.statement_id=? ORDER BY i.id',lid,s.id);return {...s,items,expected_items:expected(lid,raw.account_id).get(raw.closing_date)?.items||[],allocations:db.all("SELECT a.*,p.txn_date,p.txn_time,p.deleted_at,p.amount_cents FROM finance_allocations a JOIN finance_payments p ON p.id=a.payment_id WHERE a.ledger_id=? AND a.target_kind='card' AND a.target_id=? ORDER BY p.id",lid,s.id)};}
function detail(lid,id){
 const account=c.account(lid,id,{type:'credit'});
 const payments=db.all("SELECT p.*,p.amount_cents-COALESCE((SELECT SUM(a.principal_cents) FROM finance_allocations a WHERE a.payment_id=p.id),0) AS unallocated_cents FROM finance_payments p WHERE p.ledger_id=? AND p.target_kind='card' AND p.target_id=? ORDER BY p.id DESC",lid,Number(id));
 if(account.billing_mode==='revolving'){
  const metrics=creditMetrics(account,null);
  return {account,profile:null,billing_mode:'revolving',...metrics,statements:[],payments,plans:[],outstanding_cents:metrics.used_cents,overpaid_cents:metrics.overpaid_cents,unallocated_cents:0};
 }
 refresh(lid,id);const p=profile(lid,id),bills=statements(lid,id),metrics=creditMetrics(account,p);
 return {account,profile:p,billing_mode:'statement',...metrics,statements:bills,payments,plans:db.all('SELECT * FROM credit_plans WHERE ledger_id=? AND account_id=? ORDER BY id DESC',lid,Number(id)),outstanding_cents:Math.max(0,-account.balance_cents),overpaid_cents:Math.max(0,account.balance_cents),unallocated_cents:payments.filter(p=>!p.deleted_at).reduce((s,p)=>s+p.unallocated_cents,0)};
}
function list(lid){return db.all("SELECT a.*,a.bill_day AS account_bill_day,a.due_day AS account_due_day,a.due_month_offset AS account_due_month_offset,p.bill_day,p.due_day,p.due_month_offset FROM accounts a LEFT JOIN credit_profiles p ON p.account_id=a.id AND p.ledger_id=a.ledger_id WHERE a.ledger_id=? AND a.type IN ('credit','credit_line') AND a.is_archived=0 ORDER BY CASE a.type WHEN 'credit_line' THEN 0 ELSE 1 END,a.sort_order,a.id",lid).map(row=>({...row,...creditMetrics(row,row.due_month_offset!==null?row:null),due_month_offset:row.due_month_offset}));}
function confirmStatement(lid,id,body){return db.tx(()=>{
 const old=c.row('credit_statements',lid,id);if(body.confirm!==true&&body.confirm!=='1')throw Error('请确认银行账单及校正金额');refresh(lid,old.account_id);const current=statementDetail(lid,id),value=body.confirmed_cents===undefined?current.computed_cents:Number(body.confirmed_cents);if(!Number.isSafeInteger(value)||Math.abs(value)>900000000000000)throw Error('银行账单金额无效');
 if(current.paid_cents>Math.max(0,value)){
  if(body.release_credit!==true&&body.release_credit!=='1')throw Error('校正后已还金额超出账单，请确认把多余核销释放为未分配预还余额');
  let excess=current.paid_cents-Math.max(0,value);for(const a of current.allocations.filter(a=>!a.deleted_at).reverse()){const amount=Math.min(excess,a.principal_cents);db.run('UPDATE finance_allocations SET principal_cents=principal_cents-? WHERE id=?',amount,a.id);excess-=amount;if(!excess)break;}
 }
 const revision=current.revision+1;writeItems(lid,id,current.expected_items);db.run('INSERT INTO credit_statement_revisions(ledger_id,statement_id,revision,amount_cents,items_json,note,created_at)VALUES(?,?,?,?,?,?,?)',lid,id,revision,value,JSON.stringify({items:current.expected_items,allocations:current.allocations}),String(body.note||'').slice(0,300),db.nowStr());
 db.run('UPDATE credit_statements SET confirmed_cents=?,confirmed_at=?,fingerprint=?,dirty=0,revision=?,note=? WHERE ledger_id=? AND id=?',value,db.nowStr(),fingerprint(current.expected_items),revision,String(body.note||'').slice(0,300),lid,Number(id));return statementDetail(lid,id);
});}
function unconfirmStatement(lid,id,body){return db.tx(()=>{const s=c.row('credit_statements',lid,id);if(body.confirm!==true&&body.confirm!=='1')throw Error('请确认撤销银行账单确认，历史版本会保留');refresh(lid,s.account_id);const current=statementDetail(lid,id);if(current.paid_cents>Math.max(0,current.computed_cents))confirmStatement(lid,id,{...body,confirmed_cents:current.computed_cents});db.run('UPDATE credit_statements SET confirmed_at=NULL,confirmed_cents=NULL WHERE ledger_id=? AND id=?',lid,s.id);refresh(lid,s.account_id);return statementDetail(lid,id);});}
function guardTransaction(lid,id,changes,ignorePlan=false){const t=db.get('SELECT * FROM transactions WHERE ledger_id=? AND id=?',lid,Number(id));if(!t)return;const unchanged=changes&&['type','amount_cents','amount_base_cents','account_id','to_account_id','currency','txn_date','status','posted_date'].every(k=>changes[k]===undefined||String(changes[k])===String(t[k]));if(unchanged)return;const plan=!ignorePlan&&db.get('SELECT id FROM credit_plans WHERE ledger_id=? AND transaction_id=? AND deleted_at IS NULL',lid,t.id);if(plan)throw Error('此消费已有活动分期，请先取消分期再修改资金字段');const linked=db.get('SELECT s.id FROM credit_statement_items i JOIN credit_statements s ON s.id=i.statement_id WHERE i.transaction_id=? AND i.ledger_id=? AND s.confirmed_at IS NOT NULL LIMIT 1',t.id,lid);if(linked)throw Error('此流水已进入确认账单 #'+linked.id+'，请先撤销账单确认再修改资金字段，历史版本会保留');}
function correctPosting(lid,txnId,body){return db.tx(()=>{require('../advances').guardTransaction(lid,txnId);const t=db.get('SELECT * FROM transactions WHERE ledger_id=? AND id=? AND deleted_at IS NULL',lid,Number(txnId));if(!t)throw Error('流水不存在');profile(lid,t.account_id);guardTransaction(lid,t.id);const posted=c.date(body.posted_date||t.posted_date||t.txn_date),refundId=body.refund_of_id===undefined?t.refund_of_id:body.refund_of_id;let refund=null;if(refundId){refund=db.get("SELECT id FROM transactions WHERE ledger_id=? AND id=? AND account_id=? AND type='expense' AND deleted_at IS NULL",lid,Number(refundId),t.account_id);if(t.type!=='refund'||!refund)throw Error('退款关联须选择同卡的原消费');require('../advances').guardTransaction(lid,refund.id);}db.run('UPDATE transactions SET posted_date=?,refund_of_id=? WHERE id=?',posted,refund?.id||null,t.id);refresh(lid,t.account_id);return statementForTransaction(lid,t.id);});}
function statementForTransaction(lid,tid){return db.all('SELECT s.*,i.amount_cents AS allocated_amount_cents FROM credit_statement_items i JOIN credit_statements s ON s.id=i.statement_id WHERE i.ledger_id=? AND i.transaction_id=? ORDER BY s.closing_date',lid,Number(tid));}
function installment(lid,id,body){return db.tx(()=>{
 const t=db.get("SELECT * FROM transactions WHERE ledger_id=? AND id=? AND deleted_at IS NULL AND type='expense' AND status='cleared'",lid,Number(id));if(!t)throw Error('请选择一笔有效信用卡消费');const p=profile(lid,t.account_id);guardTransaction(lid,t.id);require('./payments').guardTransaction(lid,t.id);
 const n=Number(body.term_n),first=c.date(body.first_closing),rule=ruleFor(p,first),interest=c.cents(body.interest_cents||0,{zero:true}),fee=c.cents(body.fee_cents||0,{zero:true});if(!Number.isInteger(n)||n<1||n>120||closingFor(first,rule.bill_day)!==first||first<(t.posted_date||t.txn_date))throw Error('请核对分期期数及首期出账日');
 const principal=c.cents(t.amount_base_cents);
 const existing=db.get('SELECT * FROM credit_plans WHERE ledger_id=? AND transaction_id=?',lid,t.id);if(existing&&!existing.deleted_at)throw Error('此消费已有分期计划');
 if(existing)db.run('UPDATE credit_plans SET deleted_at=NULL,account_id=?,principal_cents=?,term_n=?,first_closing=?,interest_cents=?,fee_cents=? WHERE id=?',t.account_id,principal,n,first,interest,fee,existing.id);
 else db.run('INSERT INTO credit_plans(ledger_id,account_id,transaction_id,principal_cents,term_n,first_closing,interest_cents,fee_cents,created_at)VALUES(?,?,?,?,?,?,?,?,?)',lid,t.account_id,t.id,principal,n,first,interest,fee,db.nowStr());
 refresh(lid,t.account_id);return detail(lid,t.account_id);
});}
function cancelPlan(lid,id){return db.tx(()=>{const plan=c.row('credit_plans',lid,id);guardTransaction(lid,plan.transaction_id,null,true);db.run('UPDATE credit_plans SET deleted_at=? WHERE id=?',db.nowStr(),plan.id);refresh(lid,plan.account_id);return detail(lid,plan.account_id);});}
function recordCharges(lid,id,body,uid){return db.tx(()=>{
 const txnTime=clock.normalizeTime(body.time!==undefined?body.time:body.txn_time),requestedDate=body.date??body.txn_date;
 const s=c.row('credit_statements',lid,id),key=String(body.operation_key||'').slice(0,100),interest=c.cents(body.interest_cents||0,{zero:true}),fee=c.cents(body.fee_cents||0,{zero:true});if(!key||!(interest+fee))throw Error('请填写实际费用和operation_key');const signature=JSON.stringify([Number(id),interest,fee,requestedDate?clock.normalizeDate(requestedDate,null):null,txnTime,body.interest_category_id||null,body.fee_category_id||null,body.confirmed_cents??null,body.confirm_revision||false,body.note||null]),old=db.get('SELECT * FROM credit_charge_operations WHERE ledger_id=? AND operation_key=?',lid,key);if(old){if(old.signature!==signature)throw Error('重复费用请求参数不一致');const ids=JSON.parse(old.transaction_ids),t=db.get('SELECT txn_date,txn_time FROM transactions WHERE ledger_id=? AND id=?',lid,ids[0]);return {transaction_ids:ids,txn_date:t?.txn_date||null,txn_time:t?.txn_time||null};}
 if(s.confirmed_at&&body.confirm_revision!==true&&body.confirm_revision!=='1')throw Error('此账单已确认，请明确确认记录费用并修订账单');const account=c.account(lid,s.account_id,{type:'credit'}),date=clock.normalizeDate(requestedDate,s.closing_date),ids=[];
 for(const [role,amount,name] of [['interest',interest,'信用卡利息'],['fee',fee,'金融手续费']])if(amount){const tid=require('../txn').createTransaction(lid,uid,{type:role==='fee'?'fee':'expense',amount_cents:amount,account_id:account.id,currency:account.currency,category_id:require('./payments').expenseCategory(lid,body[role+'_category_id'],name),txn_date:date,txn_time:txnTime,note:'信用卡实际费用 · '+account.name,source:'credit_fee'});db.run('UPDATE transactions SET posted_date=? WHERE id=?',s.closing_date,tid);ids.push(tid);}
 refresh(lid,s.account_id);if(s.confirmed_at)confirmStatement(lid,id,{confirm:true,confirmed_cents:body.confirmed_cents??s.confirmed_cents,note:body.note||s.note});db.run('INSERT INTO credit_charge_operations VALUES(?,?,?,?,?)',lid,key,s.id,signature,JSON.stringify(ids));return {transaction_ids:ids,txn_date:date,txn_time:txnTime,statement:statementDetail(lid,id)};
});}
function afterTransactions(lid,ids,extraAccounts=[]){const cards=new Set();for(const aid of extraAccounts)if(aid&&db.get('SELECT account_id FROM credit_profiles WHERE ledger_id=? AND account_id=?',lid,aid))cards.add(aid);for(const id of ids||[]){const t=db.get('SELECT account_id,to_account_id FROM transactions WHERE ledger_id=? AND id=?',lid,Number(id));if(t)for(const aid of [t.account_id,t.to_account_id])if(aid&&db.get('SELECT account_id FROM credit_profiles WHERE ledger_id=? AND account_id=?',lid,aid))cards.add(aid);}for(const id of cards)refresh(lid,id);}
module.exports={CREDIT_PRESETS,creditMetrics,profile,configure,closingFor,plannedClosing,refresh,statements,statementDetail,detail,list,confirmStatement,unconfirmStatement,guardTransaction,correctPosting,statementForTransaction,installment,cancelPlan,recordCharges,afterTransactions};
