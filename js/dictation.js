(function () {
  "use strict";

  const ds = {
    phase: "setup", // setup | run | done
    onlyUnmastered: false,
    count: 10, // 5 | 10 | 0 (all)
    repeats: 2,
    pauseSec: 5, // 0 = manual
    readExample: true,
    showPad: true,
    items: [],
    idx: 0,
    revealed: false,
    score: 0,
    wrongs: [],
    timerId: null,
    remainSec: 0,
    runToken: 0,
    padStrokes: [],
    curStroke: null
  };

  function api() { return window.ZhVocab; }

  function clearCountdown() {
    if (ds.timerId) { clearInterval(ds.timerId); ds.timerId = null; }
    ds.remainSec = 0;
  }

  function stopDictationSpeech() {
    ds.runToken += 1;
    clearCountdown();
    api().stopSpeech(true);
  }

  function poolWords() {
    const E = api();
    const all = E.getWords(E.getCurrentLevel());
    if (ds.onlyUnmastered) {
      const un = all.filter((w) => !E.isMastered(w.id));
      if (un.length > 0) return un;
    }
    return all;
  }

  function waitMs(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function speakCurrentWord(autoExample) {
    const E = api();
    const item = ds.items[ds.idx];
    if (!item) return;
    stopDictationSpeech();
    const myTok = ds.runToken;

    for (let i = 0; i < ds.repeats; i += 1) {
      if (myTok !== ds.runToken) return;
      await E.speakPromise(item.word);
      if (myTok !== ds.runToken) return;
      if (i < ds.repeats - 1) await waitMs(850);
    }

    if (autoExample && ds.readExample && item.example && myTok === ds.runToken) {
      await waitMs(700);
      if (myTok !== ds.runToken) return;
      await E.speakPromise(item.example);
    }

    if (myTok === ds.runToken && ds.pauseSec > 0 && !ds.revealed) {
      startCountdown(myTok);
    }
  }

  function startCountdown(myTok) {
    clearCountdown();
    ds.remainSec = ds.pauseSec;
    updateCountdownEl();
    ds.timerId = setInterval(() => {
      if (myTok !== ds.runToken || ds.revealed) {
        clearCountdown();
        return;
      }
      ds.remainSec -= 1;
      updateCountdownEl();
      if (ds.remainSec <= 0) {
        clearCountdown();
      }
    }, 1000);
  }

  function updateCountdownEl() {
    const el = document.getElementById("dict-countdown");
    if (!el) return;
    if (ds.remainSec > 0) {
      el.hidden = false;
      el.textContent = `書寫時間：${ds.remainSec} 秒`;
    } else {
      el.hidden = true;
    }
  }

  function bindScratchPad(canvas) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(260, Math.round((rect.width || 320) * dpr));
    canvas.height = Math.max(120, Math.round((rect.height || 150) * dpr));
    const ctx = canvas.getContext("2d");

    function redraw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "#2b3a4a";
      ctx.lineWidth = Math.round(5.5 * dpr);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const s of ds.padStrokes) {
        if (!s.length) continue;
        ctx.beginPath();
        ctx.moveTo(s[0].x, s[0].y);
        for (let i = 1; i < s.length; i += 1) ctx.lineTo(s[i].x, s[i].y);
        ctx.stroke();
      }
    }
    function pt(e) {
      const r = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - r.left) / (r.width || 1)) * canvas.width,
        y: ((e.clientY - r.top) / (r.height || 1)) * canvas.height
      };
    }
    redraw();
    canvas.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      ds.curStroke = [pt(e)];
      ds.padStrokes.push(ds.curStroke);
      redraw();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!ds.curStroke) return;
      e.preventDefault();
      ds.curStroke.push(pt(e));
      redraw();
    });
    const end = () => { ds.curStroke = null; };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);

    const clr = document.getElementById("d-pad-clear");
    if (clr) clr.onclick = () => { ds.padStrokes = []; redraw(); };
    const undo = document.getElementById("d-pad-undo");
    if (undo) undo.onclick = () => { ds.padStrokes.pop(); redraw(); };
  }

  function startSession(customItems) {
    const E = api();
    const pool = customItems || E.shuffle(poolWords());
    if (!pool.length) { E.toast("暫時未有可默寫嘅詞語。"); return; }
    const limit = (!customItems && ds.count > 0) ? ds.count : pool.length;
    ds.items = pool.slice(0, limit);
    ds.idx = 0;
    ds.score = 0;
    ds.wrongs = [];
    ds.revealed = false;
    ds.padStrokes = [];
    ds.phase = "run";
    render();
    speakCurrentWord(true);
  }

  function renderSetup(el) {
    const E = api();
    const all = E.getWords(E.getCurrentLevel());
    const unCount = all.filter((w) => !E.isMastered(w.id)).length;
    const langLabel = E.getVoiceLang() === "yue" ? "廣東話" : "普通話";

    el.innerHTML = `
      <div class="dict-stage">
        <div class="block-meaning" style="margin:0;">
          <span class="sec-tag sec-tag-zh">默書聽寫模式</span>
          <p style="margin:4px 0 0;font-size:0.92rem;line-height:1.5;color:var(--body);">
            自動隱藏字詞，只讀出讀音同例句。可以喺紙上寫完再揭曉核對，或者直接用下面螢幕草稿板試寫！
          </p>
        </div>

        <div class="dict-row">
          <span class="dict-label">範圍（${E.esc(E.getLevelLabel(E.getCurrentLevel()))}）</span>
          <div class="seg">
            <button type="button" data-dscope="all" aria-pressed="${!ds.onlyUnmastered}">全部 (${all.length})</button>
            <button type="button" data-dscope="un" aria-pressed="${ds.onlyUnmastered}" ${unCount === 0 ? "disabled" : ""}>只默未熟 (${unCount})</button>
          </div>
        </div>

        <div class="dict-row">
          <span class="dict-label">題數</span>
          <div class="seg">
            <button type="button" data-dcnt="5" aria-pressed="${ds.count === 5}">5 題</button>
            <button type="button" data-dcnt="10" aria-pressed="${ds.count === 10}">10 題</button>
            <button type="button" data-dcnt="0" aria-pressed="${ds.count === 0}">全部</button>
          </div>
        </div>

        <div class="dict-row">
          <span class="dict-label">每題讀幾次</span>
          <div class="seg">
            <button type="button" data-drep="1" aria-pressed="${ds.repeats === 1}">1 次</button>
            <button type="button" data-drep="2" aria-pressed="${ds.repeats === 2}">2 次</button>
            <button type="button" data-drep="3" aria-pressed="${ds.repeats === 3}">3 次</button>
          </div>
        </div>

        <div class="dict-row">
          <span class="dict-label">倒數停頓</span>
          <div class="seg">
            <button type="button" data-dpause="0" aria-pressed="${ds.pauseSec === 0}">手動</button>
            <button type="button" data-dpause="5" aria-pressed="${ds.pauseSec === 5}">5 秒</button>
            <button type="button" data-dpause="8" aria-pressed="${ds.pauseSec === 8}">8 秒</button>
            <button type="button" data-dpause="12" aria-pressed="${ds.pauseSec === 12}">12 秒</button>
          </div>
        </div>

        <div class="dict-row">
          <span class="dict-label">附加功能</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="mini-btn${ds.readExample ? " active" : ""}" id="d-tog-ex">自動讀例句：${ds.readExample ? "開" : "關"}</button>
            <button type="button" class="mini-btn${ds.showPad ? " active" : ""}" id="d-tog-pad">螢幕草稿：${ds.showPad ? "開" : "關"}</button>
          </div>
        </div>

        <p class="writer-note">
          目前朗讀語言：<strong>${langLabel}</strong>（可於右上角「管理」切換）。如遇到瀏覽器讀錯個別文言音，揭曉時可對照粵拼／拼音。
        </p>

        <button type="button" class="btn-primary" id="d-start" style="min-height:46px;font-size:1rem;">▶ 開始默書</button>
      </div>
    `;

    el.querySelectorAll("[data-dscope]").forEach((b) => {
      b.onclick = () => { ds.onlyUnmastered = b.getAttribute("data-dscope") === "un"; renderSetup(el); };
    });
    el.querySelectorAll("[data-dcnt]").forEach((b) => {
      b.onclick = () => { ds.count = Number(b.getAttribute("data-dcnt")); renderSetup(el); };
    });
    el.querySelectorAll("[data-drep]").forEach((b) => {
      b.onclick = () => { ds.repeats = Number(b.getAttribute("data-drep")); renderSetup(el); };
    });
    el.querySelectorAll("[data-dpause]").forEach((b) => {
      b.onclick = () => { ds.pauseSec = Number(b.getAttribute("data-dpause")); renderSetup(el); };
    });
    el.querySelector("#d-tog-ex").onclick = () => { ds.readExample = !ds.readExample; renderSetup(el); };
    el.querySelector("#d-tog-pad").onclick = () => { ds.showPad = !ds.showPad; renderSetup(el); };
    el.querySelector("#d-start").onclick = () => startSession();
  }

  function renderRun(el) {
    const E = api();
    const item = ds.items[ds.idx];
    const charLen = [...item.word].filter((c) => c.trim()).length;

    el.innerHTML = `
      <div class="dict-stage">
        <div class="game-head" style="margin-bottom:2px;">
          <button type="button" class="mini-btn" id="d-exit">← 結束返回</button>
          <span class="pos-badge">${E.esc(item.category)}</span>
          <span>第 ${ds.idx + 1} / ${ds.items.length} 題</span>
        </div>

        ${!ds.revealed ? `
          <div class="dict-hidden-box">
            <span class="sec-tag sec-tag-word">留心聽讀音</span>
            <p class="dict-big-q">${"□ ".repeat(Math.min(charLen, 6)).trim()}</p>
            <span class="rad-meta">共 ${charLen} 個字${item.radical ? `・部首參考：${E.esc(item.radical)}` : ""}</span>
            <span class="dict-countdown" id="dict-countdown" hidden></span>
            <div class="front-btn-row">
              <button type="button" class="speak-btn" id="d-replay">🔊 再讀字詞</button>
              ${item.example ? `<button type="button" class="speak-btn speak-blue" id="d-play-ex">🔊 讀例句</button>` : ""}
            </div>
          </div>
        ` : `
          <div class="back-sections">
            <div class="block-word">
              <div class="block-word-main">
                <span class="sec-tag sec-tag-word">答案</span>
                <p class="block-word-text">${E.esc(item.word)}</p>
                <div class="phonetic-row" style="justify-content:flex-start;margin-top:4px;">
                  ${E.phoneticHtml(item)}
                </div>
              </div>
              <div style="display:flex;flex-direction:column;gap:5px;align-items:flex-end;">
                <button type="button" class="speak-btn" id="d-replay">🔊 再讀</button>
                <button type="button" class="mini-btn" id="d-to-writer">練筆順 →</button>
              </div>
            </div>
            <div class="block-meaning">
              <span class="sec-tag sec-tag-zh">解釋</span>
              <p class="card-meaning" style="font-size:1.08rem;">${E.esc(item.meaning)}</p>
            </div>
            ${item.example ? `
              <div class="block-example">
                <span class="sec-tag sec-tag-ex" style="margin-bottom:3px;">例句／原文</span>
                <p class="card-example-txt">${E.esc(item.example)}</p>
                ${item.source ? `<p class="card-ex-src">出處：${E.esc(item.source)}</p>` : ""}
              </div>
            ` : ""}
            ${item.tip || item.classicalNote ? `
              <div class="block-tip">
                <span class="sec-tag sec-tag-tip">貼士</span>
                <span>${E.esc(item.classicalNote || item.tip)}</span>
              </div>
            ` : ""}
          </div>
        `}

        ${ds.showPad ? `
          <div class="dict-pad-wrap">
            <div style="width:100%;display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:0.82rem;color:var(--muted);font-weight:600;">手寫草稿板（核對自己寫嘅字）</span>
              <div style="display:flex;gap:5px;">
                <button type="button" class="mini-btn" id="d-pad-undo">復原</button>
                <button type="button" class="mini-btn danger-text" id="d-pad-clear">清除</button>
              </div>
            </div>
            <canvas id="dict-pad-canvas" class="dict-pad-canvas" aria-label="默寫手寫草稿板"></canvas>
          </div>
        ` : ""}

        ${!ds.revealed ? `
          <button type="button" class="btn-primary" id="d-reveal" style="min-height:46px;font-size:0.98rem;">揭曉答案</button>
        ` : `
          <div class="mastery-row" style="margin-top:2px;">
            <button type="button" class="btn-review" id="d-wrong">寫錯（再練）</button>
            <button type="button" class="btn-know" id="d-right">✓ 寫啱（已記住）</button>
          </div>
        `}
      </div>
    `;

    el.querySelector("#d-exit").onclick = () => {
      stopDictationSpeech();
      ds.phase = "setup";
      render();
    };
    const rep = el.querySelector("#d-replay");
    if (rep) rep.onclick = () => speakCurrentWord(false);
    const exBtn = el.querySelector("#d-play-ex");
    if (exBtn) exBtn.onclick = () => E.speakZh(item.example);

    if (ds.showPad) {
      const c = el.querySelector("#dict-pad-canvas");
      if (c) bindScratchPad(c);
    }

    if (!ds.revealed) {
      el.querySelector("#d-reveal").onclick = () => {
        stopDictationSpeech();
        ds.revealed = true;
        renderRun(el);
      };
    } else {
      const tw = el.querySelector("#d-to-writer");
      if (tw) tw.onclick = () => { if (window.ZhWriter) window.ZhWriter.openWord(item.word); };
      el.querySelector("#d-wrong").onclick = () => {
        E.setMastered(item.id, false);
        ds.wrongs.push(item);
        nextItem();
      };
      el.querySelector("#d-right").onclick = () => {
        ds.score += 1;
        E.setMastered(item.id, true);
        nextItem();
      };
    }
  }

  function nextItem() {
    ds.idx += 1;
    ds.revealed = false;
    ds.padStrokes = [];
    if (ds.idx >= ds.items.length) {
      stopDictationSpeech();
      ds.phase = "done";
      render();
    } else {
      render();
      speakCurrentWord(true);
    }
  }

  function renderDone(el) {
    const E = api();
    const total = ds.items.length;
    const pct = total ? Math.round((ds.score / total) * 100) : 0;
    const cheer = pct === 100 ? "全部寫啱！好叻！" : pct >= 70 ? "做得好好，再執一執錯字就滿分！" : "多默幾次就會越寫越熟！";

    el.innerHTML = `
      <div class="dict-stage">
        <div class="result-box">
          <p class="game-prompt-sub">默書聽寫完成</p>
          <p class="result-score">${ds.score} / ${total}</p>
          <p class="game-prompt-sub">${cheer}</p>
          ${ds.wrongs.length ? `
            <ul class="wrong-list">
              ${ds.wrongs.map((w) => `<li>${E.esc(w.word)}（${E.esc(w.jyutping || "")}）— ${E.esc(w.meaning)}</li>`).join("")}
            </ul>
          ` : ""}
          <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:14px;">
            <button type="button" class="btn-outline" id="d-setup-back">返默書設定</button>
            ${ds.wrongs.length ? `<button type="button" class="btn-outline" id="d-retry-wrong">重默錯字 (${ds.wrongs.length})</button>` : ""}
            <button type="button" class="btn-primary" id="d-again">再默一局</button>
          </div>
        </div>
      </div>
    `;
    el.querySelector("#d-setup-back").onclick = () => { ds.phase = "setup"; render(); };
    el.querySelector("#d-again").onclick = () => startSession();
    const rw = el.querySelector("#d-retry-wrong");
    if (rw) rw.onclick = () => startSession(E.shuffle(ds.wrongs));
  }

  function render() {
    const el = document.getElementById("view-dictation");
    if (!el) return;
    if (ds.phase === "run") renderRun(el);
    else if (ds.phase === "done") renderDone(el);
    else renderSetup(el);
  }

  window.ZhDictation = {
    render,
    stop: stopDictationSpeech,
    onLevelChange: () => {
      stopDictationSpeech();
      ds.phase = "setup";
    }
  };
})();
