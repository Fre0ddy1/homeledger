/* ============================================================
   家账簿 HomeLedger — 前端增强脚本
   仅做「渐进增强」：页面在无 JS 时依然完整可用
   ============================================================ */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
  const csrf = (document.querySelector('meta[name="csrf"]') || {}).content || '';
  const money = (cents) => '¥' + (Math.abs(Number(cents) || 0) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // A dialog owns keyboard focus until it closes; nested confirmations restore
  // focus into the underlying detail dialog rather than the page behind it.
  function containFocus(container, initial) {
    const previous = document.activeElement;
    const elements = () => $$('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]', container).filter(el => el.getClientRects().length);
    const onKey = (e) => {
      if (e.key !== 'Tab') return;
      const list = elements();
      if (!list.length) { e.preventDefault(); container.focus(); return; }
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    container.tabIndex = -1;
    container.addEventListener('keydown', onKey);
    (initial || elements()[0] || container).focus();
    return () => { container.removeEventListener('keydown', onKey); if (previous && previous.isConnected) previous.focus(); };
  }
  const topDialog = (mask) => $$('.modal-mask').slice(-1)[0] === mask;

  /* ------------------------------ Toast ------------------------------ */
  function toast(message, type) {
    let box = $('#toast-box');
    if (!box) {
      box = document.createElement('div');
      box.id = 'toast-box';
      box.style.cssText = 'position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:200;display:flex;flex-direction:column;gap:8px;pointer-events:none';
      document.body.appendChild(box);
    }
    const el = document.createElement('div');
    el.className = 'flash ' + (type || 'info');
    el.style.cssText = 'box-shadow:var(--shadow);margin:0;min-width:220px;max-width:90vw';
    el.innerHTML = '<span>' + esc(message) + '</span>';
    box.appendChild(el);
    setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 320); }, 3200);
  }
  window.hlToast = toast;

  /* ---------------------------- 图片读取 ---------------------------- */
  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(new Error('读取文件失败'));
      fr.readAsDataURL(file);
    });
  }

  /* ------------------------ 自定义下拉框（桌面端） ------------------------ */
  /* 原生 select 保留在 DOM（隐藏）负责取值与提交；触发态由 .hl-select 渲染。
     触屏设备保持原生选择器（系统滚轮更好用），加 data-native 可强制跳过增强。 */
  function isTouch() {
    return window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  }

  function optionLabel(opt) {
    return (opt ? opt.textContent : '').replace(/\s+/g, ' ').trim();
  }

  let selectLabelId = 0;
  function enhanceSelect(sel) {
    if (sel.dataset.hlEnhanced || sel.multiple || sel.closest('.hl-select')) return;
    sel.dataset.hlEnhanced = '1';
    const wrap = document.createElement('span');
    wrap.className = 'hl-select';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add('hidden');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hl-select-trigger';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    const nativeLabel = (sel.labels && sel.labels[0]) || (sel.closest('.field') && sel.closest('.field').querySelector('label'));
    if (sel.getAttribute('aria-label')) btn.setAttribute('aria-label', sel.getAttribute('aria-label'));
    else if (nativeLabel) {
      if (!nativeLabel.id) nativeLabel.id = 'hl-field-label-' + (++selectLabelId);
      btn.setAttribute('aria-labelledby', nativeLabel.id);
    }
    btn.innerHTML =
      '<span class="hl-select-label"></span>' +
      '<span class="hl-select-caret"><svg class="icon sm"><use href="#i-chevron-down"></use></svg></span>';
    // 禁用下拉（如「成员」占位）保留可见但不可展开，避免留下空白缺口
    if (sel.disabled) { btn.disabled = true; wrap.classList.add('hl-disabled'); }
    wrap.appendChild(btn);
    const labelEl = $('.hl-select-label', btn);

    let open = false;
    // 菜单容器懒创建：未展开时不渲染空壳；关闭后由 CSS（.hl-select-menu 默认 display:none）隐藏
    let menu = null;
    function ensureMenu() {
      if (menu) return menu;
      menu = document.createElement('div');
      menu.className = 'hl-select-menu';
      menu.setAttribute('role', 'listbox');
      menu.addEventListener('keydown', onMenuKey);
      wrap.appendChild(menu);
      return menu;
    }

    function renderLabel() {
      const opt = sel.options[sel.selectedIndex];
      labelEl.innerHTML = optionInner(opt);
      labelEl.classList.toggle('ph', !sel.value);
    }

    /** 选项内容：首个 emoji/图形符号作图标列；尾部「（说明）」拆成右侧副文本 */
    function optionInner(opt) {
      const label = optionLabel(opt);
      if (!label) return '<span class="ph">请选择…</span>';
      const m = /^((?:\uD83C[\uDF00-\uDFFF]|\uD83D[\uDC00-\uDE4F\uDE80-\uDEFF]|[\u2600-\u27BF]|\uFE0F|\u200D|[\u{1F000}-\u{1FAFF}]|[\u2190-\u21FF])+)\s*(.*)$/u.exec(label);
      let ico = '';
      let rest = label;
      if (m && m[1]) { ico = '<span class="opt-ico">' + esc(m[1]) + '</span>'; rest = m[2]; }
      const sub = /^(.*?)\s*（([^）]*)）\s*$/.exec(rest);
      const main = sub ? sub[1] : rest;
      const subHtml = sub ? '<span class="opt-sub">' + esc(sub[2]) + '</span>' : '';
      return ico + '<span class="opt-label">' + esc(main) + '</span>' + subHtml;
    }

    function buildMenu() {
      menu.innerHTML = '';
      let empty = true;
      const addOpt = (opt) => {
        if (!opt) return;
        empty = false;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hl-select-opt' + (opt.selected ? ' selected' : '');
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', opt.selected ? 'true' : 'false');
        if (opt.disabled) b.disabled = true;
        b.innerHTML = optionInner(opt) +
          '<svg class="icon sm checkmark"><use href="#i-check"></use></svg>';
        b.title = optionLabel(opt);
        b.addEventListener('click', () => {
          if (sel.value !== opt.value) {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
          toggle(false);
          btn.focus();
        });
        menu.appendChild(b);
      };
      Array.prototype.forEach.call(sel.children, (child) => {
        if (child.tagName === 'OPTGROUP') {
          const g = document.createElement('div');
          g.className = 'hl-select-group';
          g.textContent = child.label;
          menu.appendChild(g);
          Array.prototype.forEach.call(child.children, addOpt);
        } else if (child.tagName === 'OPTION') {
          addOpt(child);
        }
      });
      if (empty) menu.innerHTML = '<div class="hl-select-empty">暂无可选项</div>';
    }

    function place() {
      menu.classList.remove('up');
      menu.classList.remove('right');
      const r = wrap.getBoundingClientRect();
      if (window.innerHeight - r.bottom < Math.min(320, menu.scrollHeight + 12) && r.top > menu.scrollHeight + 12) {
        menu.classList.add('up');
      }
      // 菜单最小 210px：容器右缘贴近视口时改右对齐，避免横向溢出
      if (r.left + 210 > window.innerWidth - 8) menu.classList.add('right');
    }

    function toggle(force) {
      const want = force === undefined ? !open : force;
      if (want === open || btn.disabled) return;
      open = want;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        $$('body .hl-select.open').forEach((w) => {
          if (w !== wrap) {
            if (w._hlClose) w._hlClose();
          }
        });
        ensureMenu();
        buildMenu();
        wrap.classList.add('open');
        place();
        const cur = $('.hl-select-opt.selected', menu) || $('.hl-select-opt', menu);
        if (cur) cur.focus();
      } else {
        wrap.classList.remove('open');
      }
    }

    function onMenuKey(e) {
      const opts = $$('.hl-select-opt', menu);
      const idx = opts.indexOf(document.activeElement);
      const step = (from, dir) => {
        let i = from;
        do { i += dir; } while (i >= 0 && i < opts.length && opts[i].disabled); // 跳过 disabled 项
        return i >= 0 && i < opts.length ? opts[i] : null;
      };
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggle(false); btn.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); const n = step(idx, 1) || step(-1, 1); if (n) n.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); const n = step(idx, -1) || step(-1, -1); if (n) n.focus(); }
      else if (e.key === 'Tab') { toggle(false); }
    }

    // 触发器获得焦点时按 Esc 也能收回（键盘用户的第二收回路）
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); toggle(false); return; }
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); toggle(true); }
    });
    btn.addEventListener('click', () => toggle());
    // 外部点击关闭 / 窗口缩放重定位：用单例委托（注册一次），避免每个实例往 document/window
    // 挂常驻监听——AI 页反复识别会不断新建实例，逐实例监听只增不减（内存泄漏）
    wrap._hlPlace = place;
    wrap._hlClose = () => toggle(false);
    if (!document._hlSelectDelegated) {
      document._hlSelectDelegated = true;
      document.addEventListener('click', (e) => {
        $$('.hl-select.open').forEach((w) => {
          if (!w.contains(e.target)) {
            if (w._hlClose) w._hlClose();
          }
        });
      });
      window.addEventListener('resize', () => {
        $$('.hl-select.open').forEach((w) => { if (w._hlPlace) w._hlPlace(); });
      });
    }
    sel.addEventListener('change', renderLabel);
    // 外部脚本改 innerHTML / value 后调用 sel._hlRefresh() 同步触发态
    sel._hlRefresh = () => { renderLabel(); if (open) buildMenu(); };

    renderLabel();
  }

  function filterRecurringAccounts(root) {
    const template = document.getElementById('rec-account-options');
    if (!template) return;
    $$('[data-account-policy]', root || document).forEach(select => {
      const type = select.dataset.accountPolicy === 'rec-target' ? 'transfer'
        : select.closest('.rec-item').querySelector('[name=item_type]').value;
      const selected = select.value;
      select.replaceChildren(template.content.cloneNode(true));
      Array.from(select.options).forEach(option => {
        if (option.value && !option.dataset.types.split(',').includes(type)) option.remove();
      });
      select.value = Array.from(select.options).some(option => option.value === selected) ? selected : '';
      select._hlRefresh?.();
    });
  }
  document.addEventListener('change', event => {
    if (event.target.matches('[name=item_type]')) filterRecurringAccounts(event.target.closest('.rec-item'));
  });
  function enhanceSelects(root) {
    filterRecurringAccounts(root);
    if (isTouch()) return;
    $$('select:not([data-native])', root || document).forEach(enhanceSelect);
  }
  window.hlEnhanceSelects = enhanceSelects;

  /* ------------------------------ 确认弹窗 ------------------------------ */
  function hlConfirm(message, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const mask = document.createElement('div');
      mask.className = 'modal-mask';
      const danger = !!opts.danger;
      mask.innerHTML =
        '<div class="modal' + (danger ? ' danger' : '') + '" role="alertdialog" aria-modal="true">' +
          '<div class="modal-title"><svg class="icon"><use href="#' + (danger ? 'i-triangle-alert' : 'i-circle-alert') + '"></use></svg>' + esc(opts.title || (danger ? '危险操作' : '请确认')) + '</div>' +
          '<div class="modal-body">' + esc(message) + '</div>' +
          '<div class="modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-act="cancel">' + esc(opts.cancelText || '取消') + '</button>' +
            '<button type="button" class="btn ' + (danger ? 'btn-danger' : 'btn-primary') + '" data-act="ok">' + esc(opts.okText || '确定') + '</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(mask);
      const releaseFocus = containFocus($('.modal', mask), $('[data-act="' + (danger ? 'cancel' : 'ok') + '"]', mask));
      const done = (val) => { mask.remove(); document.removeEventListener('keydown', onKey); releaseFocus(); resolve(val); };
      const onKey = (e) => { if (e.key === 'Escape' && topDialog(mask)) done(false); };
      mask.addEventListener('click', (e) => {
        if (e.target === mask) return done(false);
        const act = e.target.closest && e.target.closest('[data-act]');
        if (act) done(act.dataset.act === 'ok');
      });
      document.addEventListener('keydown', onKey);
      ($('[data-act="' + (danger ? 'cancel' : 'ok') + '"]', mask) || {}).focus && $('[data-act="' + (danger ? 'cancel' : 'ok') + '"]', mask).focus();
    });
  }
  window.hlConfirm = hlConfirm;

  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' },
      body: JSON.stringify(body || {}),
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = { ok: false, error: '服务器返回异常（' + res.status + '）' }; }
    if (!res.ok && !data.error) data.error = '请求失败（' + res.status + '）';
    return data;
  }

  /* ============================ 记账表单 ============================ */
  /* 文字快记单笔跳转带来的 AI 警示（如「未发送至模型服务」）：在页面顶部持久渲染，
     取走即清——只展示一次，不跟随后续导航。锚 .content（layout 顶部横幅位，与服务端
     flash 同容器）而非首个 .grid——txn-form 的 grid-main 是两列网格，插子元素会把
     主表单挤进窄列 */
  function initAiWarnFlash() {
    let msg = '';
    try { msg = sessionStorage.getItem('hl_ai_warn') || ''; sessionStorage.removeItem('hl_ai_warn'); } catch { return; }
    if (!msg) return;
    const host = document.querySelector('.content') || document.body;
    const box = document.createElement('div');
    box.className = 'flash warn mb16';
    box.textContent = '⚠ ' + msg;
    host.insertBefore(box, host.firstChild);
  }

  function initTxnForm() {
    const form = $('#txn-form');
    if (!form) return;
    const accountTemplate = $('#transaction-account-options',form);
    function filterAccounts(type) {
      if(!accountTemplate) return;
      $$('select[name="account_id"],select[name="to_account_id"]',form).forEach(sel=>{
        const selected=sel.value;
        sel.replaceChildren(accountTemplate.content.cloneNode(true));
        Array.from(sel.options).forEach(opt=>{if(opt.value&&!opt.dataset.types.split(',').includes(type))opt.remove();});
        sel.value=Array.from(sel.options).some(o=>o.value===selected)?selected:'';
        sel._hlRefresh?.();
      });
    }
    // 类型切换（仅保留仍然符合规则的账户）
    $$('[data-type]',form).forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const type = btn.dataset.type;
        $('#f-type').value = type;
        filterAccounts(type);
        $$('[data-type]',form).forEach(b=>{b.classList.toggle('active',b===btn);if(b.classList.contains('chip'))b.classList.toggle('primary',b===btn);});
        $$('[data-for-type]').forEach((el) => {
          const kinds = el.dataset.forType.split(',');
          el.classList.toggle('hidden', !kinds.includes(type));
        });
        $$('[data-not-type]').forEach((el) => {
          const kinds = el.dataset.notType.split(',');
          el.classList.toggle('hidden', kinds.includes(type));
        });
        if (['transfer','adjust','lend','borrow','repay_receive','repay_pay','invest_buy','invest_sell'].includes(type)) {
          $('#f-cat-wrap')?.classList.add('hidden');$('#f-category').value='';
        } else $('#f-cat-wrap')?.classList.remove('hidden');
        // 分类区块按 data-cat-kind 切换（.cat-kind 是历史遗留的死选择器，已移除）
      });
    });
    const currentType=$('#f-type').value;
    $$('[data-for-type]',form).forEach(el=>el.classList.toggle('hidden',!el.dataset.forType.split(',').includes(currentType)));
    $$('[data-not-type]',form).forEach(el=>el.classList.toggle('hidden',el.dataset.notType.split(',').includes(currentType)));

    // The native select remains the submitted source and the no-JS fallback.
    const category=$('#f-category'),picker=$('.entry-category-picker');
    if(category&&picker){
      picker.classList.remove('hidden');$('.category-native').classList.add('hidden');
      const query=$('#category-query'),results=$('#category-search-results'),clear=$('#category-clear');
      clear?.classList.toggle('hidden',!category.value);
      let categoryType=$('#f-type').value;
      let categoryKind=category.selectedOptions[0]?.closest('optgroup')?.dataset.kind||(['income','interest'].includes($('#f-type').value)?'income':'expense');
      function group(section,id){
        $$('.cat-parent',section).forEach(el=>{const active=el.dataset.root===id;el.classList.toggle('primary',active);el.setAttribute('aria-pressed',String(active));});
        $$('.cat-group',section).forEach(el=>el.classList.toggle('hidden',el.dataset.root!==id));
      }
      function selectCategory(id,path){
        category.value=id;
        $$('.cat-item',picker).forEach(el=>el.classList.toggle('selected',el.dataset.id===category.value));
        $('#cat-hint').textContent=path;
        clear?.classList.toggle('hidden',!category.value);
      }
      function choose(item){
        selectCategory(item.dataset.id,item.dataset.path);
        const section=$('.cat-section[data-cat-kind="'+item.dataset.kind+'"]',picker);
        group(section,item.dataset.root);query.value='';search();
        category.dispatchEvent(new Event('change',{bubbles:true}));
      }
      function search(){
        const text=query.value.trim().toLocaleLowerCase();results.replaceChildren();
        $$('.cat-section',picker).forEach(el=>el.classList.toggle('hidden',!!text||el.dataset.catKind!==categoryKind));
        if(text){
          $$('.cat-group .cat-item',picker).filter(el=>el.dataset.kind===categoryKind&&el.dataset.path.toLocaleLowerCase().includes(text)).forEach(el=>results.append(el.cloneNode(true)));
        }
        results.classList.toggle('hidden',!text||!results.children.length);
        $('#category-search-empty').classList.toggle('hidden',!text||!!results.children.length);
      }
      picker.addEventListener('click',event=>{
        const parent=event.target.closest('.cat-parent'),item=event.target.closest('.cat-item');
        if(parent)group(parent.closest('.cat-section'),parent.dataset.root);
        if(item)choose(item);
      });
      clear?.addEventListener('click',()=>{
        selectCategory('','未选择');
        query.value='';search();query.focus();
        category.dispatchEvent(new Event('change',{bubbles:true}));
      });
      query.addEventListener('input',search);
      $$('[data-type]',form).forEach(btn=>btn.addEventListener('click',()=>{
        if(categoryType===btn.dataset.type){search();return;}
        categoryType=btn.dataset.type;
        const kind=['income','interest'].includes(btn.dataset.type)?'income':'expense';categoryKind=kind;
        $$('optgroup',category).forEach(el=>{el.disabled=false;el.hidden=el.dataset.kind!==kind;});
        const selectedKind=category.selectedOptions[0]?.closest('optgroup')?.dataset.kind;
        if(!category.value||(selectedKind&&selectedKind!==kind))selectCategory('','未选择');
        query.value='';search();
      }));
    }

    // 分账行
    const splitWrap = $('#split-rows');
    const addSplit = $('#add-split');
    function bindSplitRow(row) {
      const del = $('.del-split', row);
      if (del) del.addEventListener('click', () => row.remove());
    }
    $$('.split-row', splitWrap).forEach(bindSplitRow);
    if (addSplit && splitWrap) {
      addSplit.addEventListener('click', (e) => {
        e.preventDefault();
        const row = document.createElement('div');
        row.className = 'row split-row mb8';
        row.innerHTML = '<input type="text" name="split_name" placeholder="成员" style="flex:1">' +
          '<input type="text" name="split_amount" placeholder="金额" inputmode="decimal" style="flex:1">' +
          '<button type="button" class="btn btn-sm btn-ghost del-split">✕</button>';
        splitWrap.appendChild(row);
        bindSplitRow(row);
      });
    }

    // 一键均摊
    const avgBtn = $('#split-average');
    if (avgBtn) {
      avgBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const total = Math.round(parseFloat(($('#f-amount') || {}).value || 0) * 100);
        const rows = $$('.split-row', splitWrap);
        if (!rows.length || !total) return toast('请先填写金额并添加成员', 'warn');
        const per = Math.floor(total / rows.length);
        let rest = total - per * rows.length;
        rows.forEach((r) => {
          const inp = $('input[name="split_amount"]', r);
          if (inp) { const v = per + (rest > 0 ? 1 : 0); if (rest > 0) rest--; inp.value = (v / 100).toFixed(2); }
        });
      });
    }

    // 金额输入：只允许数字
    const amt = $('#f-amount');
    if (amt) {
      amt.addEventListener('input', () => { amt.value = amt.value.replace(/[^\d.]/g, ''); });
      if (!amt.value) setTimeout(() => amt.focus(), 120);
    }

    // 提交防重复
    form.addEventListener('submit', () => {
      const btn = $('#submit-btn');
      if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    });
  }

  /* ============================ AI 截图记账 ============================ */
  function initAiPage() {
    const zone = $('#ai-dropzone');
    if (!zone) return;

    const input = $('#ai-file');
    const thumbs = $('#ai-thumbs');
    const state = { images: [] }; // {dataUrl, name}
    let lastScanIds = [];

    function renderThumbs() {
      thumbs.innerHTML = state.images.map((img, i) =>
        '<div class="thumb"><img src="' + img.dataUrl + '" alt=""><button type="button" data-i="' + i + '">✕</button></div>'
      ).join('');
      $$('button[data-i]', thumbs).forEach((b) => b.addEventListener('click', () => {
        state.images.splice(Number(b.dataset.i), 1);
        renderThumbs();
      }));
      const btn = $('#ai-scan-btn');
      if (btn) btn.disabled = state.images.length === 0 && !($('#ai-text') || {}).value.trim();
    }

    async function addFiles(files) {
      for (const f of Array.prototype.slice.call(files)) {
        if (!/^image\//.test(f.type)) { toast('只支持图片文件：' + f.name, 'warn'); continue; }
        if (f.size > 8 * 1024 * 1024) { toast('图片请小于 8MB：' + f.name, 'warn'); continue; }
        if (state.images.length >= 6) { toast('一次最多 6 张截图', 'warn'); break; }
        try { state.images.push({ dataUrl: await fileToDataUrl(f), name: f.name }); } catch (e) { toast(e.message, 'error'); }
      }
      renderThumbs();
    }

    zone.addEventListener('click', () => input && input.click());
    if (input) input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('dragover'); }));
    zone.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files); });

    // 支持直接 Ctrl+V 粘贴截图
    document.addEventListener('paste', (e) => {
      if (!e.clipboardData) return;
      const items = Array.prototype.slice.call(e.clipboardData.items || []);
      const files = items.filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
      if (files.length) { addFiles(files); toast('已粘贴 ' + files.length + ' 张截图'); }
    });

    const textEl = $('#ai-text');
    if (textEl) textEl.addEventListener('input', renderThumbs);

    const scanBtn = $('#ai-scan-btn');
    const resultBox = $('#ai-result');

    if (scanBtn) {
      scanBtn.addEventListener('click', async () => {
        const text = (textEl && textEl.value.trim()) || '';
        if (!state.images.length && !text) return toast('请上传截图或输入账单文字', 'warn');
        scanBtn.disabled = true;
        const oldLabel = scanBtn.textContent;
        scanBtn.textContent = '识别中…';
        resultBox.innerHTML = '<div class="card"><div class="row"><span class="muted">AI 正在识别账单，请稍候…</span></div></div>';
        try {
          const data = await postJson('/api/ai/scan', { images: state.images, text });
          if (!data.ok) throw new Error(data.error || '识别失败');
          lastScanIds = (data.images || []).map((i) => i.id);
          renderDrafts(data);
        } catch (e) {
          resultBox.innerHTML = '<div class="flash error">识别失败：' + esc(e.message) + '</div>';
        } finally {
          scanBtn.disabled = false;
          scanBtn.textContent = oldLabel;
        }
      });
    }

    function renderDrafts(data) {
      // 归属人候选（P11）：接口下发 family，存全局供 datalist 用（不覆盖已存值）
      if (Array.isArray(data.family)) {
        window.__AI_FAMILY__ = Array.from(new Set([].concat(window.__AI_FAMILY__ || [], data.family)));
      }
      const engines = { llm: 'AI 视觉模型', rule: '内置规则引擎' };
      let html = '';
      html += '<div class="row between mb12"><h2>识别结果（' + data.items.length + ' 笔）</h2>' +
        '<span class="chip primary">' + esc(engines[data.engine] || data.engine) + (data.model ? ' · ' + esc(data.model) : '') + '</span></div>';
      (data.warnings || []).forEach((w) => { html += '<div class="flash warn">' + esc(w) + '</div>'; });
      if (!data.items.length) {
        html += '<div class="card"><div class="empty"><span class="big">🤔</span>没有识别出可记账的交易<br><span class="small">可以换个更清晰的截图，或直接手动输入账单文字</span></div></div>';
        resultBox.innerHTML = html;
        return;
      }
      html += '<form id="ai-confirm-form">';
      data.items.forEach((it, i) => {
        const conf = Number(it.confidence) || 0;
        const cls = conf >= 0.8 ? 'high' : conf >= 0.5 ? 'mid' : 'low';
        html += '<div class="draft" data-i="' + i + '">' +
          '<div class="draft-head">' +
            '<span class="chip ' + (it.type === 'income' ? 'income' : 'expense') + '">' + (it.type === 'income' ? '收入' : it.type === 'transfer' ? '转账' : '支出') + '</span>' +
            '<span class="chip">' + esc(it.category_path) + '</span>' +
            '<span class="confidence ' + cls + '">把握 ' + Math.round(conf * 100) + '%</span>' +
            '<span class="spacer"></span>' +
            '<button type="button" class="btn btn-sm btn-ghost draft-del">删除</button>' +
          '</div>' +
          '<div class="draft-grid">' +
            '<div class="field"><label>金额</label><input type="text" inputmode="decimal" class="d-amount" value="' + (it.amount_cents / 100).toFixed(2) + '"></div>' +
            '<div class="field"><label>日期</label><input type="date" class="d-date" value="' + esc(it.txn_date) + '"></div>' +
            '<div class="field"><label>交易时刻（可选）</label><input type="time" step="1" class="d-time" aria-label="交易时刻（可选）" value="' + esc(it.txn_time || '') + '"></div>' +
            '<div class="field d-type-wrap"><label>类型</label><select class="d-type">' +
              ['expense','income','transfer','lend','borrow','repay_receive','repay_pay'].map((t) => '<option value="' + t + '"' + (t === it.type ? ' selected' : '') + '>' + ({expense:'支出',income:'收入',transfer:'转账',lend:'借出',borrow:'借入',repay_receive:'收回借款',repay_pay:'偿还借款'}[t]) + '</option>').join('') +
            '</select></div>' +
            '<div class="field"><label>分类' + (it.category_recommended ? ' <span class="ai-hint">按习惯推荐</span>' : '') + '</label><select class="d-category"></select></div>' +
            '<div class="field"><label>账户' + (it.account_recommended ? ' <span class="ai-hint">按习惯推荐</span>' : '') + '</label><select class="d-account"></select></div>' +
            '<div class="field d-to-wrap"><label>转入账户</label><select class="d-to-account"></select></div>' +
            '<div class="field"><label>商家</label><input type="text" class="d-merchant" value="' + esc(it.merchant || '') + '"></div>' +
            '<div class="field" style="flex:2"><label>备注</label><input type="text" class="d-note" value="' + esc(it.note || '') + '"></div>' +
            '<div class="field"><label>归属人' + (it.owner_recommended ? ' <span class="ai-hint">按习惯推荐</span>' : '') + '</label><input type="text" class="d-owner" list="ai-owner-list-' + i + '" value="' + esc(it.owner_label || '') + '" placeholder="为谁花，可留空"></div>' +
          '</div>' +
          // 一次性大额（P7 修订）：仅服务端判定为大额时才渲染，小额不出现（维护者反馈 2026-10-12）；
          // 未渲染 = 不标记，统计层照常自动判（收集处已空值守卫）
          (it.no_rhythm_suggested
            ? '<div class="row tiny" style="margin-top:8px;align-items:center;gap:8px">' +
              '<label class="check"><input type="checkbox" class="d-lumpy" checked' + (it.type === 'expense' ? '' : ' disabled') + '> 一次性大额</label>' +
              '<span class="ai-hint">按统计预勾（本月大额线 ¥' + ((it.no_rhythm_threshold || 0) / 100).toFixed(2) + '）</span>' +
            '</div>'
            : '') +
          '<datalist id="ai-owner-list-' + i + '">' + (window.__AI_FAMILY__ || []).concat(it.owner_label ? [it.owner_label] : []).filter(function(v, i, a) { return v && a.indexOf(v) === i; }).map(function(n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>',
        '</div>';
      });
      html += '<div class="row mt16"><button type="submit" class="btn btn-primary btn-lg" id="ai-save">确认并保存 ' + data.items.length + ' 笔</button>' +
        '<button type="button" class="btn btn-ghost" id="ai-clear">清空重来</button>' +
        '<span class="muted small" id="ai-save-hint"></span></div></form>';
      resultBox.innerHTML = html;
      // P12：草稿留档，提交时按卡片索引回取「识别时的推荐快照」
      resultBox.__drafts = data.items;

      // 填充下拉
      const cfg = window.__AI_FORM__ || { categories: [], accounts: [] };
      $$('.draft', resultBox).forEach((card) => {
        const it = data.items[Number(card.dataset.i)];
        const catSel = $('.d-category', card);
        const accSel = $('.d-account', card);
        const lumpyEl = $('.d-lumpy', card);
        if (lumpyEl) lumpyEl.addEventListener('change', () => { card._lumpyTouched = true; }); // 用户改过勾选，提交时不再按金额重算
        const kind = it.type === 'income' ? 'income' : 'expense';
        catSel.innerHTML = '<option value="">未分类</option>' + cfg.categories
          .filter((c) => c.kind === kind)
          .map((c) => '<option value="' + c.id + '"' + (Number(c.id) === Number(it.category_id) ? ' selected' : '') + '>' + esc(c.path) + '</option>').join('');
        accSel.innerHTML = '<option value="">未指定</option>' + cfg.accounts
          .map((a) => '<option value="' + a.id + '"' + (Number(a.id) === Number(it.account_id) ? ' selected' : '') + '>' + esc(a.icon + ' ' + a.name+(a.type_label?' · '+a.type_label:'')) + '</option>').join('');
        const toSel=$('.d-to-account',card);toSel.innerHTML='<option value="">请选择转入账户</option>'+cfg.accounts.map(a=>'<option value="'+Number(a.id)+'">'+esc(a.name+(a.type_label?' · '+a.type_label:''))+'</option>').join('');
        function typeFields(){const type=$('.d-type',card).value;
          [accSel,toSel].forEach(sel=>{const selected=sel.value;sel.innerHTML='<option value="">请选择账户</option>'+cfg.accounts.filter(a=>(a.transaction_types||'').split(',').includes(type)).map(a=>'<option value="'+Number(a.id)+'">'+esc(a.icon+' '+a.name+(a.type_label?' · '+a.type_label:''))+'</option>').join('');sel.value=Array.from(sel.options).some(o=>o.value===selected)?selected:'';sel._hlRefresh?.();});
          catSel.closest('.field').classList.toggle('hidden',!['expense','income','fee'].includes(type));toSel.closest('.field').classList.toggle('hidden',type!=='transfer');if(type!=='expense'&&type!=='income')catSel.value='';}
        typeFields();
        // 切换类型时联动分类
        $('.d-type', card).addEventListener('change', (e) => {
          typeFields();
          const k = e.target.value === 'income' ? 'income' : 'expense';
          catSel.innerHTML = '<option value="">未分类</option>' + cfg.categories.filter((c) => c.kind === k)
            .map((c) => '<option value="' + c.id + '">' + esc(c.path) + '</option>').join('');
          if (catSel._hlRefresh) catSel._hlRefresh();
        });
        $('.draft-del', card).addEventListener('click', () => card.remove());
      });
      if (window.hlEnhanceSelects) window.hlEnhanceSelects(resultBox);

      const clearBtn = $('#ai-clear');
      if (clearBtn) clearBtn.addEventListener('click', () => {
        resultBox.innerHTML = '';
        state.images = [];
        thumbs.innerHTML = '';
        if (textEl) textEl.value = '';
      });

      const confirmForm = $('#ai-confirm-form');
      confirmForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const items = $$('.draft', resultBox).map((card) => {
          const d = (resultBox.__drafts || [])[Number(card.dataset.i)] || {};
          const type = $('.d-type', card).value;
          const amountCents = Math.round(parseFloat($('.d-amount', card).value || '0') * 100);
          // 预勾与提交前改金额脱钩：没手动改过勾选时按当前金额重算（¥6000 改 ¥30 不该带着标记入库）
          const lumpyEl = $('.d-lumpy', card);
          if (lumpyEl && !card._lumpyTouched && type === 'expense' && d.no_rhythm_threshold) {
            lumpyEl.checked = amountCents >= d.no_rhythm_threshold;
          }
          return {
            type,
            amount_cents: amountCents,
            txn_date: $('.d-date', card).value,
            txn_time: $('.d-time', card).value || null,
            category_id: $('.d-category', card).value || null,
            account_id: $('.d-account', card).value || null,to_account_id:$('.d-to-account',card).value||null,requires_finance_review:d.requires_finance_review||false,
            merchant: $('.d-merchant', card).value.trim(),
            note: $('.d-note', card).value.trim(),
            owner_label: ($('.d-owner', card).value || '').trim() || null,
            no_rhythm: lumpyEl && lumpyEl.checked ? 1 : 0,
            // P12：识别时的推荐快照（编辑前的原值），服务端据此记习惯负反馈
            rec_snapshot: { category_id: d.category_id, account_id: d.account_id, owner_label: d.owner_label || null, type: d.type },
          };
        }).filter((it) => it.amount_cents > 0);
        if (!items.length) return toast('请至少保留一笔有效金额', 'warn');
        const saveBtn = $('#ai-save');
        saveBtn.disabled = true;
        saveBtn.textContent = '保存中…';
        const res = await postJson('/api/ai/confirm', { items, image_ids: lastScanIds, source: 'ai_screenshot' });
        if (res.ok) {
          toast('已保存 ' + res.created + ' 笔' + (res.errors && res.errors.length ? '，' + res.errors.length + ' 笔失败' : ''), 'success');
          if (res.errors && res.errors.length) $('#ai-save-hint').textContent = res.errors.join('；');
          setTimeout(() => { window.location.href = '/transactions'; }, 800);
        } else {
          toast('保存失败：' + (res.error || (res.errors || []).join('；')), 'error');
          saveBtn.disabled = false;
          saveBtn.textContent = '确认并保存';
        }
      });
    }

    // 文本快速记账
    const quickBtn = $('#ai-text-quick');
    if (quickBtn) {
      quickBtn.addEventListener('click', async () => {
        const text = ($('#ai-quick-text') || {}).value || '';
        if (!text.trim()) return toast('请输入内容', 'warn');
        quickBtn.disabled = true;
        const oldLabel = quickBtn.textContent;
        quickBtn.textContent = '识别中…';
        try {
          const res = await postJson('/api/ai/text', { text });
          if (!res.ok) return toast('识别失败：' + res.error, 'error');
          resultBox.innerHTML = '';
          if (res.mode === 'answer' || res.mode === 'clarify') {
            // 问句走查账（P10 阶段 2 后 /api/ai/text 与悬浮球同分流）：直出回答不建草稿；
            // 警示直接进卡片展示不再 toast，clarify 标注与 m.js 一致
            let h = '<div class="ai-answer">' + esc(res.text || '').replace(/\n/g, '<br>') + '</div>';
            h += `<div class="ai-meta"><span>${esc((res.engine === 'llm' ? 'AI 统计' : '规则统计') + (res.mode === 'clarify' ? '（请补充）' : ''))}</span><span>·</span><a href="/reports">看报表 →</a></div>`;
            if (res.warnings && res.warnings.length) h += `<div class="ai-warn">⚠ ${esc(res.warnings.join('；'))}</div>`;
            resultBox.innerHTML = h;
            return;
          }
          if (!res.items.length) {
            // 空 items 也可能带警示（敏感命中但规则解析不出金额）——不能静默丢
            const extra = res.warnings && res.warnings.length ? '（' + res.warnings.join('；') + '）' : '';
            return toast('没能识别出金额，请换个说法，例如「午饭 35 元 支付宝」' + extra, 'warn');
          }
          const single = res.items[0];
          const url = '/transactions/new?type=' + encodeURIComponent(single.type) +
            '&amount=' + encodeURIComponent((single.amount_cents / 100).toFixed(2)) +
            '&date=' + encodeURIComponent(single.txn_date) +
            (single.txn_time ? '&time=' + encodeURIComponent(single.txn_time) : '') +
            (single.category_id ? '&category_id=' + encodeURIComponent(single.category_id) : '') +
            (single.account_id ? '&account_id=' + encodeURIComponent(single.account_id) : '') +
            '&note=' + encodeURIComponent(single.note || single.merchant || '') + '&from_ai=1';
          if (res.items.length === 1) {
            // 警示（如敏感分流的「未发送至模型服务」）必须跟着跳转走：单笔直接 302 到表单，
            // 留在闪现 toast 里根本看不到——存 sessionStorage 由表单页持久渲染（initAiWarnFlash）
            if (res.warnings && res.warnings.length) {
              try { sessionStorage.setItem('hl_ai_warn', res.warnings.join('；')); } catch { /* 隐私模式存不进就算了 */ }
            }
            window.location.href = url;
            return;
          }
          // 多笔：走草稿确认（renderDrafts 头部自带持久 flash 警示，无需 toast）
          lastScanIds = [];
          renderDrafts({ items: res.items, engine: res.engine, warnings: res.warnings || [], family: res.family });
        } finally {
          // finally 复原：postJson 网络层异常会抛出，缺这层断网时按钮会永久禁用
          quickBtn.disabled = false;
          quickBtn.textContent = oldLabel;
        }
      });
    }

    renderThumbs();
  }

  /* ============================ 账单导入 ============================ */
  function initImportPage() {
    const zone = $('#import-dropzone');
    if (!zone) return;
    const input = $('#import-file');
    const preview = $('#import-preview');
    const state = { token: null };

    async function handle(file) {
      if (!file) return;
      if (file.size > 20 * 1024 * 1024) return toast('文件请小于 20MB', 'warn');
      preview.innerHTML = '<div class="card"><span class="muted">正在解析账单文件…</span></div>';
      try {
        const dataUrl = await fileToDataUrl(file);
        const res = await postJson('/api/import/preview', { dataUrl, fileName: file.name });
        if (!res.ok) throw new Error(res.error);
        state.token = res.token;
        renderPreview(res, file.name);
      } catch (e) {
        preview.innerHTML = '<div class="flash error">解析失败：' + esc(e.message) + '</div>';
      }
    }

    function renderPreview(res, fileName) {
      let html = '<div class="card">';
      html += '<div class="card-head"><h2>解析结果</h2><span class="chip primary">' + esc(res.sourceLabel) + '</span>' +
        '<span class="chip">编码 ' + esc(res.encoding) + '</span><span class="chip">共 ' + res.count + ' 条</span></div>';
      html += '<div class="grid grid-4 mb16">' +
        '<div class="stat"><div class="label">支出合计</div><div class="value amount expense">' + money(res.stat.expense) + '</div></div>' +
        '<div class="stat"><div class="label">收入合计</div><div class="value amount income">' + money(res.stat.income) + '</div></div>' +
        '<div class="stat"><div class="label">转账合计</div><div class="value amount neutral">' + money(res.stat.transfer) + '</div></div>' +
        '<div class="stat"><div class="label">时间范围</div><div class="value tiny" style="font-size:13px">' + esc(res.stat.minDate || '—') + '<br>' + esc(res.stat.maxDate || '—') + '</div></div>' +
      '</div>';
      if (res.skipped) html += '<div class="notice mb12">已自动跳过 ' + res.skipped + ' 条（交易关闭 / 已退款 / 失败）不参与导入的记录。</div>';
      html += '<div class="row mb12"><label class="check"><input type="checkbox" id="imp-auto-acc" checked> 自动创建缺失的支付账户</label>' +
        '<span class="spacer"></span>' +
        '<button class="btn btn-primary" id="imp-commit">确认导入 ' + res.count + ' 条</button></div>';
      html += '</div>';

      if(res.invalidCount)html+='<div class="notice warn">'+Number(res.invalidCount)+' 条数据无效（日期/时刻/币种或汇率异常），确认导入时会逐行拒绝，请先核对。</div>';
      const fmtImportAmt = (r) => {
        const cur = r.currency || res.ledgerCurrency || 'CNY';
        const baseCur = res.ledgerCurrency || 'CNY';
        if (cur !== baseCur) {
          const orig = esc(cur) + ' ' + (Number(r.amount_cents || 0) / 100).toFixed(2);
          return r.import_error ? orig : orig + '<div class="tiny muted">≈ ' + money(r.amount_base_cents) + '</div>';
        }
        return money(r.amount_cents);
      };
      if (res.neutralCount) {
        html += '<div class="card">';
        html += '<div class="card-head"><h2>「不计收支」记录</h2><span class="chip">' + res.neutralCount + ' 条</span></div>';
        html += '<div class="notice mb12">提现、充值、零钱通转出等记录属于<b>账户之间搬钱</b>，导入后会记成转账、不计入收支统计。' +
          '默认不导入，若你的账户余额需要与账单对齐，可勾选下方选项一并导入。</div>';
        html += '<div class="row mb12"><label class="check"><input type="checkbox" id="imp-include-neutral"> 一并导入这 ' + res.neutralCount + ' 条「不计收支」记录（记作账户间转账）</label></div>';
        html += '<div class="scroll-x"><table class="table responsive"><thead><tr><th>日期</th><th class="num">金额</th><th>说明</th><th>账户</th></tr></thead><tbody>';
        res.neutralSample.forEach((r) => {
          html += '<tr><td class="nowrap">' + esc(r.txn_date) + ' ' + esc(r.txn_time || '（未提供时刻）') + '</td>' +
            '<td class="num amount neutral">' + fmtImportAmt(r) + '</td>' +
            '<td>' + esc(r.merchant || r.note || '—') + (r.import_error?'<div class="flash error">'+esc(r.import_error)+'</div>':'') + '</td>' +
            '<td class="small muted">' + esc(r.guess_account || '—') + '</td></tr>';
        });
        html += '</tbody></table></div>';
        if (res.neutralCount > res.neutralSample.length) {
          html += '<p class="small muted mt8">仅预览前 ' + res.neutralSample.length + ' 条，导入时会包含全部 ' + res.neutralCount + ' 条。</p>';
        }
        html += '</div>';
      }

      html += '<div class="card">';
      html += '<div class="card-head"><h2>将导入的明细</h2></div>';
      html += '<div class="scroll-x"><table class="table responsive"><thead><tr><th>日期</th><th>类型</th><th class="num">金额</th><th>商家/说明</th><th>建议分类</th><th>账户</th></tr></thead><tbody>';
      res.sample.slice(0, 60).forEach((r) => {
        html += '<tr><td class="nowrap">' + esc(r.txn_date) + ' ' + esc(r.txn_time || '（未提供时刻）') + '</td>' +
          '<td><span class="chip ' + (r.type === 'income' ? 'income' : r.type === 'transfer' ? '' : 'expense') + '">' + esc(r.type_label) + '</span></td>' +
          '<td class="num amount ' + (r.type === 'income' ? 'income' : 'expense') + '">' + fmtImportAmt(r) + '</td>' +
          '<td>' + esc(r.merchant || r.note || '—') + (r.import_error?'<div class="flash error">'+esc(r.import_error)+'</div>':'') + '</td>' +
          '<td class="small muted">' + esc(r.guess_category || '—') + '</td>' +
          '<td class="small muted">' + esc(r.guess_account || '—') + '</td></tr>';
      });
      html += '</tbody></table></div>';
      if (res.count > 60) html += '<p class="small muted mt8">仅预览前 60 条，导入时会包含全部 ' + res.count + ' 条。</p>';
      html += '</div>';
      preview.innerHTML = html;

      const neutralBox = $('#imp-include-neutral');
      if (neutralBox) {
        neutralBox.addEventListener('change', () => {
          const btn = $('#imp-commit');
          if (btn) btn.textContent = '确认导入 ' + (res.count + (neutralBox.checked ? res.neutralCount : 0)) + ' 条';
        });
      }

      $('#imp-commit').addEventListener('click', async () => {
        const btn = $('#imp-commit');
        btn.disabled = true; btn.textContent = '导入中…';
        const r = await postJson('/api/import/commit', {
          token: state.token,
          auto_create_account: $('#imp-auto-acc').checked,
          default_account_id:$('#imp-default-account').value||null,
          include_neutral: !!($('#imp-include-neutral') && $('#imp-include-neutral').checked),
        });
        if (r.ok) {
          toast('成功导入 ' + r.imported + ' 条，跳过重复 ' + r.skipped + ' 条'+(r.failed?'，失败 '+r.failed+' 条，请查看导入历史说明':''),r.failed?'warn':'success');
          setTimeout(() => { window.location.href = '/transactions'; }, 900);
        } else {
          toast('导入失败：' + r.error, 'error');
          btn.disabled = false; btn.textContent = '重试导入';
        }
      });
    }

    zone.addEventListener('click', () => input && input.click());
    if (input) input.addEventListener('change', () => { handle(input.files[0]); input.value = ''; });
    ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('dragover'); }));
    zone.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files[0]) handle(e.dataTransfer.files[0]); });
  }

  /* ============================ AI 设置测试 ============================ */
  function initSettings() {
    const testBtn = $('#ai-test-btn');
    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        const out = $('#ai-test-result');
        testBtn.disabled = true;
        out.textContent = '正在测试连接…';
        out.className = 'notice info mt8';
        const res = await postJson('/api/ai/test', {
          base_url: ($('#ai-base-url') || {}).value,
          model: ($('#ai-model') || {}).value,
          api_key: ($('#ai-api-key') || {}).value,
        });
        testBtn.disabled = false;
        if (res.ok) { out.className = 'notice mt8'; out.textContent = '✅ 连接成功：' + (res.raw || ''); }
        else { out.className = 'notice warn mt8'; out.textContent = '❌ 连接失败：' + res.error; }
      });
    }

    /* 获取可用模型：读 /models → 下拉选择 → 联动「模型支持图片（视觉）」勾选 */
    const modelsBtn = $('#ai-models-btn');
    if (modelsBtn) {
      const sel = $('#ai-model-select');
      const modelInput = $('#ai-model');
      const out = $('#ai-models-result');
      const visionBox = $('input[name="ai.vision"]');

      modelsBtn.addEventListener('click', async () => {
        modelsBtn.disabled = true;
        out.className = 'notice info mt8';
        out.textContent = '正在读取该接口的模型列表…';
        const res = await postJson('/api/ai/models', {
          base_url: ($('#ai-base-url') || {}).value,
          api_key: ($('#ai-api-key') || {}).value,
        });
        modelsBtn.disabled = false;
        if (!res.ok) { out.className = 'notice warn mt8'; out.textContent = '❌ ' + res.error; return; }
        if (!res.models || !res.models.length) {
          out.className = 'notice warn mt8';
          out.textContent = '该接口没有返回任何模型，请手动填写模型名';
          return;
        }
        sel.textContent = '';
        const ph = document.createElement('option');
        ph.value = '';
        ph.textContent = '— 选择模型（共 ' + res.models.length + ' 个）—';
        sel.appendChild(ph);
        res.models.forEach((m) => {
          const o = document.createElement('option');
          o.value = m.id;
          o.textContent = m.id + (m.vision === true ? '  ✅ 可读图' : (m.vision === false ? '  （非对话模型）' : ''));
          if (m.vision === true) o.dataset.vision = '1';
          else if (m.vision === false) o.dataset.vision = '0';
          sel.appendChild(o);
        });
        sel.classList.remove('hidden');
        if (modelInput.value && res.models.some((m) => m.id === modelInput.value)) sel.value = modelInput.value;
        if (sel._hlRefresh) sel._hlRefresh(); // 动态填充后同步 hl-select 触发器标签
        out.className = 'notice mt8';
        out.textContent = '✅ 读到 ' + res.models.length + ' 个模型，请在下拉框中选择要用的那个';
      });

      sel.addEventListener('change', () => {
        const opt = sel.options[sel.selectedIndex];
        if (!opt || !opt.value) return;
        modelInput.value = opt.value;
        const v = opt.dataset.vision;
        let note = '（无法自动判断是否支持图片，请按模型说明勾选）';
        if (visionBox) {
          if (v === '1') { visionBox.checked = true; note = '（疑似支持图片，已自动勾选视觉）'; }
          else if (v === '0') { visionBox.checked = false; note = '（非对话/视觉模型，已取消视觉勾选）'; }
        }
        out.className = 'notice mt8';
        out.textContent = '已填入模型：' + opt.value + note + '。别忘了点「保存配置」生效。';
      });
    }
    // 恢复备份
    const restoreInput = $('#restore-file');
    if (restoreInput) {
      const pickBtn = $('#restore-pick');
      const nameEl = $('#restore-file-name');
      if (pickBtn) pickBtn.addEventListener('click', () => restoreInput.click());
      restoreInput.addEventListener('change', async () => {
        const f = restoreInput.files[0];
        if (nameEl) nameEl.textContent = f ? f.name : '未选择任何文件';
        if (!f) return;
        const okGo = await hlConfirm('确定要用该备份覆盖当前数据吗？\n当前数据会自动先备份一份，恢复完成后需重新登录。', { danger: true, okText: '覆盖恢复', title: '恢复备份' });
        if (!okGo) { restoreInput.value = ''; return; }
        const dataUrl = await fileToDataUrl(f);
        const res = await postJson('/backup/restore', { dataUrl });
        toast(res.ok ? (res.message || '恢复完成') : '失败：' + (res.error || '未知错误'), res.ok ? 'success' : 'error');
        restoreInput.value = '';
        if (nameEl) nameEl.textContent = '未选择任何文件';
        // 恢复替换了整个数据库（含 sessions 表），需要重新登录
        setTimeout(() => { window.location.href = '/login'; }, 1800);
      });
    }
  }

  /* ============================ 批量选择 ============================ */
  // 单笔删除后也要刷新批量条状态，通过闭包里的 refreshBulk 互通
  let refreshBulk = null;
  function initBulk() {
    const master = $('#bulk-all');
    const boxes = $$('.bulk-item');
    if (!master || !boxes.length) return;
    const bar = $('#bulk-bar');
    master.addEventListener('change', () => {
      boxes.forEach((b) => { b.checked = master.checked; });
      update();
    });
    // 「全选本日」：勾选该日期组内的全部交易
    $$('.bulk-all-day').forEach((dayBox) => {
      dayBox.addEventListener('change', () => {
        const day = dayBox.closest('.txn-day');
        if (!day) return;
        $$('.bulk-item', day).forEach((b) => { b.checked = dayBox.checked; });
        update();
      });
    });
    boxes.forEach((b) => b.addEventListener('change', update));
    function update() {
      const liveBoxes = $$('.bulk-item'); // 行可能被单笔删除移除，实时收集
      const n = liveBoxes.filter((b) => b.checked).length;
      if (bar) {
        bar.classList.toggle('hidden', n === 0);
        const cnt = $('#bulk-count');
        if (cnt) cnt.textContent = n;
      }
      master.indeterminate = n > 0 && n < liveBoxes.length;
      master.checked = n === liveBoxes.length && n > 0;
    }
    refreshBulk = update;
  }

  /* ============================ 确认危险操作 ============================ */
  function initConfirm() {
    const advanceEditor = $('#txn-form[data-advance-edit]');
    const editValues = () => JSON.stringify([...new FormData(advanceEditor)]);
    const saved = advanceEditor ? editValues() : null;
    $$('form[data-confirm],#advance-recovery-form').forEach((f) => {
      f.addEventListener('submit', (e) => {
        if (f._confirmPass) { f._confirmPass = false; return; }
        let msg = e.submitter?.dataset.confirm || f.dataset.confirm || (f.hasAttribute('data-confirm')?'确定执行该操作？':'');
        if (f.id === 'advance-recovery-form' && advanceEditor && editValues() !== saved) {
          msg = '当前账单有未保存的修改。继续回款操作将放弃这些修改。'+(msg||'继续操作？');
        }
        if (!msg) return;
        e.preventDefault();
        const danger = /删除|清空|吊销|重置|⚠️|覆盖/.test(msg);
        hlConfirm(msg, { danger }).then((ok) => {
          if (!ok) return;
          f._confirmPass = true;
          if (e.submitter) f.requestSubmit(e.submitter); else f.requestSubmit();
        });
      });
    });
  }

  /* ============================ 图片灯箱 ============================ */
  function initLightbox() {
    const imgs = $$('[data-zoom]');
    if (!imgs.length) return;
    imgs.forEach((img) => img.addEventListener('click', () => openZoom(img.dataset.zoom || img.src)));
  }

  /** 大图查看（列表附件与详情弹窗共用） */
  function openZoom(src) {
    const mask = document.createElement('div');
    mask.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:300;display:grid;place-items:center;cursor:zoom-out;padding:20px';
    const big = document.createElement('img');
    big.src = src;
    big.style.cssText = 'max-width:96vw;max-height:92vh;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.5)';
    mask.appendChild(big);
    mask.addEventListener('click', () => mask.remove());
    document.body.appendChild(mask);
  }

  /* ============================ 交易详情弹窗（点列表行） ============================ */
  const TXN_SOURCE_LABEL = { manual: '手动', ai_screenshot: 'AI 截图', ai_text: 'AI 文本', import: '导入', recurring: '定期记账', subscription: '订阅', goal: '储蓄存入', goal_withdraw: '储蓄取出', finance: '金融还款', advance: '部分代垫', advance_collection: '代垫回收', investment: '投资交易', investment_pnl: '投资日盈亏' };
  const fmtCents = (c) => (Number(c) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  let detailVersion = 0;
  let activeDetail = null;
  const inspectorMedia = window.matchMedia('(min-width: 1200px)');
  inspectorMedia.addEventListener('change', (e) => {
    if (!e.matches && activeDetail && activeDetail.inline) activeDetail.close();
  });
  function showTxnDetail(id) {
    const version = ++detailVersion;
    const origin = document.activeElement;
    if (activeDetail) activeDetail.close(false);
    fetch('/transactions/' + id + '/json', { headers: { Accept: 'application/json' } })
      .then((r) => r.json())
      .then((data) => {
        if (version !== detailVersion) return;
        if (!data.ok) return toast(data.error || '加载失败', 'error');
        const t = data.txn;
        const selectedRow = document.querySelector('.txn[data-txn-id="' + t.id + '"]');
        const unifiedAdvance = selectedRow?.hasAttribute('data-advance-main');
        const rows = [];
        const kv = (k, v) => rows.push('<div class="kv"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>');
        kv('交易时间', esc(t.txn_date) + ' ' + esc(t.txn_time_label || '（未提供时刻）'));
        kv('交易类型', esc(t.type_label));
        if (t.advance) {
          kv('付款总额', fmtCents(t.advance.total_cents));
          kv('自用 / 代垫', fmtCents(t.advance.personal_cents)+' / '+fmtCents(t.advance.advance_cents));
          if (unifiedAdvance) {
            kv('代垫对象', esc(t.advance.person));
            kv('回款状态', t.advance.remaining_cents===0?'已收齐':(t.advance.received_cents?'部分收回 · ':'')+'待收 '+fmtCents(t.advance.remaining_cents));
          } else {
            kv('代垫与回收','<a class="btn btn-sm" href="/advances/'+Number(t.advance.id)+'">管理 '+esc(t.advance.person)+' 的代垫</a>');
          }
        }
        if(t.advance_collection){kv('实际到账',fmtCents(t.advance_collection.total_cents));kv('回本 / 凑整收入',fmtCents(t.advance_collection.principal_cents)+' / '+fmtCents(t.advance_collection.excess_cents));kv('代垫回款','<a class="btn btn-sm" href="/advances/'+Number(t.advance_collection.advance_id)+'">查看代垫与回收</a>');}
        if (t.has_category) kv('分类', esc(t.category_path || '—'));
        if(t.debt_id)kv('借钱台账','<a href="/debts/'+Number(t.debt_id)+'">查看借钱条目 #'+Number(t.debt_id)+'</a>');
        (t.finance_payments||[]).forEach(p=>kv('关联付款','<a href="/finance/payments/'+Number(p.id)+'">付款 #'+Number(p.id)+(p.deleted_at?'（已撤销）':'')+'</a>'));
        (t.credit_statements||[]).forEach(s=>kv('信用卡账单','<a href="/finance/statements/'+Number(s.id)+'">'+esc(s.closing_date)+'</a>'));
        kv('账户', (t.type === 'transfer' || t.type === 'invest_buy' || t.type === 'invest_sell')
          ? esc((t.account_name || '—') + (t.account_type_label?' · '+t.account_type_label:'') + ' → ' + (t.to_account_name || '—') + (t.to_account_type_label?' · '+t.to_account_type_label:''))
          : esc((t.account_name || '未指定账户')+(t.account_type_label?' · '+t.account_type_label:'')));
        if (t.member_name) kv('成员', esc(t.member_name));
        if (t.merchant) kv('商家', esc(t.merchant));
        if (t.note) kv('备注', esc(t.note));
        if (t.tag_names) kv('标签', t.tag_names.split(/\s+/).filter(Boolean).map((s) => '<span class="tag-pill">' + esc(s) + '</span>').join(' '));
        const ledgerCurrency = data.base_currency || 'CNY';
        const fmtOrig = (cents) => t.currency !== ledgerCurrency ? fmtCents(cents) + ' ' + esc(t.currency) : fmtCents(cents);
        if (t.currency !== ledgerCurrency) kv('原币金额', fmtCents(t.amount_cents) + ' ' + esc(t.currency) + ' × ' + (Number(t.rate) || 1) + ' ≈ ' + fmtCents(t.amount_base_cents) + ' ' + esc(ledgerCurrency));
        if (t.is_reimbursable) kv('报销', t.reimbursed_at ? '已报销（' + esc(t.reimbursed_at) + '）' : '待报销');
        if (t.refunds && t.refunds.length) {
          kv('退款状态', t.refundable_cents === 0
            ? '<span class="chip income">已全额退款</span> ' + fmtOrig(t.refunded_cents)
            : '<span class="chip warn">部分退款</span> 已退 ' + fmtOrig(t.refunded_cents) + ' · 剩余 ' + fmtOrig(t.refundable_cents));
        }
        if (t.refund_of) {
          kv('对应原支出', t.refund_of.deleted_at
            ? '原支出 #' + Number(t.refund_of.id) + '（已删除）'
            : '<button type="button" class="btn btn-sm" data-open-txn="' + Number(t.refund_of.id) + '">' + esc(t.refund_of.txn_date) + ' ' + esc(t.refund_of.merchant || '原支出') + ' (' + fmtOrig(t.refund_of.amount_cents) + ')</button>');
        }
        kv('状态', t.status === 'pending' ? '待确认' : '已确认');
        kv('来源', TXN_SOURCE_LABEL[t.source] || esc(t.source || '—'));
        kv('录入时间', esc(String(t.created_at || '').replace('T', ' ').slice(0, 16)));

        const signCls = t.type === 'invest_pnl' ? (Number(t.amount_cents) > 0 ? 'income' : (Number(t.amount_cents) < 0 ? 'expense' : 'neutral')) : (t.type === 'adjust' ? 'neutral' : (t.is_income ? 'income' : (t.is_expense ? 'expense' : 'neutral')));
        const sign = t.type === 'invest_pnl' ? (Number(t.amount_cents) > 0 ? '+' : '') : (t.type === 'adjust' ? '' : (t.is_income ? '+' : (t.is_expense ? '−' : '')));
        const atts = (data.attachments || []).map((a) =>
          '<figure><img data-zoom src="' + esc(a.url) + '" alt="' + esc(a.file_name) + '" loading="lazy"></figure>'
        ).join('');

        // 写权限：区分账本写权限与单条记录是否允许普通编辑/删除（代垫回款及附属分项须走「管理代垫」）
        const canWrite = data.can_write !== undefined ? !!data.can_write : !!selectedRow?.querySelector('[data-del-txn]');
        const isAdvanceManaged = Boolean(t.advance_collection || (t.advance && Number(t.id) !== Number(t.advance.primary_transaction_id)));
        const canDirectEdit = canWrite && !isAdvanceManaged;
        const canRefund = canDirectEdit && !!t.can_refund;
        const hasRefundHistory = Array.isArray(t.refunds) && t.refunds.length > 0;
        const showRefundModule = canRefund || hasRefundHistory;
        const refundAccounts = Array.isArray(data.refund_accounts) ? data.refund_accounts : [];
        const refundAmtPlain = (Number(t.refundable_cents || 0) / 100).toFixed(2);
        const refundAmtLabel = t.currency !== ledgerCurrency
          ? (refundAmtPlain + ' ' + t.currency)
          : fmtCents(t.refundable_cents);

        const buildRefundInner = () => {
          const statusChip = t.refundable_cents === 0
            ? '<span class="chip income">已全额退款</span>'
            : (t.refunded_cents > 0
              ? '<span class="chip warn">剩余可退 ' + fmtOrig(t.refundable_cents) + '</span>'
              : '<span class="chip">可退 ' + fmtOrig(t.refundable_cents) + '</span>');
          const formHtml = canRefund ? (
            '<form class="txn-refund-form" data-refund-form>' +
              '<div class="field">' +
                '<label for="txn-refund-amount"><span>退款金额（' + esc(t.currency) + '）</span>' +
                  '<button type="button" class="btn btn-sm" data-refund-fill>' + (t.refunded_cents ? '填入余款' : '全额') + '</button></label>' +
                '<input id="txn-refund-amount" type="text" name="amount" inputmode="decimal" value="' + esc(refundAmtPlain) + '" placeholder="支持部分或全额退款" required autocomplete="off">' +
              '</div>' +
              '<div class="txn-refund-datetime">' +
                '<div class="field"><label for="txn-refund-date">退款日期</label>' +
                  '<input id="txn-refund-date" type="date" name="txn_date" value="' + esc(data.today || '') + '" required></div>' +
                '<div class="field"><label for="txn-refund-time">退款时刻（可选）</label>' +
                  '<input id="txn-refund-time" type="time" name="txn_time" step="1" value=""></div>' +
              '</div>' +
              '<div class="txn-refund-clock-tools">' +
                '<button type="button" class="btn btn-sm" data-refund-now>此刻</button>' +
                '<button type="button" class="btn btn-sm" data-refund-clear-time>时刻留空</button>' +
              '</div>' +
              '<div class="field"><label for="txn-refund-account">退款渠道 / 入账账户</label><select id="txn-refund-account" name="account_id" data-native>' +
                refundAccounts.map((a) =>
                  '<option value="' + Number(a.id) + '"' + (Number(a.id) === Number(t.account_id) ? ' selected' : '') + '>' +
                  esc((a.icon ? a.icon + ' ' : '') + a.name + (a.type_label ? ' · ' + a.type_label : '')) + '</option>'
                ).join('') +
              '</select></div>' +
              (t.currency !== ledgerCurrency
                ? '<div class="field"><label for="txn-refund-settle">实际入账金额（' + esc(ledgerCurrency) + '，选填）</label><input id="txn-refund-settle" type="text" name="settlement_amount" inputmode="decimal" placeholder="留空按参考汇率折算" autocomplete="off"></div>'
                : '') +
              '<div class="field"><label for="txn-refund-note">退款备注（选填）</label><input id="txn-refund-note" type="text" name="note" maxlength="300" placeholder="留空自动生成退款备注"></div>' +
              '<div class="txn-refund-actions">' +
                '<button type="button" class="btn" data-act="refund">' + (t.refunded_cents ? '一键退还余款' : '一键全额退款') + '</button>' +
                '<button type="submit" class="btn btn-primary">确认退款</button>' +
              '</div>' +
            '</form>'
          ) : '';
          const historyHtml = hasRefundHistory ? (
            '<div class="txn-refund-history' + (canRefund ? '' : ' is-only') + '">' +
              '<h3>已退记录（' + t.refunds.length + ' 笔 · 共 ' + fmtOrig(t.refunded_cents) + '）</h3>' +
              t.refunds.map((rf) =>
                '<div class="txn-refund-item">' +
                  '<div class="txn-refund-item-meta">' +
                    '<div class="amount income">+' + fmtOrig(rf.amount_cents) + '</div>' +
                    '<div class="tiny muted">' + esc(rf.txn_date) + (rf.txn_time ? ' ' + esc(rf.txn_time) : '') + ' · ' + esc(rf.account_name || '原账户') + '</div>' +
                  '</div>' +
                  '<div class="txn-refund-item-actions">' +
                    '<button type="button" class="btn btn-sm" data-open-txn="' + Number(rf.id) + '">查看</button>' +
                    (canDirectEdit ? '<button type="button" class="btn btn-sm btn-danger" data-del-refund="' + Number(rf.id) + '">撤销</button>' : '') +
                  '</div>' +
                '</div>'
              ).join('') +
            '</div>'
          ) : '';
          return '<div class="txn-refund-head"><h2>退款</h2>' + statusChip + '</div>' + formHtml + historyHtml;
        };

        const inspector = $('#txnInspector');
        const refundSlot = $('#txnRefundSlot');
        const inline = !!inspector && inspectorMedia.matches;
        const externalRefundCard = inline && !!refundSlot;
        const placeholder = $('#txnInspectorEmpty');
        const mask = document.createElement('div');
        mask.className = inline ? 'inspector-detail' : 'modal-mask';
          const catIconRaw = t.category_icon || t.type_icon || '';
          const catIconRendered = /^svg:[a-z0-9-]+$/.test(catIconRaw)
            ? '<span class="cat-ico-inline" style="color:' + esc(t.category_color || 'currentColor') + '"><svg class="cat-svg-icon" aria-hidden="true"><use href="#c-' + catIconRaw.slice(4) + '"></use></svg></span>'
            : esc(catIconRaw);
          mask.innerHTML =
          '<div class="modal txn-detail" ' + (inline ? 'role="region" aria-label="账单详情"' : 'role="dialog" aria-modal="true" aria-label="账单详情"') + '>' +
            '<div class="modal-title">' + catIconRendered + ' ' + esc(t.type === 'transfer' ? '转账' : (t.category_name || t.type_label)) + '</div>' +
            '<div class="txn-detail-amt amount ' + signCls + '">' + sign + fmtCents(t.advance?.total_cents??(t.advance_collection?.role==='principal'?t.advance_collection.total_cents:t.amount_cents)) + (t.currency !== 'CNY' ? ' <span class="tiny muted">' + esc(t.currency) + '</span>' : '') + '</div>' +
            '<div class="modal-body">' + rows.join('') +
              (atts ? '<div class="txn-detail-att tiny muted">附件（点击放大）</div><div class="gallery txn-detail-gallery">' + atts + '</div>' : '') +
              (!externalRefundCard && showRefundModule ? '<section class="txn-refund-section" aria-label="退款">' + buildRefundInner() + '</section>' : '') +
            '</div>' +
            '<div class="modal-actions">' +
              (canDirectEdit ? '<button type="button" class="btn btn-danger" data-act="del">删除</button>' : '') +
              '<button type="button" class="btn" data-act="close">关闭</button>' +
              (canDirectEdit ? '<a class="btn btn-primary" href="/transactions/' + t.id + '/edit?back=' + encodeURIComponent(location.pathname+location.search) + '">编辑</a>' : t.advance||t.advance_collection ? '<a class="btn btn-primary" href="/advances/'+Number(t.advance?.id||t.advance_collection.advance_id)+'">'+(unifiedAdvance?'查看代垫详情':'管理代垫')+'</a>' : '') +
            '</div>' +
          '</div>';
        let refundCardEl = null;
        if (externalRefundCard) {
          if (showRefundModule) {
            refundCardEl = document.createElement('section');
            refundCardEl.className = 'card txn-refund-card';
            refundCardEl.setAttribute('role', 'region');
            refundCardEl.setAttribute('aria-label', '退款');
            refundCardEl.innerHTML = buildRefundInner();
            refundSlot.replaceChildren(refundCardEl);
          } else {
            refundSlot.replaceChildren();
          }
        }
        if (inline) {
          inspector.replaceChildren(mask);
          if (placeholder) placeholder.hidden = true;
          if (selectedRow) selectedRow.classList.add('is-selected');
          const region = $('.txn-detail', mask); region.tabIndex = -1; region.focus({ preventScroll: true });
        } else document.body.appendChild(mask);
        const releaseFocus = inline ? () => { if (origin && origin.isConnected) origin.focus({ preventScroll: true }); } : containFocus($('.modal', mask));
        const onKey = (e) => {
          const inDetail = mask.contains(e.target) || (refundCardEl && refundCardEl.contains(e.target));
          if (e.key === 'Escape' && (inline ? !$('.modal-mask') && inDetail : topDialog(mask))) close();
        };
        const close = (restore = true) => {
          mask.remove();
          if (refundCardEl) refundCardEl.remove();
          document.removeEventListener('keydown', onKey);
          if (inline && placeholder) placeholder.hidden = false;
          if (selectedRow) selectedRow.classList.remove('is-selected');
          if (activeDetail && activeDetail.close === close) activeDetail = null;
          if (restore) releaseFocus();
        };
        activeDetail = { close, inline };

        const bindRefundRoot = (rootEl) => {
          if (!rootEl) return;
          let explicitUnknownTime = false;
          const refundForm = $('[data-refund-form]', rootEl);
          if (refundForm) {
            const timeInput = $('[name="txn_time"]', refundForm);
            const amountInput = $('[name="amount"]', refundForm);
            timeInput?.addEventListener('input', () => { explicitUnknownTime = false; });
            $('[data-refund-fill]', refundForm)?.addEventListener('click', () => {
              if (amountInput) { amountInput.value = refundAmtPlain; amountInput.focus(); }
            });
            $('[data-refund-now]', refundForm)?.addEventListener('click', () => {
              const now = new Date();
              const hh = String(now.getHours()).padStart(2, '0');
              const mm = String(now.getMinutes()).padStart(2, '0');
              const ss = String(now.getSeconds()).padStart(2, '0');
              if (timeInput) timeInput.value = hh + ':' + mm + ':' + ss;
              explicitUnknownTime = false;
            });
            $('[data-refund-clear-time]', refundForm)?.addEventListener('click', () => {
              if (timeInput) timeInput.value = '';
              explicitUnknownTime = true;
            });
            refundForm.addEventListener('submit', async (ev) => {
              ev.preventDefault();
              const submitBtn = $('button[type="submit"]', refundForm);
              if (submitBtn) submitBtn.disabled = true;
              const fdObj = new FormData(refundForm);
              const tVal = String(fdObj.get('txn_time') || '').trim();
              const res = await postJson('/transactions/' + t.id + '/refund', {
                _json: '1',
                amount: fdObj.get('amount'),
                txn_date: fdObj.get('txn_date'),
                txn_time: tVal,
                txn_time_mode: !tVal && explicitUnknownTime ? 'unknown' : undefined,
                account_id: fdObj.get('account_id'),
                settlement_amount: fdObj.get('settlement_amount') || '',
                note: fdObj.get('note') || '',
              });
              if (res.ok) {
                toast(res.message || '已退款', 'success');
                return location.reload();
              }
              if (submitBtn) submitBtn.disabled = false;
              toast(res.error || '退款失败', 'error');
            });
          }
          rootEl.addEventListener('click', async (e) => {
            const openBtn = e.target.closest('[data-open-txn]');
            if (openBtn) return showTxnDetail(openBtn.dataset.openTxn);
            const delRef = e.target.closest('[data-del-refund]');
            if (delRef) {
              if (!(await hlConfirm('确认撤销这笔退款记录？撤销后对应可退金额将恢复。', { danger: true, title: '撤销退款', okText: '确认撤销' }))) return;
              delRef.disabled = true;
              const res = await postJson('/transactions/' + delRef.dataset.delRefund + '/delete', { _json: '1' });
              if (res.ok) {
                toast('已撤销退款', 'success');
                return location.reload();
              }
              delRef.disabled = false;
              toast(res.error || '撤销失败', 'error');
              return;
            }
            const quickBtn = e.target.closest('[data-act="refund"]');
            if (quickBtn) {
              const label = t.refunded_cents ? '退还剩余' : '全额退款';
              const accLabel = t.account_name || '原账户';
              if (!(await hlConfirm('确认对该笔支出' + label + ' ' + refundAmtLabel + ' 到「' + accLabel + '」？', { title: '一键退款', okText: '确认退款' }))) return;
              quickBtn.disabled = true;
              const res = await postJson('/transactions/' + t.id + '/refund', { _json: '1' });
              if (res.ok) {
                toast(res.message || '已退款', 'success');
                return location.reload();
              }
              quickBtn.disabled = false;
              toast(res.error || '退款失败', 'error');
            }
          });
        };
        if (refundCardEl) bindRefundRoot(refundCardEl);
        else bindRefundRoot($('.txn-refund-section', mask));

        mask.addEventListener('click', async (e) => {
          if (e.target === mask) return close();
          const img = e.target.closest('[data-zoom]');
          if (img) return openZoom(img.currentSrc || img.src);
          const openBtn = e.target.closest('[data-open-txn]');
          if (openBtn && !e.target.closest('.txn-refund-section')) return showTxnDetail(openBtn.dataset.openTxn);
          const act = e.target.closest('[data-act]');
          if (!act || act.dataset.act === 'refund') return;
          if (act.dataset.act === 'close') return close();
          if (act.dataset.act === 'del') {
            if (!(await hlConfirm(t.advance?'删除这笔记录将撤销整笔代垫。确认删除？':'删除这笔记录？', { danger: true, okText: '删除' }))) return;
            const res = await postJson('/transactions/' + t.id + '/delete', { _json: '1' });
            if (res.ok) {
              if (t.advance) return location.reload();
              const row = document.querySelector('.txn[data-txn-id="' + t.id + '"]');
              if (row) row.remove();
              if (refreshBulk) refreshBulk();
              close();
              toast('已删除', 'success');
            } else toast(res.error||'删除失败', 'error');
          }
        });
        document.addEventListener('keydown', onKey);
      })
      .catch(() => toast('加载失败', 'error'));
  }

  function initTxnDetail() {
    // 委托：任何页面（明细/总览/搜索/账户）的 .txn 行点击都弹详情；行内链接与按钮不受影响
    document.addEventListener('click', (e) => {
      if (e.target.closest('a, button, input, select, textarea, label')) return;
      const row = e.target.closest('.txn[data-txn-id]');
      if (row) { row.focus({ preventScroll: true }); showTxnDetail(row.dataset.txnId); }
    });
    document.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.txn[data-txn-id]')) {
        e.preventDefault(); showTxnDetail(e.target.dataset.txnId);
      }
    });
  }

  /* ============================ 列表页快捷操作 ============================ */
  function initListActions() {
    $$('[data-del-txn]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        const advance = btn.hasAttribute('data-del-advance');
        if (!(await hlConfirm(advance?'删除这笔记录将撤销整笔代垫。确认删除？':'删除这笔记录？', { danger: true, okText: '删除' }))) return;
        const res = await postJson('/transactions/' + btn.dataset.delTxn + '/delete', { _json: '1' });
        if (res.ok) {
          if (advance) return location.reload();
          const row = btn.closest('.txn');
          if (row) row.remove();
          if (refreshBulk) refreshBulk();
          toast('已删除', 'success');
        } else toast(res.error||'删除失败', 'error');
      });
    });
  }

  /* ============================ 币种符号联动 ============================ */
  /* 记一笔表单切换币种时，金额前缀符号同步（¥/$/€…），避免"USD 金额前挂 ¥"的错位感 */
  function initCurrencySymbol() {
    const curSel = $('#f-currency');
    if (!curSel) return;
    const SYM = { CNY: '¥', USD: '$', EUR: '€', GBP: '£', JPY: '¥', HKD: 'HK$', KRW: '₩', SGD: 'S$', AUD: 'A$', CAD: 'C$', TWD: 'NT$' };
    const apply = () => { const el = $('#cur-symbol'); if (el) el.textContent = SYM[curSel.value] || '¤'; };
    let previousCurrency = curSel.value;
    curSel.addEventListener('change', () => {
      if (curSel.value !== previousCurrency) {
        curSel.form.querySelectorAll('input[name="rate"],input[name="settlement_amount"]').forEach(input => { input.value = ''; });
        previousCurrency = curSel.value;
      }
      apply();
    });
    apply();
  }

  /* ============================ 数字输入美化 ============================ */
  function initNumberInputs() {
    $$('input[inputmode="decimal"]').forEach((inp) => {
      inp.addEventListener('blur', () => {
        const v = parseFloat(inp.value);
        if (!isNaN(v) && inp.dataset.fixed !== '0') inp.value = v.toFixed(2);
      });
    });
  }

  /* ==================== 自定义日期选择器（桌面端，风格对齐 hl-select） ==================== */
  /* 触屏设备保留原生日期滚轮（移动端最佳交互），桌面端替换为与项目一致的日历弹层 */
  const DATE_DOW = ['一', '二', '三', '四', '五', '六', '日'];
  const pad2 = (n) => String(n).padStart(2, '0');

  function initDatePickers() {
    if (isTouch()) return;
    // 注意是 $$（全部）：此前误写成 $（单个），导致每页只有第一个日期输入被增强
    $$('input[type="date"], input[type="month"]').forEach(initDatePicker);
  }

  function initDatePicker(input) {
    if (input.dataset.hlDate || input.disabled) return;
    input.dataset.hlDate = '1';
    const wrap = document.createElement('span');
    wrap.className = 'hl-date';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    input.classList.add('hidden');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hl-date-trigger';
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<svg class="icon sm"><use href="#i-calendar-days"></use></svg><span class="hl-date-label"></span>';
    wrap.appendChild(btn);
    const labelEl = $('.hl-date-label', btn);

    let open = false;
    let menu = null;
    let vy = 0, vm = 0; // 面板正在浏览的年/月
    // 视图状态：days=日格子（默认）；months=月格子（月输入框为终选 / 日输入框为中转）；years=年份直达
    let view = 'days';
    let yBase = 0;      // 年份视图当前页的起始年
    let origin = 'days'; // 从哪个视图进入年份直达，选完回到哪

    const fmt = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    const parse = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? new Date(s + 'T00:00:00') : null);
    const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };

    function renderLabel() {
      labelEl.textContent = input.value || '选择日期';
      labelEl.classList.toggle('ph', !input.value);
    }
    input.addEventListener('change', renderLabel);

    function ensureMenu() {
      if (menu) return menu;
      menu = document.createElement('div');
      menu.className = 'hl-date-menu';
      menu.setAttribute('role', 'dialog');
      // 面板内点击：选日期 / 翻月 / 今天 / 清除（menu 懒创建，监听必须在这里挂）
      menu.addEventListener('click', (e) => {
        const goyears = e.target.closest('[data-goyears]');
        if (goyears) { yBase = Math.floor(vy / 12) * 12; origin = view; view = 'years'; return setTimeout(renderPanel, 0); }
        const gomons = e.target.closest('[data-gomons]');
        if (gomons) { view = 'months'; return setTimeout(renderPanel, 0); }
        const year = e.target.closest('[data-year]');
        if (year) { vy = Number(year.dataset.year); view = origin; return setTimeout(renderPanel, 0); }
        const ypage = e.target.closest('[data-ypage]');
        if (ypage) { yBase += Number(ypage.dataset.ypage); return setTimeout(renderPanel, 0); }
        const setmon = e.target.closest('[data-setmon]');
        if (setmon) { vm = Number(setmon.dataset.setmon); view = 'days'; return setTimeout(renderPanel, 0); }
        const mon = e.target.closest('[data-mon]');
        if (mon) return pick(mon.dataset.mon);
        const yr = e.target.closest('[data-yr]');
        if (yr) {
          vy += Number(yr.dataset.yr);
          // 重绘会替换 innerHTML、摘除正冒泡中的按钮节点，document 委托关层会把已脱离
          // DOM 的点击目标误判为外部点击而关掉弹层；推迟到冒泡结束后再重绘
          return setTimeout(renderPanel, 0);
        }
        const thisMon = e.target.closest('[data-thismonth]');
        if (thisMon) {
          const d = today(); vy = d.getFullYear(); vm = d.getMonth() + 1;
          renderPanel();
          return pick(vy + '-' + pad2(vm));
        }
        const day = e.target.closest('[data-day]');
        if (day) return pick(day.dataset.day);
        const nav = e.target.closest('[data-nav]');
        if (nav) {
          vm += Number(nav.dataset.nav);
          if (vm > 12) { vm = 1; vy++; }
          if (vm < 1) { vm = 12; vy--; }
          // 同 data-yr：推迟重绘，避免冒泡中的按钮节点被摘除后误触发外部关层
          return setTimeout(renderPanel, 0);
        }
        if (e.target.closest('[data-today]')) {
          const d = today(); vy = d.getFullYear(); vm = d.getMonth() + 1;
          renderPanel();
          return pick(fmt(d));
        }
        if (e.target.closest('[data-clear]')) {
          input.value = '';
          input.dispatchEvent(new Event('change', { bubbles: true }));
          renderLabel();
          toggle(false);
          btn.focus();
        }
      });
      wrap.appendChild(menu);
      return menu;
    }

    function renderPanel() {
      const isMonth = input.type === 'month';
      const sel = input.value;
      const nowD = new Date();
      const curYear = nowD.getFullYear();
      const curMon = nowD.getMonth() + 1;

      /* 年份直达视图：12 格翻页，点某年回到来源视图 */
      if (view === 'years') {
        let cells = '';
        for (let y = yBase; y < yBase + 12; y++) {
          const cls = 'hl-date-cell hl-date-yr' + (String(y) === String(sel).slice(0, 4) ? ' selected' : '') + (y === curYear ? ' today' : '');
          cells += '<button type="button" class="' + cls + '" data-year="' + y + '">' + y + '</button>';
        }
        menu.innerHTML =
          '<div class="hl-date-head">' +
            '<button type="button" class="hl-date-nav" data-ypage="-12" aria-label="前 12 年"><svg class="icon sm"><use href="#i-chevron-left"></use></svg></button>' +
            '<div class="hl-date-title"><span>' + yBase + ' - ' + (yBase + 11) + '</span></div>' +
            '<button type="button" class="hl-date-nav" data-ypage="12" aria-label="后 12 年"><svg class="icon sm"><use href="#i-chevron-right"></use></svg></button>' +
          '</div>' +
          '<div class="hl-date-grid hl-date-yr-grid">' + cells + '</div>';
        return;
      }

      /* 月份视图：月输入框是终选（data-mon 落值）；日输入框是直达中转（data-setmon 只切月） */
      if (view === 'months') {
        const curYM = curYear + '-' + pad2(curMon);
        const final = isMonth;
        let cells = '';
        for (let m = 1; m <= 12; m++) {
          const ms = vy + '-' + pad2(m);
          const active = final ? ms === sel : m === vm;
          const cls = 'hl-date-cell hl-date-mon' + (active ? ' selected' : '') + (ms === curYM ? ' today' : '');
          cells += '<button type="button" class="' + cls + '" data-' + (final ? 'mon' : 'setmon') + '="' + (final ? ms : m) + '">' + m + ' 月</button>';
        }
        menu.innerHTML =
          '<div class="hl-date-head">' +
            '<button type="button" class="hl-date-nav" data-yr="-1" aria-label="上一年"><svg class="icon sm"><use href="#i-chevron-left"></use></svg></button>' +
            '<div class="hl-date-title"><button type="button" class="hl-date-tb" data-goyears>' + vy + ' 年</button></div>' +
            '<button type="button" class="hl-date-nav" data-yr="1" aria-label="下一年"><svg class="icon sm"><use href="#i-chevron-right"></use></svg></button>' +
          '</div>' +
          '<div class="hl-date-grid hl-date-mon-grid">' + cells + '</div>' +
          (final
            ? '<div class="hl-date-foot">' +
                '<button type="button" class="hl-date-act" data-clear>清除</button>' +
                '<span class="spacer"></span>' +
                '<button type="button" class="hl-date-act" data-thismonth>本月</button>' +
              '</div>'
            : '');
        return;
      }

      /* 日期视图：标题的年/月都可点直达 */
      const tStr = fmt(today());
      const offset = (new Date(vy, vm - 1, 1).getDay() + 6) % 7;
      const days = new Date(vy, vm, 0).getDate();
      let cells = '';
      for (let i = 0; i < offset; i++) cells += '<span class="hl-date-cell blank"></span>';
      for (let d = 1; d <= days; d++) {
        const ds = vy + '-' + pad2(vm) + '-' + pad2(d);
        const cls = 'hl-date-cell' + (ds === sel ? ' selected' : '') + (ds === tStr ? ' today' : '');
        cells += '<button type="button" class="' + cls + '" data-day="' + ds + '">' + d + '</button>';
      }
      menu.innerHTML =
        '<div class="hl-date-head">' +
          '<button type="button" class="hl-date-nav" data-nav="-1" aria-label="上个月"><svg class="icon sm"><use href="#i-chevron-left"></use></svg></button>' +
          '<div class="hl-date-title">' +
            '<button type="button" class="hl-date-tb" data-goyears>' + vy + ' 年</button>' +
            '<button type="button" class="hl-date-tb" data-gomons>' + vm + ' 月</button>' +
          '</div>' +
          '<button type="button" class="hl-date-nav" data-nav="1" aria-label="下个月"><svg class="icon sm"><use href="#i-chevron-right"></use></svg></button>' +
        '</div>' +
        '<div class="hl-date-week">' + DATE_DOW.map((d) => '<span>' + d + '</span>').join('') + '</div>' +
        '<div class="hl-date-grid">' + cells + '</div>' +
        '<div class="hl-date-foot">' +
          '<button type="button" class="hl-date-act" data-clear>清除</button>' +
          '<span class="spacer"></span>' +
          '<button type="button" class="hl-date-act" data-today>今天</button>' +
        '</div>';
    }

    function place() {
      menu.classList.remove('up', 'right');
      const r = wrap.getBoundingClientRect();
      if (window.innerHeight - r.bottom < 340 && r.top > 340) menu.classList.add('up');
      if (r.left + 280 > window.innerWidth - 8) menu.classList.add('right');
    }

    function toggle(force) {
      // 外部点击由 document 委托关闭（不经本闭包），开合状态以 DOM class 为准，
      // 否则委托关过一次后再点触发钮会出现"第一次点击没反应"
      const cur = wrap.classList.contains('open');
      const want = force === undefined ? !cur : force;
      if (want === cur) return;
      open = want;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        $$('.hl-date.open').forEach((w) => {
          if (w !== wrap) {
            w.classList.remove('open');
            const b = $('.hl-date-trigger', w);
            if (b) b.setAttribute('aria-expanded', 'false');
          }
        });
        view = input.type === 'month' ? 'months' : 'days';
        const mv = String(input.value || '');
        if (input.type === 'month' && /^\d{4}-\d{2}$/.test(mv)) {
          vy = Number(mv.slice(0, 4)); vm = Number(mv.slice(5, 7));
        } else {
          const base = parse(input.value) || today();
          vy = base.getFullYear(); vm = base.getMonth() + 1;
        }
        ensureMenu();
        renderPanel();
        wrap.classList.add('open');
        place();
      } else {
        wrap.classList.remove('open');
      }
    }

    function pick(dateStr) {
      input.value = dateStr;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      renderLabel();
      toggle(false);
      btn.focus();
    }

    btn.addEventListener('click', () => toggle());
    btn.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { e.preventDefault(); toggle(false); } });

    // 外部点击关闭（独立委托单例，避免逐实例挂监听）
    if (!document._hlDateDelegated) {
      document._hlDateDelegated = true;
      document.addEventListener('click', (e) => {
        $$('.hl-date.open').forEach((w) => {
          if (!w.contains(e.target)) {
            w.classList.remove('open');
            const b = $('.hl-date-trigger', w);
            if (b) b.setAttribute('aria-expanded', 'false');
          }
        });
      });
    }

    renderLabel();
  }

  /* ============================ 侧栏滚动记忆 ============================ */
  function initSidebar() {
    const sb = document.querySelector('.sidebar');
    if (!sb) return;
    // JS 可用才启用抽屉显示（CSS 用 body.nav-ready 覆盖移动端 display:none）
    document.body.classList.add('nav-ready');

    // 移动端抽屉：汉堡开 / 遮罩与关闭钮与链接点击关 / Esc 关
    const burger = $('#navBurger');
    const mask = $('#drawerMask');
    const closeBtn = $('#navDrawerClose');
    let releaseDrawerFocus = null;
    const close = () => { document.body.classList.remove('nav-open'); if (burger) burger.setAttribute('aria-expanded', 'false'); if (releaseDrawerFocus) { releaseDrawerFocus(); releaseDrawerFocus = null; } };
    if (burger && mask) {
      burger.addEventListener('click', () => {
        if (document.body.classList.contains('nav-open')) return close();
        document.body.classList.add('nav-open');
        burger.setAttribute('aria-expanded', 'true');
        releaseDrawerFocus = containFocus(sb, closeBtn);
      });
      mask.addEventListener('click', close);
      if (closeBtn) closeBtn.addEventListener('click', close);
      sb.addEventListener('click', (e) => { if (e.target.closest('a, select')) close(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
      const drawerMedia = window.matchMedia('(max-width: 820px), (pointer: coarse) and (max-width: 1024px)');
      drawerMedia.addEventListener('change', (e) => {
        if (!e.matches && document.body.classList.contains('nav-open')) {
          close();
          const content = $('#main-content');
          if (content) content.focus({ preventScroll: true });
        }
      });
    }

    const KEY = 'hl-sidebar-scroll';
    const scroller = sb.querySelector('nav') || sb;
    // 跳转后恢复上次的内部滚动位置，菜单不会"跳回开头"
    const saved = sessionStorage.getItem(KEY);
    if (document.body.dataset.page === 'home') scroller.scrollTop = 0;
    else if (saved) scroller.scrollTop = Number(saved) || 0;
    scroller.addEventListener('scroll', () => {
      try { sessionStorage.setItem(KEY, String(scroller.scrollTop)); } catch (e) { /* 隐私模式下忽略 */ }
    }, { passive: true });
    // 保证当前高亮项在可视范围内
    const active = sb.querySelector('.nav-item.active');
    if (active) {
      const r = active.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      if (r.top < sr.top + 8) scroller.scrollTop += r.top - sr.top - 8;
      else if (r.bottom > sr.bottom - 8) scroller.scrollTop += r.bottom - sr.bottom + 8;
    }
  }

  /* ============================ 顶栏用户菜单 ============================ */
  function initUserMenu() {
    const btn = $('#userMenuBtn');
    const drop = $('#userMenuDrop');
    if (!btn || !drop) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      drop.classList.toggle('hidden');
      btn.setAttribute('aria-expanded', String(!drop.classList.contains('hidden')));
    });
    document.addEventListener('click', (e) => {
      if (!drop.classList.contains('hidden') && !drop.contains(e.target)) { drop.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !drop.classList.contains('hidden')) { drop.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
    });
  }

  /* ============================ 头像上传 ============================ */
  /** 通用头像选择绑定：pickEl 点击弹文件框，fileEl 选中后上传。任何页面都可调用 */
  function bindAvatarPicker(pickEl, fileEl) {
    if (!pickEl || !fileEl) return;
    pickEl.addEventListener('click', (e) => {
      e.stopPropagation(); // 头像在用户菜单按钮内：只开文件框，不展开下拉
      fileEl.click();
    });
    fileEl.addEventListener('change', async () => {
      const f = fileEl.files[0];
      fileEl.value = '';
      if (!f) return;
      if (!/^image\//.test(f.type)) return toast('请选择图片文件', 'warn');
      if (f.size > 2 * 1024 * 1024) return toast('头像请小于 2MB', 'warn');
      try {
        const dataUrl = await fileToDataUrl(f);
        const res = await postJson('/settings/avatar', { dataUrl });
        if (!res.ok) return toast(res.error || '上传失败', 'error');
        toast('头像已更新', 'success');
        setTimeout(() => window.location.reload(), 600);
      } catch (e) {
        toast('上传失败：' + e.message, 'error');
      }
    });
  }

  function initAvatarUpload() {
    // 设置页的「换头像」按钮
    bindAvatarPicker($('#avatarPick'), $('#avatarFile'));
    // 顶栏：点击头像或下拉里的「更换头像」，全站任何页面都可直接换
    bindAvatarPicker($('#userMenuAvatar'), $('#userAvatarFile'));
    const clearBtn = $('#avatarClear');
    if (clearBtn) {
      clearBtn.addEventListener('click', async () => {
        if (!confirm('恢复为默认头像（首字母色块）？')) return;
        const res = await postJson('/settings/avatar/clear', {});
        if (!res.ok) return toast(res.error || '操作失败', 'error');
        toast('已恢复默认头像', 'success');
        setTimeout(() => window.location.reload(), 600);
      });
    }
  }

  // Columns own their vertical flow; no shared rows or artificial card heights.
  function initDashboardColumns() {
    const grid = $('.dashboard-grid');
    if (!grid) return;
    const cards = Array.from(grid.children);
    const wide = window.matchMedia('(min-width: 1600px)');
    const medium = window.matchMedia('(min-width: 1101px)');
    let current = 0;
    const layout = () => {
      const count = wide.matches ? 3 : medium.matches ? 2 : 1;
      if (count === current) return;
      // Moving focused descendants preserves focus across breakpoint changes.
      const focused = document.activeElement;
      const columns = Array.from({ length: count }, () => {
        const column = document.createElement('div'); column.className = 'dashboard-column'; return column;
      });
      cards.forEach(card => {
        const name = card.dataset.dashboardColumn || 'plans';
        const index = count === 1 ? 0 : name === 'main' ? 0 : count === 2 || name === 'analysis' ? 1 : 2;
        columns[index].appendChild(card);
      });
      grid.replaceChildren(...columns);
      grid.classList.add('has-columns'); grid.style.setProperty('--dashboard-columns', count);
      if (focused && focused !== document.body && focused.isConnected) focused.focus({ preventScroll: true });
      current = count;
    };
    wide.addEventListener('change', layout); medium.addEventListener('change', layout); layout();
  }


  function initLoanPeriods() {
    $$('select[name=installment_id]').forEach(select=>select.addEventListener('change',()=>{
      const form=select.closest('form'),option=select.selectedOptions[0];
      if(!option?.dataset.principal)return;
      for(const name of ['principal','interest','fee']){
        const field=form.querySelector('[name='+name+']');
        if(field)field.value=(Number(option.dataset[name])/100).toFixed(2);
      }
      const total=form.querySelector('[data-loan-total]'),due=form.querySelector('[data-loan-due]');
      if(total)total.textContent=option.dataset.totalLabel;
      if(due)due.textContent='本期还款 '+option.dataset.due;
    }));
  }
  function initTransactionClocks() {
    $$('input[type="time"]').forEach(input=>{input.setAttribute('aria-label',input.getAttribute('aria-label')||'交易时刻（可选）');});
    function currentParts(form){return Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone:form.dataset.timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(p=>[p.type,p.value]));}
    $$('select[name=txn_time_mode]').forEach(mode=>{
      const form=mode.form,clock=form.querySelector('input[name=txn_time],input[name=time]'),date=form.querySelector('input[name=txn_date],input[name=date]');
      function refresh(){
        if(mode.value==='unknown')clock.value='';
        if(mode.value==='auto'){
          const parts=currentParts(form),today=parts.year+'-'+parts.month+'-'+parts.day;
          clock.value=date.value===today?parts.hour+':'+parts.minute+':'+parts.second:'';
        }
        mode._hlRefresh?.();
      }
      clock.addEventListener('change',()=>{mode.value=clock.value?'explicit':'unknown';mode._hlRefresh?.();});
      date.addEventListener('change',refresh);mode.addEventListener('change',refresh);refresh();
    });
    $$('[data-txn-now],[data-txn-time-clear]').forEach(button=>{
      button.classList.remove('hidden');
      button.addEventListener('click',()=>{
        const form=button.closest('form');if(!form)return;
        const clock=form.querySelector('input[name=txn_time],input[name=time]'),date=form.querySelector('input[name=txn_date],input[name=date],input[name=start_date]');if(!clock)return;
        if(button.hasAttribute('data-txn-time-clear')){clock.value='';}else{
          if(!date)return;
          const parts=currentParts(form);
          date.value=parts.year+'-'+parts.month+'-'+parts.day;date._hlRefresh?.();date.dispatchEvent(new Event('change',{bubbles:true}));
          clock.value=parts.hour+':'+parts.minute+':'+parts.second;
        }
        clock.dispatchEvent(new Event('change',{bubbles:true}));
      });
    });
  }
  function initEntryWorkspace() {
    const workspace=$('.entry-workspace');
    if(!workspace)return;
    const ordinary=$('#ordinary-entry'),repayment=$('#repayment-entry-panel');
    const target=$('#repayment-target');
    const initialized=new Set(workspace.dataset.initialType==='repayment'&&target?[target.value]:[]);
    function activePayment(){return $('[data-repayment-target]:not(.hidden) .finance-form',repayment);}
    function copyFields(from,to){
      if(!from||!to)return;
      for(const [source,target] of [['account_id','account_id'],['txn_date','date'],['txn_time','time'],['amount','amount'],['txn_time_mode','txn_time_mode']]){
        if(source==='amount'&&$('#f-currency')?.value!==workspace.dataset.baseCurrency)continue;
        const value=from.querySelector('[name="'+source+'"]')?.value;
        const field=to.querySelector('[name="'+target+'"]');
        if((value||source==='txn_time')&&field&&(!field.options||Array.from(field.options).some(o=>o.value===value))){field.value=value;field._hlRefresh?.();field.dispatchEvent(new Event('change',{bubbles:true}));}
      }
    }
    $$('[data-entry-type]',workspace).forEach(link=>link.addEventListener('click',event=>{
      event.preventDefault();const type=link.dataset.entryType;
      if(type==='repayment'&&target&&!initialized.has(target.value)){
        copyFields($('#txn-form'),activePayment());initialized.add(target.value);
      }
      ordinary.classList.toggle('hidden',type==='repayment');repayment.classList.toggle('hidden',type!=='repayment');
      if(type!=='repayment'){
        $('#txn-form [data-type="'+type+'"]')?.click();
      }
      $$('[data-entry-type]',workspace).forEach(tab=>{tab.classList.toggle('active',tab===link);if(tab===link)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current');});
      workspace.dataset.currentType=type;
      history.replaceState(null,'',link.href);
      workspace.dispatchEvent(new Event('entrychange'));
    }));
    target?.addEventListener('change',()=>{
      const previous=activePayment();
      $$('[data-repayment-target]',repayment).forEach(panel=>panel.classList.toggle('hidden',panel.dataset.repaymentTarget!==target.value));
      const next=activePayment();
      if(previous&&next&&!initialized.has(target.value)){
        for(const name of ['account_id','date','time','txn_time_mode']){
          const value=previous.querySelector('[name='+name+']')?.value,field=next.querySelector('[name='+name+']');
          if((value||name==='time')&&field&&(!field.options||Array.from(field.options).some(option=>option.value===value))){field.value=value;field._hlRefresh?.();field.dispatchEvent(new Event('change',{bubbles:true}));}
        }
      }
      initialized.add(target.value);
      workspace.dispatchEvent(new Event('entrychange'));
    });
    workspace.dataset.currentType=workspace.dataset.initialType;
  }

  function initFormValidation(){
    let pending=false,errorSequence=0;
    document.addEventListener('invalid',event=>{
      const field=event.target;if(!field.form)return;
      event.preventDefault();
      const wrapper=field.closest('.hl-date,.hl-select');
      const control=wrapper?.querySelector('.hl-date-trigger,.hl-select-trigger')||field;
      const host=field.closest('.field')||wrapper||field.parentElement;
      let error=host.querySelector('.field-error');
      if(!error){error=document.createElement('p');error.className='field-error';error.setAttribute('role','alert');error.id='field-error-'+(++errorSequence);host.append(error);}
      error.textContent=field.validationMessage;
      control.setAttribute('aria-invalid','true');
      const described=new Set((control.getAttribute('aria-describedby')||'').split(' ').filter(Boolean));described.add(error.id);control.setAttribute('aria-describedby',[...described].join(' '));
      if(pending)return;pending=true;
      for(let node=field.parentElement;node;node=node.parentElement)if(node.tagName==='DETAILS')node.open=true;
      requestAnimationFrame(()=>{control.scrollIntoView({block:'center',behavior:'auto'});control.focus({preventScroll:true});pending=false;});
    },true);
    function clear(event){
      const field=event.target;if(!field.validity?.valid)return;
      const wrapper=field.closest('.hl-date,.hl-select'),control=wrapper?.querySelector('.hl-date-trigger,.hl-select-trigger')||field;
      const host=field.closest('.field')||wrapper;if(!host)return;
      const error=host.querySelector('.field-error');if(!error)return;
      const described=(control.getAttribute('aria-describedby')||'').split(' ').filter(id=>id&&id!==error.id);if(described.length)control.setAttribute('aria-describedby',described.join(' '));else control.removeAttribute('aria-describedby');
      control.removeAttribute('aria-invalid');error.remove();
    }
    document.addEventListener('input',clear);document.addEventListener('change',clear);
  }

  function initEntryActions(){
    const bar=$('.entry-actionbar');if(!bar)return;
    const button=$('#submit-btn',bar),summary=$('#entry-summary',bar),workspace=$('.entry-workspace');
    function update(){
      const repayment=workspace&&workspace.dataset.currentType==='repayment';
      const form=repayment?$('[data-repayment-target]:not(.hidden) .finance-form'):$('#txn-form');
      button.setAttribute('form',form?.id||'');
      button.disabled=!form||!!form.querySelector('.payment-inline-submit:disabled');
      button.textContent=repayment?'确认实际付款':($('#txn-form').action.endsWith('/transactions')?'保存这一笔':'保存修改');
      const amount=form?.querySelector('[name=amount]')?.value;
      const principal=form?.querySelector('[name=principal]')?.value;
      summary.textContent=repayment&&principal!==undefined?'实际还款 · 本金 '+(principal||'0')+' / 利息 '+(form.querySelector('[name=interest]')?.value||'0')+' / 费用 '+(form.querySelector('[name=fee]')?.value||'0'):(repayment?'实际还款':'当前记账')+' · '+(amount||'待填写金额');
    }
    workspace?.addEventListener('entrychange',update);
    document.addEventListener('input',event=>{if(event.target.closest('#txn-form,.repayment-entry'))update();});
    document.addEventListener('change',event=>{if(event.target.closest('#txn-form,.repayment-entry'))update();});
    document.addEventListener('submit',event=>{
      if(event.target.id!==button.getAttribute('form')||event.defaultPrevented)return;
      if(event.target.dataset.submitting){event.preventDefault();return;}
      event.target.dataset.submitting='true';button.disabled=true;button.textContent='保存中…';
    });
    const viewport=window.visualViewport;
    function keyboard(){bar.style.setProperty('--keyboard-offset',Math.max(0,innerHeight-(viewport?.height||innerHeight)-(viewport?.offsetTop||0))+'px');}
    viewport?.addEventListener('resize',keyboard);viewport?.addEventListener('scroll',keyboard);
    window.addEventListener('pageshow',()=>{for(const form of document.forms)delete form.dataset.submitting;update();});
    update();keyboard();
  }

  function initGlassHighlights() {
    const pointer = window.matchMedia('(pointer: fine)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let pending = false, surface = null, x = 0, y = 0;
    document.addEventListener('pointermove', e => {
      if (!pointer.matches || reduced.matches) return;
      const target = e.target.closest('.topbar,.sidebar,.mobile-nav,.m-head,.m-tabbar,.hl-select-menu,.hl-date-menu,.user-menu-drop,.category-navigation,.category-toolbar,.tabs');
      if (!target) return;
      const box = target.getBoundingClientRect(); surface = target; x = e.clientX-box.left; y = e.clientY-box.top;
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; if (surface && surface.isConnected) { surface.style.setProperty('--glass-x', x+'px'); surface.style.setProperty('--glass-y', y+'px'); } });
    }, { passive: true });
  }

  function initCategoryIcons() {
    $$('.category-icon-picker').forEach(picker=>{
      const input=$('[name=icon]',picker),preview=$('.category-icon-preview',picker),choices=$('.category-icon-choices',picker);
      function render(){
        const value=input.value||picker.dataset.fallbackIcon;
        if (/^svg:[a-z0-9-]+$/.test(value)) {
          preview.innerHTML='<svg class="cat-svg-icon" aria-hidden="true"><use href="#c-'+value.slice(4)+'"></use></svg>';
        } else {
          preview.textContent=value;
        }
        $$('[data-icon-choice]',picker).forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.iconChoice===value)));
      }
      choices.classList.remove('hidden');
      choices.addEventListener('click',event=>{
        const button=event.target.closest('[data-icon-choice]');if(!button)return;
        input.value=button.dataset.iconChoice;
        input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
      });
      input.addEventListener('input',render);input.addEventListener('change',render);
      picker.closest('form').addEventListener('reset',()=>queueMicrotask(()=>{render();$$('.category-icon-more',picker).forEach(details=>details.open=false);}));
      render();
    });
  }

  function initCategoryWorkbench() {
    $$('.category-entry,.category-create-disclosure').forEach(entry => {
      const trigger = entry.querySelector(':scope > summary');
      const forms = Array.from(entry.querySelectorAll(':scope > form'));
      if (!trigger || !forms.length) return;
      trigger.addEventListener('click', e => {
        e.preventDefault();
        const mask = document.createElement('div'); mask.className = 'modal-mask category-modal';
        const panel = document.createElement('section'); panel.className = 'modal category-editor-modal';
        panel.setAttribute('role','dialog'); panel.setAttribute('aria-modal','true'); panel.setAttribute('aria-label',entry.matches('.category-create-disclosure')?'新建分类':'编辑分类');
        const head = document.createElement('div'); head.className = 'modal-title';
        const title = document.createElement('span'); title.textContent = entry.matches('.category-create-disclosure')?'新建分类':entry.dataset.name;
        const closeButton = document.createElement('button'); closeButton.type = 'button'; closeButton.className = 'btn btn-sm btn-ghost'; closeButton.textContent = '关闭'; closeButton.setAttribute('aria-label','关闭分类编辑');
        head.append(title,closeButton);
        const note = document.createElement('p'); note.className = 'category-editor-note'; note.textContent = '修改仅影响当前账本。删除后，历史账单仍保留分类关联。';
        panel.append(head,note,...forms); mask.appendChild(panel); document.body.appendChild(mask);
        const releaseFocus = containFocus(panel,$('input[name="name"]',panel));
        const close = () => { $$('.hl-select.open',panel).forEach(w=>w._hlClose&&w._hlClose()); forms.forEach(form => { form.reset(); $$('select',form).forEach(sel=>sel.dispatchEvent(new Event('change',{bubbles:true}))); entry.appendChild(form); }); mask.remove(); document.removeEventListener('keydown',onKey); releaseFocus(); };
        const onKey = e => { if(e.key==='Escape' && topDialog(mask)) close(); };
        closeButton.addEventListener('click',close);
        mask.addEventListener('click',e=>{if(e.target===mask)close();}); document.addEventListener('keydown',onKey);
      });
    });
    const workspace=$('.category-workspace'),focusId=workspace?.dataset.focusCategory;
    if (focusId) {
      const target=workspace.dataset.sorting==='true'?document.getElementById('category-order-'+focusId):$('.category-entry[data-category-id="'+focusId+'"] > summary');
      if(target)target.focus();
    }
    const kind = $('#new-cat-kind'), parent = $('#new-cat-parent');
    if (kind && parent) {
      const update = () => {
        Array.from(parent.options).forEach(option => { const label=option.parentElement.label; option.disabled=!!option.value && label !== (kind.value==='income'?'收入':'支出'); });
        if(parent.selectedOptions[0]?.disabled) { parent.value=''; parent.dispatchEvent(new Event('change',{bubbles:true})); }
      };
      kind.addEventListener('change',update); update();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initDashboardColumns();
    initGlassHighlights();
    initSidebar();
    initUserMenu();
    initAvatarUpload();
    const collectionForm = document.querySelector('[data-advance-collection]');
    if (collectionForm) {
      const input = collectionForm.querySelector('[name="amount"]');
      const panel = collectionForm.querySelector('[data-excess-panel]');
      const preview = collectionForm.querySelector('[data-excess-preview]');
      const remaining = Number(collectionForm.dataset.remaining);
      const update = () => {
        const match = input.value.trim().match(/^(\d+)(?:\.(\d{0,2}))?$/);
        const cents = match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : 0;
        panel.hidden = !Number.isSafeInteger(cents) || cents <= remaining;
        if (!panel.hidden) preview.textContent = '实际到账 ' + (cents / 100).toFixed(2) + ' · 回本 ' + (remaining / 100).toFixed(2) + ' · 凑整收入 ' + ((cents - remaining) / 100).toFixed(2);
      };
      input.addEventListener('input', update);
      update();
    }
    initAiWarnFlash();
    initTxnForm();
    initEntryWorkspace();
    initTransactionClocks();
    initEntryActions();
    initFormValidation();
    initLoanPeriods();
    initAiPage();
    initImportPage();
    initSettings();
    initBulk();
    initConfirm();
    initLightbox();
    initListActions();
    initTxnDetail();
    initNumberInputs();
    initDatePickers();
    initCurrencySymbol();
    enhanceSelects();
    initCategoryWorkbench();
    initCategoryIcons();
    // 记一笔/编辑页本身就是记账界面，AI 悬浮球会遮挡底部按钮，不出现
    if ($('#txn-form')) { const f = $('#aiFab'); if (f) f.remove(); }
  });
})();
