(function () {
  "use strict";

  const gs = {
    mode: "menu", // menu | typo | fill | scramble | match | quiz
    onlyUnmastered: false,
    fillMode: "choice", // choice | type
    quizDir: "w2m", // w2m | m2w
    round: null
  };

  function api() { return window.ZhVocab; }

  function poolWords() {
    const E = api();
    const all = E.getWords(E.getCurrentLevel());
    if (gs.onlyUnmastered) {
      const un = all.filter((w) => !E.isMastered(w.id));
      if (un.length >= 4) return un;
    }
    return all;
  }

  function shortMeaning(m) {
    return String(m || "").split(/[；;（(]/)[0].trim();
  }

  function maskText(sentence, answer, revealed) {
    const E = api();
    const raw = String(sentence || "");
    const ans = String(answer || "").trim();
    const idx = raw.indexOf(ans);
    if (idx < 0 || !ans) {
      return E.esc(raw) + ` <span class="blank-slot">${revealed ? E.esc(ans) : "＿＿"}</span>`;
    }
    const before = raw.slice(0, idx);
    const hit = raw.slice(idx, idx + ans.length);
    const after = raw.slice(idx + ans.length);
    return E.esc(before) + `<span class="blank-slot">${revealed ? E.esc(hit) : "&nbsp;&nbsp;"}</span>` + E.esc(after);
  }

  function sampleDistractors(target, pool, count, getKey) {
    const E = api();
    const tk = String(getKey(target)).trim();
    const sameCat = pool.filter((w) => w.id !== target.id && w.category === target.category && String(getKey(w)).trim() !== tk);
    const others = pool.filter((w) => w.id !== target.id && w.category !== target.category && String(getKey(w)).trim() !== tk);
    const list = E.shuffle(sameCat).concat(E.shuffle(others));
    const seen = new Set([tk]);
    const out = [];
    for (const c of list) {
      const k = String(getKey(c)).trim();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(c);
      if (out.length >= count) break;
    }
    return out;
  }

  function typoPool() {
    const E = api();
    const cur = E.getWords(E.getCurrentLevel()).filter((w) => Array.isArray(w.wrongCandidates) && w.wrongCandidates.length > 0);
    if (cur.length >= 4) return { items: cur, isAllStages: false };
    const all = E.getAllWords().filter((w) => Array.isArray(w.wrongCandidates) && w.wrongCandidates.length > 0);
    return { items: all, isAllStages: true };
  }

  function renderMenu(el) {
    const E = api();
    const lvl = E.getCurrentLevel();
    const words = E.getWords(lvl);
    const unCount = words.filter((w) => !E.isMastered(w.id)).length;
    const tInfo = typoPool();
    const scCount = E.getScrambles(lvl).length;

    el.innerHTML = `
      <div class="sub-bar">
        <span>${E.esc(E.getLevelLabel(lvl))}小遊戲 · ${words.length} 詞</span>
        <button type="button" class="mini-btn${gs.onlyUnmastered ? " active" : ""}" id="g-un" ${unCount < 4 ? "disabled" : ""}>只練未熟 (${unCount})</button>
      </div>
      <div class="game-menu">
        <button type="button" class="game-card-btn gc-typo" data-open="typo">
          <strong>錯別字捉蟲</strong>
          <span>${tInfo.isAllStages ? "跨階段精選易錯字" : "分辨形近字與錯別字"}（${tInfo.items.length} 題）</span>
        </button>
        <button type="button" class="game-card-btn gc-fill" data-open="fill">
          <strong>語境填空位</strong>
          <span>量詞、成語、文言句子填空（揀詞／打字）</span>
        </button>
        <button type="button" class="game-card-btn gc-scramble" data-open="scramble">
          <strong>四字詞／詩句重組</strong>
          <span>將打亂嘅字塊按次序撳返啱（${scCount} 關）</span>
        </button>
        <button type="button" class="game-card-btn gc-match" data-open="match">
          <strong>詞義／文言配對</strong>
          <span>6 組字詞同解釋連連看，邊撳邊讀</span>
        </button>
        <button type="button" class="game-card-btn gc-quiz" data-open="quiz">
          <strong>四選一快答（睇詞揀解 / 睇解揀詞）</strong>
          <span>10 題極速溫習，答錯可一撳重練錯題，完全離線運作</span>
        </button>
      </div>
    `;

    el.querySelector("#g-un").onclick = () => {
      gs.onlyUnmastered = !gs.onlyUnmastered;
      renderMenu(el);
    };
    el.querySelectorAll("[data-open]").forEach((b) => {
      b.onclick = () => openMode(b.getAttribute("data-open"));
    });
  }

  // ============================================================
  // GAME 1: 錯別字捉蟲 (Typo & Confusable Character Picker)
  // ============================================================
  function startTypo(custom) {
    const E = api();
    const info = typoPool();
    const source = custom || info.items;
    if (!source.length) { E.toast("暫時未有錯別字題目。"); return; }
    const picked = E.shuffle(source).slice(0, Math.min(10, source.length));
    const questions = picked.map((target) => {
      const opts = E.shuffle([target.answer].concat(target.wrongCandidates.slice(0, 2)));
      return { target, opts };
    });
    gs.mode = "typo";
    gs.round = { idx: 0, score: 0, chosen: null, wrongs: [], questions, isAllStages: info.isAllStages };
    render();
  }

  function renderTypo(el) {
    const E = api();
    const r = gs.round;
    if (r.idx >= r.questions.length) {
      renderResult(el, "錯別字捉蟲完成", r.score, r.questions.length, r.wrongs, () => startTypo(), r.wrongs.length ? () => startTypo(r.wrongs.map((x) => x.target)) : null);
      return;
    }
    const q = r.questions[r.idx];
    el.innerHTML = `
      <div class="game-stage">
        <div class="game-head">
          <button type="button" class="mini-btn" id="g-back">← 選單</button>
          <span class="pos-badge">${r.isAllStages ? "全階段易錯字" : E.esc(q.target.category)}</span>
          <span>${r.idx + 1} / ${r.questions.length}</span>
        </div>
        <div class="gp-box-en">
          <span class="sec-tag sec-tag-tip" style="margin-bottom:4px;">揀出正確寫法</span>
          <p class="game-prompt-sent">${maskText(q.target.example, q.target.answer, Boolean(r.chosen))}</p>
        </div>
        <div class="gp-box-zh">
          <span class="sec-tag sec-tag-zh" style="margin-right:5px;">意思</span>${E.esc(shortMeaning(q.target.meaning))}
        </div>
        <div class="quiz-options grid-3">
          ${q.opts.map((opt) => {
            let cls = "quiz-opt";
            if (r.chosen) {
              if (opt === q.target.answer) cls += " correct";
              else if (opt === r.chosen) cls += " wrong";
            }
            return `<button type="button" class="${cls}" data-topt="${E.esc(opt)}" ${r.chosen ? "disabled" : ""}>${E.esc(opt)}</button>`;
          }).join("")}
        </div>
        ${r.chosen ? `
          <p class="feedback-line ${r.chosen === q.target.answer ? "ok" : "err"}">
            ${r.chosen === q.target.answer ? "✓ 捉啱！" : `正確寫法係「${E.esc(q.target.answer)}」。`}
            ${q.target.tip ? `<br>${E.esc(q.target.tip)}` : ""}
          </p>
          <div style="margin-top:11px;display:flex;justify-content:space-between;align-items:center;">
            <button type="button" class="speak-btn" id="g-sp">🔊 讀句</button>
            <button type="button" class="btn-primary" id="g-next">${r.idx + 1 === r.questions.length ? "睇成績" : "下一題 →"}</button>
          </div>
        ` : ""}
      </div>
    `;
    el.querySelector("#g-back").onclick = backToMenu;
    el.querySelectorAll("[data-topt]").forEach((btn) => {
      btn.onclick = () => {
        if (r.chosen) return;
        const val = btn.getAttribute("data-topt");
        r.chosen = val;
        if (val === q.target.answer) { r.score += 1; E.setMastered(q.target.id, true); }
        else r.wrongs.push({ target: q.target, label: `${q.target.answer}（唔好寫 ${q.target.wrongCandidates[0]}）— ${q.target.meaning}` });
        renderTypo(el);
      };
    });
    const sp = el.querySelector("#g-sp");
    if (sp) sp.onclick = () => E.speakZh(q.target.example);
    const nxt = el.querySelector("#g-next");
    if (nxt) nxt.onclick = () => { r.idx += 1; r.chosen = null; renderTypo(el); };
  }

  // ============================================================
  // GAME 2: 語境填空位 (Fill-in-the-blank: Choice or Typing)
  // ============================================================
  function startFill(custom) {
    const E = api();
    const pool = poolWords().filter((w) => w.example && w.answer);
    if (pool.length < 4) { E.toast("需要最少 4 條例句。"); return; }
    const picked = E.shuffle(custom || pool).slice(0, Math.min(8, pool.length));
    const questions = picked.map((target) => {
      const dist = sampleDistractors(target, pool, 3, (w) => w.answer);
      const bank = E.shuffle([target.answer].concat(dist.map((d) => d.answer)));
      return { target, bank };
    });
    gs.mode = "fill";
    gs.round = { idx: 0, score: 0, answered: false, isCorrect: false, chosenText: "", hint: false, wrongs: [], questions };
    render();
  }

  function renderFill(el) {
    const E = api();
    const r = gs.round;
    if (r.idx >= r.questions.length) {
      renderResult(el, "語境填空完成", r.score, r.questions.length, r.wrongs, () => startFill(), r.wrongs.length ? () => startFill(r.wrongs.map((x) => x.target)) : null);
      return;
    }
    const q = r.questions[r.idx];
    const isChoice = gs.fillMode === "choice";
    const ansLen = [...q.target.answer].length;
    const hintStr = [...q.target.answer].map((ch, i) => (i === 0 ? ch : "□")).join(" ");

    el.innerHTML = `
      <div class="game-stage">
        <div class="game-head">
          <button type="button" class="mini-btn" id="g-back">← 選單</button>
          <div class="seg">
            <button type="button" data-fm="choice" aria-pressed="${isChoice}">揀詞</button>
            <button type="button" data-fm="type" aria-pressed="${!isChoice}">打字</button>
          </div>
          <span>${r.idx + 1} / ${r.questions.length}</span>
        </div>
        <div class="gp-box-en">
          <span class="sec-tag sec-tag-ex" style="margin-bottom:4px;">${E.esc(q.target.category)}</span>
          <p class="game-prompt-sent">${maskText(q.target.example, q.target.answer, r.answered)}</p>
          ${q.target.source ? `<p class="game-prompt-sub">出處：${E.esc(q.target.source)}</p>` : ""}
        </div>
        <div class="gp-box-zh">
          <span class="sec-tag sec-tag-zh" style="margin-right:6px;">提示</span>${E.esc(q.target.meaning)}
        </div>
        ${isChoice ? `
          <div class="quiz-options grid-2">
            ${q.bank.map((opt) => {
              let cls = "quiz-opt";
              if (r.answered) {
                if (opt === q.target.answer) cls += " correct";
                else if (opt === r.chosenText) cls += " wrong";
              }
              return `<button type="button" class="${cls}" data-fopt="${E.esc(opt)}" ${r.answered ? "disabled" : ""}>${E.esc(opt)}</button>`;
            }).join("")}
          </div>
        ` : `
          <form class="spell-form" id="fill-form">
            <input type="text" class="spell-input${r.answered ? (r.isCorrect ? " correct" : " wrong") : ""}" id="fill-input" placeholder="輸入正確中文…" value="${E.esc(r.chosenText)}" ${r.answered ? "disabled" : ""} />
            <button type="submit" class="btn-primary" ${r.answered ? "disabled" : ""}>核對</button>
          </form>
          ${!r.answered ? `
            <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;">
              <button type="button" class="mini-btn" id="f-hint">${r.hint ? `提示：${E.esc(hintStr)}` : "顯示首字提示"}</button>
              <span style="font-size:0.8rem;color:var(--muted);">共 ${ansLen} 字</span>
            </div>
          ` : ""}
        `}
        ${r.answered ? `
          <p class="feedback-line ${r.isCorrect ? "ok" : "err"}">
            ${r.isCorrect ? "✓ 答啱！" : `正確答案：<strong>${E.esc(q.target.answer)}</strong>`}
            ${q.target.classicalNote || q.target.tip ? `<br>${E.esc(q.target.classicalNote || q.target.tip)}` : ""}
          </p>
          <div style="margin-top:11px;display:flex;justify-content:space-between;align-items:center;">
            <button type="button" class="speak-btn" id="g-sp">🔊 讀句</button>
            <button type="button" class="btn-primary" id="g-next">${r.idx + 1 === r.questions.length ? "睇成績" : "下一題 →"}</button>
          </div>
        ` : ""}
      </div>
    `;

    el.querySelector("#g-back").onclick = backToMenu;
    el.querySelectorAll("[data-fm]").forEach((b) => {
      b.onclick = () => { gs.fillMode = b.getAttribute("data-fm"); startFill(); };
    });

    function check(val) {
      if (r.answered) return;
      const clean = String(val || "").trim();
      if (!clean) return;
      r.answered = true;
      r.chosenText = clean;
      r.isCorrect = clean === q.target.answer;
      if (r.isCorrect) { r.score += 1; E.setMastered(q.target.id, true); }
      else r.wrongs.push({ target: q.target, label: `${q.target.answer} — ${q.target.meaning}` });
      E.speakZh(q.target.example);
      renderFill(el);
    }

    el.querySelectorAll("[data-fopt]").forEach((b) => {
      b.onclick = () => check(b.getAttribute("data-fopt"));
    });
    const form = el.querySelector("#fill-form");
    if (form) {
      const inp = el.querySelector("#fill-input");
      if (!r.answered && inp) setTimeout(() => inp.focus(), 40);
      form.onsubmit = (e) => { e.preventDefault(); check(inp ? inp.value : ""); };
    }
    const hb = el.querySelector("#f-hint");
    if (hb) hb.onclick = () => { r.hint = true; renderFill(el); };
    const sp = el.querySelector("#g-sp");
    if (sp) sp.onclick = () => E.speakZh(q.target.example);
    const nxt = el.querySelector("#g-next");
    if (nxt) nxt.onclick = () => {
      r.idx += 1; r.answered = false; r.isCorrect = false; r.chosenText = ""; r.hint = false;
      renderFill(el);
    };
  }

  // ============================================================
  // GAME 3: 四字詞／詩句重組拼圖 (Tile Reordering)
  // ============================================================
  function startScramble() {
    const E = api();
    const list = E.getScrambles(E.getCurrentLevel());
    if (!list.length) { E.toast("呢個階段暫時未有重組題目。"); return; }
    const questions = E.shuffle(list).map((p) => {
      const chars = [...p.text];
      let pool = E.shuffle(chars.map((ch, idx) => ({ id: `${p.id}-${idx}`, ch })));
      // Ensure it is visibly scrambled when length > 1
      if (chars.length > 1 && pool.map((x) => x.ch).join("") === p.text) {
        const tmp = pool[0]; pool[0] = pool[1]; pool[1] = tmp;
      }
      return { puzzle: p, chars, pool };
    });
    gs.mode = "scramble";
    gs.round = { idx: 0, score: 0, picked: [], status: "playing", wrongs: [], questions };
    render();
  }

  function renderScramble(el) {
    const E = api();
    const r = gs.round;
    if (r.idx >= r.questions.length) {
      renderResult(el, "詞句重組完成", r.score, r.questions.length, r.wrongs, startScramble, null);
      return;
    }
    const q = r.questions[r.idx];
    const usedIds = new Set(r.picked.map((x) => x.id));

    el.innerHTML = `
      <div class="game-stage">
        <div class="game-head">
          <button type="button" class="mini-btn" id="g-back">← 選單</button>
          <span class="pos-badge">${E.esc(q.puzzle.kind)}</span>
          <span>${r.idx + 1} / ${r.questions.length}</span>
        </div>
        <div class="gp-box-zh">
          <span class="sec-tag sec-tag-zh" style="margin-right:6px;">提示</span>${E.esc(q.puzzle.hint)}
        </div>
        <div class="scramble-slots" aria-label="已選次序">
          ${q.chars.map((_, i) => {
            const p = r.picked[i];
            let cls = "scramble-slot";
            if (!p) cls += " is-empty";
            else if (r.status === "ok") cls += " correct";
            else if (r.status === "err") cls += " wrong";
            return `<button type="button" class="${cls}" data-slot-idx="${i}" ${!p || r.status !== "playing" ? "disabled" : ""}>${p ? E.esc(p.ch) : "·"}</button>`;
          }).join("")}
        </div>
        <div class="scramble-pool" aria-label="字塊選項">
          ${q.pool.map((tile) => `
            <button type="button" class="scramble-tile" data-tile-id="${E.esc(tile.id)}" ${usedIds.has(tile.id) || r.status !== "playing" ? "disabled" : ""}>${E.esc(tile.ch)}</button>
          `).join("")}
        </div>
        ${r.status === "playing" ? `
          <div style="display:flex;justify-content:center;gap:8px;">
            <button type="button" class="mini-btn" id="sc-clear" ${r.picked.length === 0 ? "disabled" : ""}>重排呢題</button>
            <button type="button" class="mini-btn" id="sc-reveal">睇答案</button>
          </div>
        ` : `
          <p class="feedback-line ${r.status === "ok" ? "ok" : "err"}" style="text-align:center;">
            ${r.status === "ok" ? `✓ 拼啱：「${E.esc(q.puzzle.text)}」` : `正確次序係：「${E.esc(q.puzzle.text)}」`}
          </p>
          <div style="margin-top:11px;display:flex;justify-content:space-between;align-items:center;">
            <button type="button" class="speak-btn" id="g-sp">🔊 讀出</button>
            <button type="button" class="btn-primary" id="g-next">${r.idx + 1 === r.questions.length ? "睇成績" : "下一關 →"}</button>
          </div>
        `}
      </div>
    `;

    el.querySelector("#g-back").onclick = backToMenu;
    el.querySelectorAll("[data-tile-id]").forEach((btn) => {
      btn.onclick = () => {
        if (r.status !== "playing") return;
        const tid = btn.getAttribute("data-tile-id");
        const tile = q.pool.find((x) => x.id === tid);
        if (!tile || usedIds.has(tid)) return;
        r.picked.push(tile);
        if (r.picked.length === q.chars.length) {
          const attempt = r.picked.map((x) => x.ch).join("");
          if (attempt === q.puzzle.text) {
            r.status = "ok";
            r.score += 1;
            E.speakZh(q.puzzle.text);
          } else {
            r.status = "err";
            r.wrongs.push({ label: `${q.puzzle.text}（${q.puzzle.hint}）` });
          }
        }
        renderScramble(el);
      };
    });
    el.querySelectorAll("[data-slot-idx]").forEach((btn) => {
      btn.onclick = () => {
        if (r.status !== "playing") return;
        const i = Number(btn.getAttribute("data-slot-idx"));
        r.picked.splice(i, 1);
        renderScramble(el);
      };
    });
    const clr = el.querySelector("#sc-clear");
    if (clr) clr.onclick = () => { r.picked = []; renderScramble(el); };
    const rev = el.querySelector("#sc-reveal");
    if (rev) rev.onclick = () => {
      r.picked = q.chars.map((ch, i) => ({ id: `ans-${i}`, ch }));
      r.status = "err";
      r.wrongs.push({ label: `${q.puzzle.text}（${q.puzzle.hint}）` });
      E.speakZh(q.puzzle.text);
      renderScramble(el);
    };
    const sp = el.querySelector("#g-sp");
    if (sp) sp.onclick = () => E.speakZh(q.puzzle.text);
    const nxt = el.querySelector("#g-next");
    if (nxt) nxt.onclick = () => { r.idx += 1; r.picked = []; r.status = "playing"; renderScramble(el); };
  }

  // ============================================================
  // GAME 4: 詞義／文言配對 (6-Pair Match)
  // ============================================================
  function startMatch() {
    const E = api();
    const pool = poolWords();
    if (pool.length < 4) { E.toast("需要最少 4 個詞語先可以玩配對。"); return; }
    const picked = E.shuffle(pool).slice(0, Math.min(6, pool.length));
    const tiles = [];
    for (const w of picked) {
      tiles.push({ key: w.id, side: "w", text: w.word, uid: `w:${w.id}` });
      tiles.push({ key: w.id, side: "m", text: shortMeaning(w.meaning), uid: `m:${w.id}` });
    }
    gs.mode = "match";
    gs.round = {
      tiles: E.shuffle(tiles), totalPairs: picked.length, matched: {}, selected: null,
      wrongPair: [], moves: 0, startedAt: Date.now(), finishedSec: null
    };
    render();
  }

  function renderMatch(el) {
    const E = api();
    const r = gs.round;
    const count = Object.keys(r.matched).length;
    const done = count === r.totalPairs;
    if (done && r.finishedSec == null) r.finishedSec = Math.max(1, Math.round((Date.now() - r.startedAt) / 1000));

    el.innerHTML = `
      <div class="game-stage">
        <div class="game-head">
          <button type="button" class="mini-btn" id="g-back">← 選單</button>
          <span>配對 ${count} / ${r.totalPairs}</span>
          <span>步數 ${r.moves}</span>
        </div>
        ${done ? `
          <div class="result-box">
            <p class="game-prompt-sub">全部配對成功！</p>
            <p class="result-score">${r.finishedSec} 秒</p>
            <p class="game-prompt-sub">總共行咗 ${r.moves} 步</p>
            <div style="display:flex;gap:8px;justify-content:center;margin-top:14px;">
              <button type="button" class="btn-outline" id="m-menu">返選單</button>
              <button type="button" class="btn-primary" id="m-again">再玩一局</button>
            </div>
          </div>
        ` : `
          <p class="game-prompt-sub" style="margin:0 0 11px;">撳一個藍色字詞，再撳對應嘅金色解釋。</p>
          <div class="match-grid">
            ${r.tiles.map((t) => {
              let cls = "match-tile";
              if (t.side === "w") cls += " is-word";
              if (r.matched[t.key]) cls += " is-matched";
              if (r.selected && r.selected.uid === t.uid) cls += " is-selected";
              if (r.wrongPair.includes(t.uid)) cls += " is-wrong";
              return `<button type="button" class="${cls}" data-uid="${E.esc(t.uid)}" ${r.matched[t.key] ? "disabled" : ""}>${E.esc(t.text)}</button>`;
            }).join("")}
          </div>
        `}
      </div>
    `;
    el.querySelector("#g-back").onclick = backToMenu;
    if (done) {
      el.querySelector("#m-menu").onclick = backToMenu;
      el.querySelector("#m-again").onclick = startMatch;
      return;
    }
    el.querySelectorAll("[data-uid]").forEach((btn) => {
      btn.onclick = () => {
        if (r.wrongPair.length) return;
        const tile = r.tiles.find((t) => t.uid === btn.getAttribute("data-uid"));
        if (!tile || r.matched[tile.key]) return;
        if (tile.side === "w") E.speakZh(tile.text);
        if (!r.selected) { r.selected = tile; renderMatch(el); return; }
        if (r.selected.uid === tile.uid) { r.selected = null; renderMatch(el); return; }
        r.moves += 1;
        if (r.selected.key === tile.key && r.selected.side !== tile.side) {
          r.matched[tile.key] = true;
          E.setMastered(tile.key, true);
          r.selected = null;
          renderMatch(el);
        } else {
          r.wrongPair = [r.selected.uid, tile.uid];
          r.selected = null;
          renderMatch(el);
          setTimeout(() => { if (gs.round === r) { r.wrongPair = []; renderMatch(el); } }, 460);
        }
      };
    });
  }

  // ============================================================
  // GAME 5: 四選一快答 (Quick Quiz)
  // ============================================================
  function startQuiz(custom) {
    const E = api();
    const pool = poolWords();
    if (pool.length < 4) { E.toast("需要最少 4 個詞語。"); return; }
    const picked = E.shuffle(custom || pool).slice(0, Math.min(10, pool.length));
    const getKey = gs.quizDir === "w2m" ? (w) => shortMeaning(w.meaning) : (w) => w.word;
    const questions = picked.map((target) => ({
      target,
      options: E.shuffle([target].concat(sampleDistractors(target, pool, 3, getKey)))
    }));
    gs.mode = "quiz";
    gs.round = { idx: 0, score: 0, chosenId: null, wrongs: [], questions };
    render();
  }

  function renderQuiz(el) {
    const E = api();
    const r = gs.round;
    if (r.idx >= r.questions.length) {
      renderResult(el, "四選一快答完成", r.score, r.questions.length, r.wrongs, () => startQuiz(), r.wrongs.length ? () => startQuiz(r.wrongs.map((x) => x.target)) : null);
      return;
    }
    const q = r.questions[r.idx];
    const isW2M = gs.quizDir === "w2m";

    el.innerHTML = `
      <div class="game-stage">
        <div class="game-head">
          <button type="button" class="mini-btn" id="g-back">← 選單</button>
          <div class="seg">
            <button type="button" data-qdir="w2m" aria-pressed="${isW2M}">睇詞揀解</button>
            <button type="button" data-qdir="m2w" aria-pressed="${!isW2M}">睇解揀詞</button>
          </div>
          <span>${r.idx + 1} / ${r.questions.length}</span>
        </div>
        <div class="${isW2M ? "gp-box-en" : "gp-box-zh"}">
          <span class="sec-tag ${isW2M ? "sec-tag-word" : "sec-tag-zh"}" style="margin-bottom:4px;">${isW2M ? E.esc(q.target.category) : "解釋"}</span>
          <p class="game-prompt-big" style="${isW2M ? "" : "font-size:1.18rem;font-family:var(--font-sans);"}">${E.esc(isW2M ? q.target.word : shortMeaning(q.target.meaning))}</p>
          ${isW2M && q.target.source ? `<p class="game-prompt-sub">出處：${E.esc(q.target.source)}</p>` : ""}
          ${isW2M ? `<button type="button" class="speak-btn" id="q-sp" style="margin-top:8px;">🔊 讀音</button>` : ""}
        </div>
        <div class="quiz-options${isW2M ? "" : " grid-2"}">
          ${q.options.map((opt) => {
            let cls = "quiz-opt";
            if (r.chosenId) {
              if (opt.id === q.target.id) cls += " correct";
              else if (opt.id === r.chosenId) cls += " wrong";
            }
            return `<button type="button" class="${cls}" data-ans="${E.esc(opt.id)}" ${r.chosenId ? "disabled" : ""}>${E.esc(isW2M ? shortMeaning(opt.meaning) : opt.word)}</button>`;
          }).join("")}
        </div>
        ${r.chosenId ? `
          <p class="feedback-line ${r.chosenId === q.target.id ? "ok" : "err"}">
            ${r.chosenId === q.target.id ? "✓ 答啱！" : `正確答案：${E.esc(q.target.word)} — ${E.esc(q.target.meaning)}`}
            ${q.target.classicalNote || q.target.tip ? `<br>${E.esc(q.target.classicalNote || q.target.tip)}` : ""}
          </p>
          <div style="margin-top:11px;text-align:right;">
            <button type="button" class="btn-primary" id="g-next">${r.idx + 1 === r.questions.length ? "睇成績" : "下一題 →"}</button>
          </div>
        ` : ""}
      </div>
    `;

    el.querySelector("#g-back").onclick = backToMenu;
    el.querySelectorAll("[data-qdir]").forEach((b) => {
      b.onclick = () => { gs.quizDir = b.getAttribute("data-qdir"); startQuiz(); };
    });
    const sp = el.querySelector("#q-sp");
    if (sp) sp.onclick = () => E.speakZh(q.target.word);
    el.querySelectorAll("[data-ans]").forEach((b) => {
      b.onclick = () => {
        if (r.chosenId) return;
        const cid = b.getAttribute("data-ans");
        r.chosenId = cid;
        if (cid === q.target.id) { r.score += 1; E.setMastered(q.target.id, true); }
        else r.wrongs.push({ target: q.target, label: `${q.target.word} — ${q.target.meaning}` });
        E.speakZh(q.target.word);
        renderQuiz(el);
      };
    });
    const nxt = el.querySelector("#g-next");
    if (nxt) nxt.onclick = () => { r.idx += 1; r.chosenId = null; renderQuiz(el); };
  }

  function renderResult(el, title, score, total, wrongs, onRetry, onRetryWrong) {
    const E = api();
    const pct = total ? Math.round((score / total) * 100) : 0;
    const cheer = pct === 100 ? "滿分！非常犀利！" : pct >= 70 ? "成績好好，繼續加油！" : "再玩多次會越嚟越熟！";
    el.innerHTML = `
      <div class="game-stage">
        <div class="result-box">
          <p class="game-prompt-sub">${E.esc(title)}</p>
          <p class="result-score">${score} / ${total}</p>
          <p class="game-prompt-sub">${cheer}</p>
          ${wrongs.length ? `<ul class="wrong-list">${wrongs.map((w) => `<li>${E.esc(w.label)}</li>`).join("")}</ul>` : ""}
          <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:14px;">
            <button type="button" class="btn-outline" id="r-menu">返選單</button>
            ${onRetryWrong ? `<button type="button" class="btn-outline" id="r-wrong">重練錯題 (${wrongs.length})</button>` : ""}
            <button type="button" class="btn-primary" id="r-again">再玩一局</button>
          </div>
        </div>
      </div>
    `;
    el.querySelector("#r-menu").onclick = backToMenu;
    el.querySelector("#r-again").onclick = onRetry;
    const rw = el.querySelector("#r-wrong");
    if (rw && onRetryWrong) rw.onclick = onRetryWrong;
  }

  function backToMenu() {
    api().stopSpeech();
    gs.mode = "menu";
    gs.round = null;
    render();
  }

  function openMode(mode) {
    if (mode === "typo") startTypo();
    else if (mode === "fill") startFill();
    else if (mode === "scramble") startScramble();
    else if (mode === "match") startMatch();
    else if (mode === "quiz") startQuiz();
    else backToMenu();
  }

  function render() {
    const el = document.getElementById("view-game");
    if (!el) return;
    if (gs.mode === "typo") renderTypo(el);
    else if (gs.mode === "fill") renderFill(el);
    else if (gs.mode === "scramble") renderScramble(el);
    else if (gs.mode === "match") renderMatch(el);
    else if (gs.mode === "quiz") renderQuiz(el);
    else renderMenu(el);
  }

  window.ZhGames = {
    render,
    openMode,
    onLevelChange: () => { gs.mode = "menu"; gs.round = null; }
  };
})();
