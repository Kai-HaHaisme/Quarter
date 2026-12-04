/* 收支頁：支出與收入逐筆記錄，月／季／年合計，支出圓餅圖、逐月直條圖、歷年回顧，以及重複支出範本。
   與其他頁完全獨立：不連結存款、保險、計畫，也不計入總覽的總資產。只使用台幣。
   資料表：cfentries 收支紀錄、cfcats 類別、cftpls 重複支出範本。金額一律 ×100 整數（見 money.js）。
   - 季與年都是曆年（1 到 3 月為第一季）。
   - 某個月某個範本「是否已帶入」由紀錄本身判斷（紀錄上有 tpl 與 per），所以刪掉帶入的紀錄，該月會重新出現在待帶入清單。
   - 預設 8 個類別在第一次開啟本頁時自動建立（id 固定，合併備份時不會重複）；類別只能停用，不能刪除，舊紀錄才不會失去類別。 */
const CashflowPage = (() => {
  const DEF = [['food', '飲食'], ['home', '居住'], ['tax', '保險稅務'], ['move', '交通'], ['med', '醫療'], ['fun', '休閒娛樂'], ['learn', '學習'], ['misc', '日常雜支']];
  const EVERY = [[1, '每月'], [3, '每季'], [6, '每半年'], [12, '每年'], [24, '每兩年']];
  let V = null, P = null, del = null, msg = null, lim = 50;
  const reset = () => { P = null; del = null; msg = null; lim = 50; };
  const tw = m => fmtMinor(m, 'TWD'), pad = n => String(n).padStart(2, '0'), ymOf = (y, m) => y + '-' + pad(m), pct = (a, b) => b > 0 ? (a / b * 100).toFixed(1) + '%' : '—';
  const dim = (y, m) => new Date(y, m, 0).getDate(), mi = k => +k.slice(0, 4) * 12 + +k.slice(5, 7) - 1, nowYM = () => todayStr().slice(0, 7);
  const dueIn = (t, k) => { const d = mi(k) - mi(t.start); return d >= 0 && d % t.every === 0; };          // 這個月該不該帶入
  const dateOf = (t, k) => k + '-' + pad(Math.min(t.day, dim(+k.slice(0, 4), +k.slice(5, 7))));          // 月底日不縮水：31 號遇到 30 天的月份改成 30 號
  const sumA = a => a.reduce((s, e) => s + e.a, 0), qOf = m => Math.ceil(m / 3);
  const brought = (ents, t, k) => ents.some(e => e.tpl === t.id && e.per === k);
  const pendingOf = (ents, tpls, k) => tpls.filter(t => dueIn(t, k) && !brought(ents, t, k));
  const inView = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return y === V.y && (V.mode === 'y' || (V.mode === 'm' && m === V.m) || (V.mode === 'q' && qOf(m) === V.q)); };
  const lab = () => V.mode === 'y' ? `${V.y} 年` : V.mode === 'q' ? `${V.y} 年第 ${V.q} 季` : `${V.y} 年 ${V.m} 月`;
  const everyTxt = n => { const f = EVERY.find(x => x[0] === n); return f ? f[1] : `每 ${n} 個月`; };

  async function load() {
    let cats = await DB.all('cfcats');
    if (!cats.length) { for (const [k, n] of DEF) await DB.put('cfcats', { id: 'cfc-' + k, n, on: 1 }, true); cats = await DB.all('cfcats'); }
    const tpls = (await DB.all('cftpls')).sort((x, y) => x.day - y.day || x.n.localeCompare(y.n, 'zh-Hant') || (x.id < y.id ? -1 : 1));   // 範本固定依「每月幾號」排序，顯示順序才穩定
    return { cats, ents: await DB.all('cfentries'), tpls };
  }
  const catOpts = (cats, sel) => cats.filter(c => c.on || c.id === sel).map(c => `<option value="${esc(c.id)}" ${c.id === sel ? 'selected' : ''}>${esc(c.n)}</option>`).join('');

  /* ---------- 畫面 ---------- */
  function bars(ents) {
    const M = [];
    for (let m = 1; m <= 12; m++) { const k = ymOf(V.y, m), x = ents.filter(e => e.d.startsWith(k)); M.push([m, sumA(x.filter(e => e.t === 'e')), sumA(x.filter(e => e.t === 'i'))]); }
    const mx = Math.max(1, ...M.flatMap(x => [x[1], x[2]]));
    const g = M.map(([m, e, i], j) => { const x = 6 + j * 30, he = e / mx * 100, hi = i / mx * 100, on = V.mode === 'y' || (V.mode === 'm' && V.m === m) || (V.mode === 'q' && qOf(m) === V.q);
      return `<g opacity="${on ? 1 : .4}"><rect x="${x}" y="${(110 - hi).toFixed(1)}" width="11" height="${hi.toFixed(1)}" fill="var(--c1)"/><rect x="${x + 12}" y="${(110 - he).toFixed(1)}" width="11" height="${he.toFixed(1)}" fill="var(--accent)"/><text x="${x + 11.5}" y="126" text-anchor="middle" font-size="9" fill="var(--sub)">${m}</text></g>`; }).join('');
    return `<div class="card"><div class="sec"><span>逐月收支</span> <span>${V.y} 年</span></div><div class="sc"><svg class="cfbar" viewBox="0 0 372 135" style="min-width:330px" role="img" aria-label="逐月收入與支出直條圖">${g}</svg></div>
      <div class="mt"><i class="sw" style="background:var(--c1)"></i>收入<i class="sw" style="background:var(--accent)"></i>支出</div></div>`;
  }
  function form(cats, tpls) {
    if (!P) return '';
    const d = P.draft || {}, v = (k, f) => esc(d[k] ?? f ?? '');
    if (P.k === 'e' || P.k === 'i') {
      const o = P.o || {}, exp = P.k === 'e';
      return `<div class="panel"><b>${P.id ? (exp ? '編輯支出' : '編輯收入') : (exp ? '新增支出' : '新增收入')}</b><div class="g2"><div><label class="flab" for="f-d">日期</label><input id="f-d" type="date" value="${v('d', o.d || todayStr())}"></div><div><label class="flab" for="f-a">金額（NT$）</label><input id="f-a" type="number" inputmode="decimal" min="0" step="any" value="${v('a', o.a != null ? plainDec(o.a, 2) : '')}"></div>
        ${exp ? `<div><label class="flab" for="f-c">類別</label><select id="f-c">${catOpts(cats, d.c ?? o.c)}</select></div><div><label class="flab" for="f-t">標籤</label><select id="f-t"><option value="var" ${(d.t ?? o.tag ?? 'var') === 'var' ? 'selected' : ''}>變動支出</option><option value="fix" ${(d.t ?? o.tag) === 'fix' ? 'selected' : ''}>固定支出</option></select></div>`
        : `<div><label class="flab" for="f-k">種類</label><select id="f-k"><option value="salary" ${(d.k ?? o.k ?? 'salary') === 'salary' ? 'selected' : ''}>薪資</option><option value="other" ${(d.k ?? o.k) === 'other' ? 'selected' : ''}>其他</option></select></div><div></div>`}</div>
        <label class="flab" for="f-note">備註（選填）</label><input id="f-note" value="${v('note', o.note)}"><div class="err" id="pe"></div><div class="r"><button class="btn sm" data-a="x">取消</button><button class="btn main sm" data-a="${exp ? 'oke' : 'oki'}">儲存</button></div></div>`;
    }
    if (P.k === 't') {
      const o = P.o || {}, ev = d.e ?? (EVERY.some(x => x[0] === o.every) ? String(o.every) : o.every ? 'c' : '1');
      return `<div class="panel"><b>${P.id ? '編輯重複支出範本' : '新增重複支出範本'}</b><div class="g2"><div><label class="flab" for="f-n">名稱</label><input id="f-n" value="${v('n', o.n)}" placeholder="例如 房租"></div><div><label class="flab" for="f-a">金額（NT$）</label><input id="f-a" type="number" inputmode="decimal" min="0" step="any" value="${v('a', o.a != null ? plainDec(o.a, 2) : '')}"></div>
        <div><label class="flab" for="f-c">類別</label><select id="f-c">${catOpts(cats, d.c ?? o.c)}</select></div><div><label class="flab" for="f-t">標籤</label><select id="f-t"><option value="fix" ${(d.t ?? o.tag ?? 'fix') === 'fix' ? 'selected' : ''}>固定支出</option><option value="var" ${(d.t ?? o.tag) === 'var' ? 'selected' : ''}>變動支出</option></select></div>
        <div><label class="flab" for="f-e">多久一次</label><select id="f-e">${EVERY.map(([n, t]) => `<option value="${n}" ${ev === String(n) ? 'selected' : ''}>${t}</option>`).join('')}<option value="c" ${ev === 'c' ? 'selected' : ''}>自訂（每幾個月）</option></select></div>
        <div>${ev === 'c' ? `<label class="flab" for="f-ec">每幾個月（1 到 60）</label><input id="f-ec" type="number" inputmode="numeric" min="1" max="60" step="1" value="${v('ec', o.every)}">` : ''}</div>
        <div><label class="flab" for="f-day">每月幾號（1 到 31）</label><input id="f-day" type="number" inputmode="numeric" min="1" max="31" step="1" value="${v('day', o.day ?? 1)}"></div><div><label class="flab" for="f-start">從哪個月開始</label><input id="f-start" type="month" value="${v('start', o.start || nowYM())}"></div></div>
        <div class="mt" style="margin-top:6px">31 號遇到較短的月份，會自動改成該月最後一天。過去的月份可以在「帶入固定支出」補帶。</div><div class="err" id="pe"></div><div class="r"><button class="btn sm" data-a="x">取消</button><button class="btn main sm" data-a="okt">儲存範本</button></div></div>`;
    }
    if (P.k === 'c') {
      return `<div class="panel"><b>管理類別</b>${cats.map(c => P.ren === c.id
        ? `<div class="hrow"><div class="hl"><input id="f-cn" value="${esc(c.n)}" aria-label="類別名稱"></div><div class="hr act"><button class="btn sm" data-a="crx">取消</button><button class="btn main sm" data-a="crok" data-id="${esc(c.id)}">儲存</button></div></div>`
        : `<div class="hrow"><div class="hl"><span ${c.on ? '' : 'style="opacity:.5"'}>${esc(c.n)}</span>${c.on ? '' : '<span class="tag">已停用</span>'}</div><div class="hr act"><button class="btn sm" data-a="cren" data-id="${esc(c.id)}">改名</button><button class="btn sm" data-a="ctg" data-id="${esc(c.id)}">${c.on ? '停用' : '啟用'}</button></div></div>`).join('')}
        <label class="flab" for="f-new">新增類別</label><div class="bar" style="margin:4px 0"><input id="f-new" placeholder="類別名稱" style="flex:1"><button class="btn sm" data-a="cadd">新增</button></div>
        <div class="mt">改名後，過去的紀錄會跟著變。停用只是新增時不再出現，舊紀錄保留。預設類別改名後，視為你自己輸入的名稱，不會再被翻譯。</div><div class="err" id="pe"></div><div class="r"><button class="btn sm" data-a="x">關閉</button></div></div>`;
    }
    return '';
  }
  function bringForm(cats, ents, tpls) {
    const k = P.ym || nowYM(), L = pendingOf(ents, tpls, k), mons = [], cur = nowYM();
    const first = tpls.length ? Math.min(...tpls.map(t => mi(t.start))) : mi(cur), last = mi(cur);
    for (let i = last; i >= Math.max(first, last - 23); i--) { const kk = ymOf(Math.floor(i / 12), i % 12 + 1), n = pendingOf(ents, tpls, kk).length; mons.push([kk, n]); }
    if (!mons.some(x => x[0] === k)) mons.push([k, L.length]);
    const cn = id => esc(cats.find(c => c.id === id)?.n ?? '');
    return `<div class="panel"><b>帶入固定支出</b><label class="flab" for="bm">月份（可以選過去的月份補帶）</label><select id="bm">${mons.map(([kk, n]) => `<option value="${kk}" ${kk === k ? 'selected' : ''}>${kk}${n ? `（${n} 筆未帶入）` : ''}</option>`).join('')}</select>
      ${L.length ? `<div class="mt" style="margin-top:6px">勾選要帶入的項目；金額可以先改，只影響這一次，不會改到範本。</div>${L.map(t => `<div class="hrow"><label class="chk hl"><input type="checkbox" class="bk" value="${esc(t.id)}" checked><span><span>${esc(t.n)}</span> <span class="mt"><span>${cn(t.c)}</span>，<span>${dateOf(t, k)}</span></span></span></label><div class="hr"><input class="ba" data-id="${esc(t.id)}" type="number" inputmode="decimal" min="0" step="any" value="${plainDec(t.a, 2)}" aria-label="金額" style="width:110px"></div></div>`).join('')}`
        : '<div class="mt" style="margin-top:8px">這個月沒有需要帶入的項目（已經帶入，或這個月不是範本的週期）。</div>'}
      <div class="err" id="pe"></div><div class="r"><button class="btn sm" data-a="x">關閉</button>${L.length ? '<button class="btn main sm" data-a="okb">帶入勾選的項目</button>' : ''}</div></div>`;
  }

  async function render() {
    if (!V) { const T = todayStr(); V = { mode: 'm', y: +T.slice(0, 4), m: +T.slice(5, 7), q: qOf(+T.slice(5, 7)) }; }
    const { cats, ents, tpls } = await load(), cn = id => cats.find(c => c.id === id) ? esc(cats.find(c => c.id === id).n) : null;
    const E = ents.filter(e => e.t === 'e' && inView(e.d)), I = ents.filter(e => e.t === 'i' && inView(e.d)), ex = sumA(E), inc = sumA(I), fx = sumA(E.filter(e => e.tag === 'fix'));
    const pend = P ? [] : pendingOf(ents, tpls, nowYM());
    // 圓餅圖：依類別加總；超過 9 類時，前 8 類之外合併成「其他類別」
    const g = new Map(); E.forEach(e => g.set(e.c, (g.get(e.c) || 0) + e.a));
    let rows = [...g].map(([id, v]) => ({ n: cn(id) ?? '（未分類）', v })).sort((a, b) => b.v - a.v);
    if (rows.length > 9) rows = [...rows.slice(0, 8), { n: '其他類別', v: sumA(rows.slice(8).map(r => ({ a: r.v }))) }];
    const pie = rows.length ? donutHtml(rows.map((r, i) => [r.n, r.v, '--c' + (i + 1)]), '支出分布', '總支出', '支出圓餅圖') : `<div class="card"><div class="sec">支出分布</div><div class="mt">這段期間沒有支出。</div></div>`;
    const list = [...E, ...I].sort((a, b) => b.d.localeCompare(a.d) || b.updatedAt - a.updatedAt);
    const yrs = [...new Set(ents.map(e => +e.d.slice(0, 4)))].sort((a, b) => b - a);
    const top = `<div class="bar"><div class="tabs2">${[['m', '月'], ['q', '季'], ['y', '年']].map(([k, t]) => `<button class="${V.mode === k ? 'on' : ''}" data-a="mode" data-v="${k}">${t}</button>`).join('')}</div><button class="btn sm" data-a="nav" data-v="-1" aria-label="上一期">‹</button><b>${lab()}</b><button class="btn sm" data-a="nav" data-v="1" aria-label="下一期">›</button></div>
      <div class="bar"><button class="btn main" data-a="pe">＋ 支出</button><button class="btn" data-a="pi">＋ 收入</button><button class="btn" data-a="pb">帶入固定支出</button><button class="btn" data-a="pt">＋ 範本</button><button class="btn" data-a="pc">類別</button></div>`;
    const banner = pend.length ? `<div class="note"><b>${pend.length} 筆固定支出本月尚未帶入</b><div class="mt">${pend.map((t, i) => `<span>${esc(t.n)}</span>${i < pend.length - 1 ? '、' : ''}`).join('')}</div><div class="r"><button class="btn main sm" data-a="pb">帶入</button></div></div>` : '';
    const panel = P?.k === 'b' ? bringForm(cats, ents, tpls) : form(cats, tpls);
    const sal = sumA(I.filter(e => e.k === 'salary'));
    const left = `<div class="card"><div class="sec">${lab()}</div><div class="big">${tw(ex)}</div><div class="mt">支出</div>
      <div class="sum3"><span>收入</span><span>${tw(inc)}</span><span>薪資</span><span>${tw(sal)}</span><span>其他收入</span><span>${tw(inc - sal)}</span><span>結餘（收入減支出）</span><span>${tw(inc - ex)}</span><span>支出占收入</span><span>${pct(ex, inc)}</span><span>固定支出占支出</span><span>${pct(fx, ex)}（${tw(fx)}）</span><span>變動支出占支出</span><span>${pct(ex - fx, ex)}（${tw(ex - fx)}）</span></div>
      ${inc > 0 ? '' : '<div class="mt" style="margin-top:8px">這段期間沒有收入紀錄，所以無法計算支出占收入。</div>'}${msgHtml(msg ? { t: msg.t, e: msg.e } : null)}</div>${pie}${bars(ents)}`;
    const rowHtml = e => { const exp = e.t === 'e', c = exp ? cn(e.c) : null;
      return `<div class="hrow"><div class="hl"><div><span class="cfd">${e.d.slice(5)}</span><span>${exp ? (c ?? '（未分類）') : '收入'}</span><span class="tag">${exp ? (e.tag === 'fix' ? '固定' : '變動') : (e.k === 'salary' ? '薪資' : '其他')}</span></div>${e.note ? `<div class="mt">${esc(e.note)}</div>` : ''}</div>
        <div class="hr"><div class="amt">${exp ? '−' : '+'}${tw(e.a)}</div><div class="act">${del === 'e:' + e.id ? `<span class="err">刪除？</span><button class="btn sm" data-a="dc">取消</button><button class="btn sm" data-a="dok" data-k="e" data-id="${esc(e.id)}">刪除</button>` : `<button class="btn sm" data-a="edit" data-id="${esc(e.id)}">編輯</button><button class="btn sm" data-a="del" data-k="e" data-id="${esc(e.id)}">刪除</button>`}</div></div></div>`; };
    const yearRows = yrs.map(y => { const a = ents.filter(e => e.d.startsWith(y + '-')), e = sumA(a.filter(x => x.t === 'e')), i = sumA(a.filter(x => x.t === 'i'));
      return `<tr><td><button class="btn sm" data-a="yr" data-v="${y}">${y}</button></td><td>${tw(i)}</td><td>${tw(e)}</td><td>${pct(e, i)}</td></tr>`; }).join('');
    const right = `<div class="card"><div class="sec"><span>${lab()}</span> <span>明細</span></div>${list.length ? list.slice(0, lim).map(rowHtml).join('') : '<div class="mt">這段期間沒有紀錄。按上方的「＋ 支出」或「＋ 收入」開始。</div>'}${list.length > lim ? `<div class="r"><button class="btn sm" data-a="more">顯示更多（還有 ${list.length - lim} 筆）</button></div>` : ''}</div>
      <div class="card"><div class="sec">歷年回顧</div>${yrs.length ? `<div class="sc"><table><tr><th>年度</th><th>收入</th><th>支出</th><th>支出占收入</th></tr>${yearRows}</table></div><div class="mt" style="margin-top:6px">按年度可以切換到該年的年度檢視。所有年度的紀錄都會保留。</div>` : '<div class="mt">還沒有紀錄。</div>'}</div>
      <div class="card"><div class="sec">重複支出範本（${tpls.length}）</div>${tpls.length ? tpls.map(t => `<div class="hrow"><div class="hl"><div><b>${esc(t.n)}</b><span class="tag">${t.tag === 'fix' ? '固定' : '變動'}</span></div><div class="mt"><span>${cn(t.c) ?? '（未分類）'}</span>，<span>${everyTxt(t.every)}</span>，<span>${t.day} 號</span>，<span>從 ${t.start} 起</span></div></div>
        <div class="hr"><div class="amt">${tw(t.a)}</div><div class="act">${del === 't:' + t.id ? `<span class="err">刪除？</span><button class="btn sm" data-a="dc">取消</button><button class="btn sm" data-a="dok" data-k="t" data-id="${esc(t.id)}">刪除</button>` : `<button class="btn sm" data-a="tedit" data-id="${esc(t.id)}">編輯</button><button class="btn sm" data-a="del" data-k="t" data-id="${esc(t.id)}">刪除</button>`}</div></div></div>`).join('') : '<div class="mt">還沒有範本。房租、保費、學費這類固定的支出，可以建立範本，之後每月一鍵帶入。</div>'}
      <div class="mt" style="margin-top:6px">改範本的金額只影響之後帶入的，已經帶入的紀錄不變。刪除範本也不會刪掉已經帶入的紀錄。</div></div>`;
    return top + banner + panel + `<div class="cols"><div>${left}</div><div>${right}</div></div>`;
  }

  /* ---------- 儲存 ---------- */
  const okDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d)) && +d.slice(0, 4) >= 2000 && +d.slice(0, 4) <= 2100;
  async function saveEntry(kind) {
    const old = P.id ? await DB.get('cfentries', P.id) : null, d = val('f-d'), a = parseMinor(val('f-a'));
    if (!okDate(d)) return errTo('請選擇正確的日期');
    if (a == null || !(a > 0)) return errTo('金額要大於 0');
    const o = { id: old ? old.id : DB.uid('f'), t: kind, d, a, note: val('f-note') };
    if (old?.tpl) { o.tpl = old.tpl; o.per = old.per; }
    if (kind === 'e') {
      const c = val('f-c'), t = val('f-t'), cats = await DB.all('cfcats');
      if (!cats.some(x => x.id === c)) return errTo('請選擇類別');
      if (!['fix', 'var'].includes(t)) return errTo('請選擇標籤');
      o.c = c; o.tag = t;
    } else { const k = val('f-k'); if (!['salary', 'other'].includes(k)) return errTo('請選擇種類'); o.k = k; }
    await DB.put('cfentries', o); msg = { t: P.id ? '已儲存。' : '已新增。' }; return true;
  }
  async function saveTpl() {
    const old = P.id ? await DB.get('cftpls', P.id) : null, n = val('f-n'), a = parseMinor(val('f-a')), c = val('f-c'), t = val('f-t'), day = Number(val('f-day')), start = val('f-start'), ev = val('f-e');
    const every = ev === 'c' ? Number(val('f-ec')) : Number(ev);
    if (!n) return errTo('請填範本名稱');
    if (a == null || !(a > 0)) return errTo('金額要大於 0');
    if (!(await DB.all('cfcats')).some(x => x.id === c)) return errTo('請選擇類別');
    if (!Number.isInteger(every) || every < 1 || every > 60) return errTo('每幾個月請填 1 到 60 的整數');
    if (!Number.isInteger(day) || day < 1 || day > 31) return errTo('每月幾號請填 1 到 31 的整數');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(start) || +start.slice(0, 4) < 2000 || +start.slice(0, 4) > 2100) return errTo('請選擇開始月份');
    await DB.put('cftpls', { ...(old || {}), id: old ? old.id : DB.uid('ft'), n, a, c, tag: t === 'var' ? 'var' : 'fix', every, day, start }); msg = { t: P.id ? '已儲存範本。' : '已新增範本。' }; return true;
  }
  async function bring() {
    const k = P.ym || nowYM(), { ents, tpls } = await load(), picks = [];
    for (const cb of $$('.bk:checked')) {
      const t = tpls.find(x => x.id === cb.value); if (!t || !dueIn(t, k) || brought(ents, t, k)) continue;
      const a = parseMinor($$('.ba').find(i => i.dataset.id === t.id)?.value);
      if (a == null || !(a > 0)) return errTo(`「${t.n}」的金額要大於 0`);
      picks.push({ id: DB.uid('f'), t: 'e', d: dateOf(t, k), a, c: t.c, tag: t.tag, note: t.n, tpl: t.id, per: k });
    }
    if (!picks.length) return errTo('沒有勾選任何項目');
    for (const r of picks) await DB.put('cfentries', r);
    msg = { t: `已帶入 ${picks.length} 筆。` }; return true;
  }
  async function catOp(a, id) {
    const cats = await DB.all('cfcats'), e = t => { errTo(t); return 'stay'; };
    if (a === 'cadd') { const n = val('f-new'); if (!n) return e('請輸入類別名稱'); if (cats.some(c => c.n === n)) return e('已經有同名的類別'); await DB.put('cfcats', { id: DB.uid('cfc'), n, on: 1 }); }
    else if (a === 'crok') { const n = val('f-cn'), c = cats.find(x => x.id === id); if (!n) return e('類別名稱不能空白'); if (cats.some(x => x.n === n && x.id !== id)) return e('已經有同名的類別'); if (c) await DB.put('cfcats', { ...c, n }); P.ren = null; }
    else if (a === 'ctg') { const c = cats.find(x => x.id === id); if (!c) return false; if (c.on && cats.filter(x => x.on).length < 2) return e('至少要保留一個啟用的類別'); await DB.put('cfcats', { ...c, on: c.on ? 0 : 1 }); }
    return true;
  }

  async function click(e) {
    const b = e.target.closest('[data-a]'); if (!b) return false;
    const a = b.dataset.a, id = b.dataset.id, v = b.dataset.v; msg = null;
    if (a === 'mode') {   // 切換月／季／年：盡量停在「有意義」的期間（今年就回到當月或當季，其他年份從該年或該季的開頭看起）
      const cy = +nowYM().slice(0, 4), cm = +nowYM().slice(5);
      if (v === 'm' && V.mode === 'q') V.m = V.y === cy && qOf(cm) === V.q ? cm : (V.q - 1) * 3 + 1;
      else if (v === 'm' && V.mode === 'y') V.m = V.y === cy ? cm : 1;
      else if (v === 'q' && V.mode === 'm') V.q = qOf(V.m);
      else if (v === 'q' && V.mode === 'y') V.q = V.y === cy ? qOf(cm) : 1;
      V.mode = v; lim = 50;
    }
    else if (a === 'nav') { const d = +v; lim = 50; if (V.mode === 'y') V.y += d; else if (V.mode === 'q') { V.q += d; if (V.q > 4) { V.q = 1; V.y++; } if (V.q < 1) { V.q = 4; V.y--; } } else { V.m += d; if (V.m > 12) { V.m = 1; V.y++; } if (V.m < 1) { V.m = 12; V.y--; } } }
    else if (a === 'yr') { V.mode = 'y'; V.y = +v; lim = 50; }
    else if (a === 'more') lim += 50;
    else if (a === 'pe' || a === 'pi') P = { k: a === 'pe' ? 'e' : 'i' };
    else if (a === 'pt') P = { k: 't' }; else if (a === 'pb') P = { k: 'b', ym: nowYM() }; else if (a === 'pc') P = { k: 'c' };
    else if (a === 'x') P = null;
    else if (a === 'edit') { const o = await DB.get('cfentries', id); if (!o) return true; P = { k: o.t, id, o }; }
    else if (a === 'tedit') { const o = await DB.get('cftpls', id); if (!o) return true; P = { k: 't', id, o }; }
    else if (a === 'oke' || a === 'oki') { if ((await saveEntry(a === 'oke' ? 'e' : 'i')) !== true) return 'stay'; P = null; }
    else if (a === 'okt') { if ((await saveTpl()) !== true) return 'stay'; P = null; }
    else if (a === 'okb') { if ((await bring()) !== true) return 'stay'; P = null; }
    else if (a === 'cadd' || a === 'crok' || a === 'ctg') { const r = await catOp(a, id); if (r !== true) return r; }
    else if (a === 'cren') P = { k: 'c', ren: id }; else if (a === 'crx') P = { k: 'c' };
    else if (a === 'del') del = b.dataset.k + ':' + id; else if (a === 'dc') del = null;
    else if (a === 'dok') { await DB.del(b.dataset.k === 't' ? 'cftpls' : 'cfentries', id); del = null; msg = { t: '已刪除。' }; }
    else return false;
    return true;
  }
  // 表單裡會改變欄位的選項（自訂週期、帶入月份）需要重畫；先把已填的內容存成草稿
  const change = e => {
    if (!P) return false;
    if (P.k === 'b' && e.target.id === 'bm') { P.ym = e.target.value; return true; }
    if (P.k === 't' && e.target.id === 'f-e') { const d = draftOf(); P.draft = { n: d.n, a: d.a, c: d.c, t: d.t, e: d.e, ec: d.ec, day: d.day, start: d.start }; return true; }
    return false;
  };
  return { render, click, change, reset };
})();
