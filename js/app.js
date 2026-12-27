(function () {
  "use strict";

  const LEVELS = [
    { id: "p1-p3", label: "初小", short: "P1–3", file: "./data/p1-p3.json" },
    { id: "p4-p6", label: "高小", short: "P4–6", file: "./data/p4-p6.json" },
    { id: "s1-s3", label: "初中", short: "S1–3", file: "./data/s1-s3.json" },
    { id: "s4-s6", label: "高中", short: "S4–6", file: "./data/s4-s6.json" }
  ];
  const CAT_FILTERS = ["全部", "易錯字", "成語／四字詞", "量詞／搭配", "近反義／辨析", "文言／詩詞", "書面語"];

  const KEYS = {
    prefs: "zhvocab.prefs.v1",
    mastery: "zhvocab.mastery.v1",
    customPacks: "zhvocab.custom.v1",
    dataCache: "zhvocab.dataCache.v1",
    readCursor: "zhvocab.readCursor.v1"
  };

  const DEFAULT_PREFS = {
    level: "p1-p3",
    tab: "card",
    voiceLang: "yue", // yue | cmn
    phoneticMode: "both", // both | yue | cmn | none
    rate: 0.92,
    showMeaning: true,
    showExample: true,
    fontSize: "lg"
  };

  function loadStore(k, fb) {
    try {
      const r = localStorage.getItem(k);
      if (!r) return fb;
      const p = JSON.parse(r);
      return p == null ? fb : p;
    } catch { return fb; }
  }
  function saveStore(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
  }

  const state = {
    prefs: Object.assign({}, DEFAULT_PREFS, loadStore(KEYS.prefs, {})),
    mastery: loadStore(KEYS.mastery, {}),
    customPacks: loadStore(KEYS.customPacks, []),
    builtinWords: { "p1-p3": [], "p4-p6": [], "s1-s3": [], "s4-s6": [] },
    scrambles: [],
    catFilter: "全部",
    unmasteredOnly: false,
    shuffledIds: null,
    cardIndex: 0,
    flipped: false,
    speech: { playingId: null, seqRunning: false, seqIndex: 0, seqToken: 0 },
    deferredPrompt: null,
    ready: false
  };

  const readCursors = loadStore(KEYS.readCursor, {});

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
  }

  function setToolMsg(msg, isErr) {
    const el = document.getElementById("tool-msg");
    if (!el) return;
    el.textContent = msg || "";
    el.classList.toggle("is-err", Boolean(isErr));
  }

  function levelMeta(id) { return LEVELS.find((l) => l.id === id) || LEVELS[0]; }

  function getWordsForLevel(levelId) {
    const base = state.builtinWords[levelId] || [];
    const custom = [];
    for (const p of state.customPacks) {
      if (p.level === levelId && Array.isArray(p.words)) custom.push(...p.words);
    }
    return base.concat(custom);
  }

  function getAllWords() {
    let out = [];
    for (const l of LEVELS) out = out.concat(getWordsForLevel(l.id));
    return out;
  }

  function getScramblesForLevel(levelId) {
    return state.scrambles.filter((p) => p.level === levelId);
  }

  function getFilteredWords() {
    let list = getWordsForLevel(state.prefs.level);
    if (state.catFilter !== "全部") list = list.filter((w) => w.category === state.catFilter);
    if (state.unmasteredOnly) list = list.filter((w) => !state.mastery[w.id]);
    if (state.shuffledIds) {
      const byId = new Map(list.map((w) => [w.id, w]));
      const ordered = [];
      for (const id of state.shuffledIds) {
        if (byId.has(id)) { ordered.push(byId.get(id)); byId.delete(id); }
      }
      for (const w of byId.values()) ordered.push(w);
      return ordered;
    }
    return list;
  }

  function countMastered(levelId) {
    const all = getWordsForLevel(levelId);
    let done = 0;
    for (const w of all) if (state.mastery[w.id]) done += 1;
    return { done, total: all.length };
  }

  function setMastered(id, val) {
    if (!id) return;
    if (val) state.mastery[id] = true;
    else delete state.mastery[id];
    saveStore(KEYS.mastery, state.mastery);
  }

  function isMastered(id) { return Boolean(state.mastery[id]); }

  function phoneticHtml(w) {
    const m = state.prefs.phoneticMode;
    if (m === "none") return "";
    const parts = [];
    if ((m === "both" || m === "yue") && w.jyutping) {
      parts.push(`<span class="ph-pill ph-yue">粵 ${esc(w.jyutping)}</span>`);
    }
    if ((m === "both" || m === "cmn") && w.pinyin) {
      parts.push(`<span class="ph-pill ph-cmn">普 ${esc(w.pinyin)}</span>`);
    }
    return parts.join("");
  }

  // ------------------------------------------------------------
  // Web Speech API (Cantonese + Mandarin + iOS Safari safety!)
  // ------------------------------------------------------------
  function synthOk() {
    return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  }

  function pickVoice(kind) {
    if (!synthOk()) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const norm = (l) => String(l || "").toLowerCase().replaceAll("_", "-");
    if (kind === "yue") {
      const yue = voices.filter((v) => {
        const l = norm(v.lang);
        return l === "yue" || l.startsWith("yue-") || l === "zh-hk" || l.startsWith("zh-hk-");
      });
      if (yue.length) return yue.find((v) => v.localService) || yue[0];
      return voices.find((v) => /cantonese|粵語|廣東話|sinji|tracy/i.test(String(v.name || ""))) || null;
    }
    const cmn = voices.filter((v) => {
      const l = norm(v.lang);
      return (l.startsWith("zh-tw") || l.startsWith("zh-cn") || l.startsWith("cmn") || l === "zh") && !l.startsWith("zh-hk");
    });
    return cmn.find((v) => norm(v.lang).startsWith("zh-tw")) || cmn[0] || null;
  }

  let speakTimer = null;
  function clearTimer() { if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; } }

  function stopSpeech(silent) {
    state.speech.seqToken += 1;
    state.speech.seqRunning = false;
    state.speech.playingId = null;
    clearTimer();
    if (synthOk()) { try { window.speechSynthesis.cancel(); } catch {} }
    if (!silent) updateSpeakStyles();
  }

  function speakUtterance(text, kind) {
    return new Promise((resolve) => {
      if (!synthOk() || !text) { resolve(false); return; }
      const tok = state.speech.seqToken;
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimer();
        resolve(ok && tok === state.speech.seqToken);
      };
      try { if (window.speechSynthesis.paused) window.speechSynthesis.resume(); } catch {}
      const v = pickVoice(kind || state.prefs.voiceLang);
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = v ? v.lang : (kind === "cmn" ? "zh-TW" : "zh-HK");
      utt.rate = state.prefs.rate || 0.92;
      if (v) utt.voice = v;
      utt.onend = () => finish(true);
      utt.onerror = () => finish(false);
      const estMs = Math.min(12000, Math.max(2200, [...String(text)].length * 420 / Math.max(0.5, utt.rate)));
      speakTimer = setTimeout(() => finish(true), estMs);
      try { window.speechSynthesis.speak(utt); } catch { finish(false); }
    });
  }

  function speakSingle(btnId, text) {
    if (!synthOk()) { toast("呢個瀏覽器未支援語音朗讀。"); return; }
    const same = !state.speech.seqRunning && state.speech.playingId === btnId;
    stopSpeech(true);
    if (same) { updateSpeakStyles(); return; }
    state.speech.playingId = btnId;
    updateSpeakStyles();
    const tok = state.speech.seqToken;
    speakUtterance(text, state.prefs.voiceLang).then(() => {
      if (tok !== state.speech.seqToken) return;
      state.speech.playingId = null;
      updateSpeakStyles();
    });
  }

  function speakZhQuiet(text) {
    if (!synthOk() || !text) return;
    stopSpeech(true);
    speakUtterance(text, state.prefs.voiceLang);
  }

  function speakPromise(text) {
    return speakUtterance(text, state.prefs.voiceLang);
  }

  function pauseMs(ms) { return new Promise((r) => setTimeout(r, ms)); }

  async function startSequenceFrom(startIdx) {
    if (!synthOk()) { toast("呢個瀏覽器未支援連讀。"); return; }
    const words = getFilteredWords();
    if (!words.length) return;
    const safeStart = Math.max(0, Math.min(startIdx, words.length - 1));
    stopSpeech(true);
    const tok = state.speech.seqToken;
    state.speech.seqRunning = true;
    state.speech.seqIndex = safeStart;

    for (let i = safeStart; i < words.length; i += 1) {
      if (tok !== state.speech.seqToken) return;
      const w = words[i];
      state.speech.seqIndex = i;
      state.speech.playingId = `seq:${w.id}`;
      readCursors[state.prefs.level] = w.id;
      saveStore(KEYS.readCursor, readCursors);
      renderListView();
      const row = document.querySelector(`.vocab-item[data-word-id="${CSS.escape(w.id)}"]`);
      if (row) row.scrollIntoView({ behavior: "smooth", block: "nearest" });

      const ok1 = await speakUtterance(w.word, state.prefs.voiceLang);
      if (!ok1 || tok !== state.speech.seqToken) return;

      if (state.prefs.showMeaning !== false && w.meaning) {
        const cleanM = w.meaning.replace(/[（(][^）)]*[）)]/g, "").replace(/[；;]/g, "，").trim();
        if (cleanM) {
          await pauseMs(320);
          if (tok !== state.speech.seqToken) return;
          const ok2 = await speakUtterance(cleanM, state.prefs.voiceLang);
          if (!ok2 || tok !== state.speech.seqToken) return;
        }
      }
      await pauseMs(480);
    }

    if (tok === state.speech.seqToken) {
      state.speech.seqRunning = false;
      state.speech.playingId = null;
      delete readCursors[state.prefs.level];
      saveStore(KEYS.readCursor, readCursors);
      renderListView();
      toast("呢組詞連讀完成！");
    }
  }

  function updateSpeakStyles() {
    document.querySelectorAll("[data-speak-id]").forEach((btn) => {
      const id = btn.getAttribute("data-speak-id");
      const active = !state.speech.seqRunning && state.speech.playingId === id;
      btn.classList.toggle("playing", active);
      const lbl = btn.getAttribute("data-idle-label") || "讀";
      btn.textContent = active ? "■ 停" : `🔊 ${lbl}`;
    });
  }

  // ------------------------------------------------------------
  // Data Loader (Network-first online, cached offline)
  // ------------------------------------------------------------
  async function fetchJson(url, fresh) {
    const u = fresh ? `${url}?t=${Date.now()}` : url;
    const res = await fetch(u, { cache: fresh ? "no-store" : "default" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  async function loadAllData(fresh) {
    const statusEl = document.getElementById("status-line");
    const cached = loadStore(KEYS.dataCache, null);
    if (cached && !fresh) {
      if (cached.builtinWords) state.builtinWords = cached.builtinWords;
      if (cached.scrambles) state.scrambles = cached.scrambles;
      if (statusEl) statusEl.textContent = navigator.onLine ? "同步詞庫中…" : "離線模式 · 已讀本機詞庫";
    }

    let okCount = 0;
    try {
      const jobs = LEVELS.map((l) => fetchJson(l.file, fresh)).concat([fetchJson("./data/scramble.json", fresh)]);
      const res = await Promise.allSettled(jobs);
      LEVELS.forEach((l, i) => {
        const r = res[i];
        if (r.status === "fulfilled" && r.value && Array.isArray(r.value.words)) {
          state.builtinWords[l.id] = r.value.words.map((w) => ({ ...w, sourceType: "builtin", level: l.id }));
          okCount += 1;
        }
      });
      const sr = res[LEVELS.length];
      if (sr.status === "fulfilled" && sr.value && Array.isArray(sr.value.puzzles)) {
        state.scrambles = sr.value.puzzles;
        okCount += 1;
      }
      if (okCount > 0) {
        saveStore(KEYS.dataCache, {
          savedAt: new Date().toISOString(),
          builtinWords: state.builtinWords,
          scrambles: state.scrambles
        });
      }
    } catch {}

    if (statusEl) {
      const total = getAllWords().length;
      statusEl.textContent = navigator.onLine
        ? `離線可用 · 共 ${total} 詞・${state.scrambles.length} 關重組`
        : `離線模式 · 共 ${total} 詞`;
    }
    if (fresh) {
      setToolMsg(okCount > 0 ? "已同步最新詞庫！" : "目前離線，繼續使用本機詞庫。", okCount === 0);
      toast(okCount > 0 ? "詞庫已更新！" : "目前離線");
    }

    state.ready = true;
    renderAll();
  }

  // ------------------------------------------------------------
  // Rendering: Filters, 3D Flashcards, List
  // ------------------------------------------------------------
  function filterChipsHtml(showShuffle) {
    const all = getWordsForLevel(state.prefs.level);
    const counts = { "全部": all.length };
    for (const w of all) counts[w.category] = (counts[w.category] || 0) + 1;
    const availCats = CAT_FILTERS.filter((c) => c === "全部" || (counts[c] || 0) > 0);
    const { done, total } = countMastered(state.prefs.level);
    const pct = total ? Math.round((done / total) * 100) : 0;

    return `
      <div class="progress-wrap" aria-label="已記住 ${done} / ${total}">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>
      <div class="filter-row" role="group" aria-label="分類篩選">
        ${availCats.map((cat) => `
          <button type="button" class="chip" data-cat="${esc(cat)}" aria-pressed="${state.catFilter === cat}">
            ${esc(cat)} <small>${counts[cat] || 0}</small>
          </button>
        `).join("")}
      </div>
      <div class="sub-bar">
        <span>已記住 ${done} / ${total} 詞</span>
        <div class="sub-bar-right">
          <button type="button" class="mini-btn${state.unmasteredOnly ? " active" : ""}" id="btn-unmastered">只看未熟</button>
          ${showShuffle ? `<button type="button" class="mini-btn${state.shuffledIds ? " active" : ""}" id="btn-shuffle">${state.shuffledIds ? "還原" : "隨機"}</button>` : ""}
        </div>
      </div>
    `;
  }

  function bindFilterEvents(root) {
    root.querySelectorAll("[data-cat]").forEach((btn) => {
      btn.onclick = () => {
        stopSpeech();
        state.catFilter = btn.getAttribute("data-cat") || "全部";
        state.cardIndex = 0; state.flipped = false;
        if (state.shuffledIds) state.shuffledIds = shuffle(getFilteredWords().map((w) => w.id));
        renderActiveTab();
      };
    });
    const un = root.querySelector("#btn-unmastered");
    if (un) un.onclick = () => { stopSpeech(); state.unmasteredOnly = !state.unmasteredOnly; state.cardIndex = 0; state.flipped = false; renderActiveTab(); };
    const sh = root.querySelector("#btn-shuffle");
    if (sh) sh.onclick = () => {
      stopSpeech();
      state.shuffledIds = state.shuffledIds ? null : shuffle(getFilteredWords().map((w) => w.id));
      state.cardIndex = 0; state.flipped = false; renderActiveTab();
    };
  }

  function renderCardView() {
    const el = document.getElementById("view-card");
    if (!el) return;
    const words = getFilteredWords();
    if (state.cardIndex >= words.length) state.cardIndex = 0;
    const w = words[state.cardIndex];

    if (!w) {
      el.innerHTML = `
        ${filterChipsHtml(true)}
        <div class="empty-state">
          <p>${state.unmasteredOnly ? "呢組詞已經全部記住晒！叻！" : "呢個分類暫時未有詞語。"}</p>
          ${state.unmasteredOnly ? `<button type="button" class="btn-outline" id="btn-show-all">睇返全部</button>` : ""}
        </div>
      `;
      bindFilterEvents(el);
      const ba = el.querySelector("#btn-show-all");
      if (ba) ba.onclick = () => { state.unmasteredOnly = false; state.catFilter = "全部"; renderActiveTab(); };
      return;
    }

    const done = isMastered(w.id);
    const meta = levelMeta(state.prefs.level);
    const noteText = w.classicalNote || w.tip || "";
    const synAnt = [w.synonym ? `近義：${w.synonym}` : "", w.antonym ? `反義：${w.antonym}` : ""].filter(Boolean).join(" ｜ ");
    const vLabel = state.prefs.voiceLang === "yue" ? "粵讀" : "普讀";

    el.innerHTML = `
      ${filterChipsHtml(true)}
      <div class="card-scene" id="flashcard" role="button" tabindex="0" aria-pressed="${state.flipped}" aria-label="點一下翻卡">
        <div class="card-inner${state.flipped ? " is-flipped" : ""}">
          <!-- FRONT -->
          <div class="card-face card-front" aria-hidden="${state.flipped}">
            <div>
              <div class="card-accent-bar" aria-hidden="true"></div>
              <div class="card-top">
                <span class="pos-badge">${esc(meta.label)} · ${esc(w.category)}</span>
                <span class="topic-tag">${w.radical ? `部首：${esc(w.radical)}` : ""}${w.strokes ? `・${w.strokes}畫` : ""}${done ? " ✓" : ""}</span>
              </div>
            </div>
            <div class="card-center">
              <span class="sec-tag sec-tag-word">字詞</span>
              <p class="word-main">${esc(w.word)}</p>
              <div class="phonetic-row">${phoneticHtml(w)}</div>
              <div class="front-btn-row" data-card-control>
                <button type="button" class="speak-btn" data-speak-id="cf:${esc(w.id)}" data-speak-text="${esc(w.word)}" data-idle-label="${vLabel}">🔊 ${vLabel}</button>
                <button type="button" class="speak-btn speak-blue" data-jump-writer="${esc(w.word)}">✎ 練筆順</button>
              </div>
            </div>
            <div class="card-foot">
              <span>${state.cardIndex + 1} / ${words.length}</span>
              <span>點卡片翻開解釋與例句</span>
            </div>
          </div>
          <!-- BACK -->
          <div class="card-face card-back" aria-hidden="${!state.flipped}">
            <div>
              <div class="card-accent-bar" aria-hidden="true"></div>
              <div class="card-top">
                <span class="pos-badge">${esc(w.category)}</span>
                <button type="button" class="mini-btn" style="min-height:30px;font-size:0.78rem;" data-jump-writer="${esc(w.word)}" data-card-control>✎ 練筆順 →</button>
              </div>
            </div>
            <div class="back-sections">
              <div class="block-word" data-card-control>
                <div class="block-word-main">
                  <span class="sec-tag sec-tag-word">字詞</span>
                  <p class="block-word-text">${esc(w.word)}</p>
                  <div class="phonetic-row" style="justify-content:flex-start;margin-top:3px;">${phoneticHtml(w)}</div>
                </div>
                <button type="button" class="speak-btn" data-speak-id="cb:${esc(w.id)}" data-speak-text="${esc(w.word)}" data-idle-label="讀">🔊 讀</button>
              </div>
              <div class="block-meaning">
                <span class="sec-tag sec-tag-zh">解釋</span>
                <p class="card-meaning">${esc(w.meaning)}</p>
              </div>
              ${w.example ? `
                <div class="block-example" data-card-control>
                  <div class="block-ex-head">
                    <span class="sec-tag sec-tag-ex">${w.source ? "原文／例句" : "例句"}</span>
                    <button type="button" class="speak-btn speak-seal" data-speak-id="ce:${esc(w.id)}" data-speak-text="${esc(w.example)}" data-idle-label="讀句">🔊 讀句</button>
                  </div>
                  <p class="card-example-txt">${esc(w.example)}</p>
                  ${w.source ? `<p class="card-ex-src">出處：${esc(w.source)}</p>` : ""}
                </div>
              ` : ""}
              ${synAnt ? `<div class="syn-ant-line">${esc(synAnt)}</div>` : ""}
              ${noteText ? `<div class="block-tip"><span class="sec-tag sec-tag-tip">${w.classicalNote ? "註解" : "貼士"}</span><span>${esc(noteText)}</span></div>` : ""}
              ${Array.isArray(w.wrongCandidates) && w.wrongCandidates.length ? `<div class="block-tip"><span class="sec-tag sec-tag-tip">易錯</span><span>常見錯別字：${esc(w.wrongCandidates.join("、"))}</span></div>` : ""}
            </div>
            <div class="card-foot">
              <span>${state.cardIndex + 1} / ${words.length}</span>
              <span>點一下翻回正面</span>
            </div>
          </div>
        </div>
      </div>

      <div class="card-controls">
        <button type="button" class="btn-outline" id="btn-prev">← 上一張</button>
        <button type="button" class="btn-primary" id="btn-next">下一張 →</button>
      </div>
      <div class="mastery-row">
        <button type="button" class="btn-review" id="btn-mark-review">未熟（再溫）</button>
        <button type="button" class="btn-know${done ? " is-on" : ""}" id="btn-mark-know">${done ? "✓ 已記住" : "標記已記住"}</button>
      </div>
      <p class="kb-hint">提示：左右方向鍵換卡，空白鍵翻面。</p>
    `;

    bindFilterEvents(el);
    bindSpeakAndWriter(el);

    const card = el.querySelector("#flashcard");
    const doFlip = () => {
      state.flipped = !state.flipped;
      card.querySelector(".card-inner").classList.toggle("is-flipped", state.flipped);
      card.setAttribute("aria-pressed", String(state.flipped));
      card.querySelector(".card-front").setAttribute("aria-hidden", String(state.flipped));
      card.querySelector(".card-back").setAttribute("aria-hidden", String(!state.flipped));
    };
    card.onclick = (e) => {
      if (e.target.closest("[data-card-control]") || e.target.closest("[data-speak-id]")) return;
      if ((window.getSelection()?.toString() || "").length > 0) return;
      doFlip();
    };
    card.onkeydown = (e) => {
      if (e.target.closest("[data-card-control]")) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); doFlip(); }
    };

    el.querySelector("#btn-prev").onclick = () => { stopSpeech(); state.flipped = false; state.cardIndex = (state.cardIndex - 1 + words.length) % words.length; renderCardView(); };
    el.querySelector("#btn-next").onclick = () => { stopSpeech(); state.flipped = false; state.cardIndex = (state.cardIndex + 1) % words.length; renderCardView(); };
    el.querySelector("#btn-mark-know").onclick = () => {
      setMastered(w.id, !done);
      if (!done && words.length > 1) { state.flipped = false; state.cardIndex = (state.cardIndex + 1) % words.length; toast(`已記住「${w.word}」！`); }
      renderCardView();
    };
    el.querySelector("#btn-mark-review").onclick = () => {
      setMastered(w.id, false); state.flipped = false;
      if (words.length > 1) state.cardIndex = (state.cardIndex + 1) % words.length;
      toast(`留低之後再溫「${w.word}」`);
      renderCardView();
    };
    updateSpeakStyles();
  }

  function renderListView() {
    const el = document.getElementById("view-list");
    if (!el) return;
    const words = getFilteredWords();
    const savedId = readCursors[state.prefs.level];
    const resumeIdx = savedId ? words.findIndex((w) => w.id === savedId) : -1;
    const isSeq = state.speech.seqRunning;
    const curWord = isSeq ? words[state.speech.seqIndex] : null;
    const showMeaning = state.prefs.showMeaning !== false;
    const showExample = state.prefs.showExample !== false;

    el.innerHTML = `
      ${filterChipsHtml(true)}
      <div class="read-bar">
        <button type="button" class="mini-btn${isSeq ? " active" : ""}" id="btn-seq-toggle" ${words.length ? "" : "disabled"}>
          ${isSeq ? "■ 停止連讀" : resumeIdx >= 0 ? `▶ 繼續連讀（第 ${resumeIdx + 1} 詞）` : "▶ 連讀全部"}
        </button>
        ${resumeIdx >= 0 || isSeq ? `<button type="button" class="mini-btn" id="btn-seq-restart">從頭開始</button>` : ""}
        <button type="button" class="mini-btn tog-meaning${showMeaning ? " active" : ""}" id="btn-tog-m">${showMeaning ? "解釋：開" : "解釋：遮"}</button>
        <button type="button" class="mini-btn tog-example${showExample ? " active" : ""}" id="btn-tog-e">${showExample ? "例句：開" : "例句：關"}</button>
        <span style="margin-left:auto;font-size:0.78rem;color:var(--muted);">${state.prefs.voiceLang === "yue" ? "廣東話" : "普通話"}</span>
        <p class="read-bar-note">每詞清楚分開「字詞／解釋／例句／貼士」；按「由此」即由該詞開始連讀，按「筆順」直接描紅練習。</p>
      </div>
      ${words.length === 0 ? `<div class="empty-state">呢個分類暫時未有生字。</div>` : `
        <ul class="vocab-list" aria-label="中文詞表">
          ${words.map((w, idx) => {
            const playingHere = curWord && curWord.id === w.id;
            const resumeHere = !isSeq && resumeIdx === idx;
            const done = isMastered(w.id);
            const noteText = w.classicalNote || w.tip || "";
            return `
              <li class="vocab-item${playingHere ? " is-playing" : ""}${resumeHere ? " is-resume" : ""}" data-word-id="${esc(w.id)}">
                <div class="vi-top-row">
                  <div>
                    <div class="vi-head">
                      <span class="sec-tag sec-tag-word">字詞</span>
                      <span class="vi-word">${esc(w.word)}</span>
                      <span class="vi-pos">${esc(w.category)}</span>
                      ${done ? `<span class="done-dot" title="已記住"></span>` : ""}
                    </div>
                    <div class="phonetic-row" style="justify-content:flex-start;margin-top:4px;">
                      ${phoneticHtml(w)}
                      ${w.radical ? `<span class="rad-meta">部首：${esc(w.radical)}</span>` : ""}
                    </div>
                  </div>
                  <div class="vi-actions">
                    <button type="button" class="speak-btn" data-speak-id="lv:${esc(w.id)}" data-speak-text="${esc(w.word)}" data-idle-label="讀">🔊 讀</button>
                    <button type="button" class="mini-btn${playingHere ? " active" : ""}" data-seq-from="${idx}">${playingHere ? "停" : "由此"}</button>
                    <button type="button" class="mini-btn" data-jump-writer="${esc(w.word)}">筆順</button>
                    <button type="button" class="mini-btn${done ? " active" : ""}" data-toggle-done="${esc(w.id)}">${done ? "✓" : "記住"}</button>
                  </div>
                </div>
                ${showMeaning ? `<div class="vi-zh"><span class="sec-tag sec-tag-zh">解釋</span><span>${esc(w.meaning)}</span></div>` : ""}
                ${showExample && w.example ? `
                  <div class="vi-ex">
                    <div class="vi-ex-row">
                      <div style="min-width:0;">
                        <span class="sec-tag sec-tag-ex" style="margin-bottom:3px;">${w.source ? "原文" : "例句"}</span>
                        <p class="vi-ex-txt">${esc(w.example)}</p>
                      </div>
                      <button type="button" class="speak-btn speak-seal" style="min-height:30px;padding:3px 10px;font-size:0.78rem;" data-speak-id="le:${esc(w.id)}" data-speak-text="${esc(w.example)}" data-idle-label="讀句">🔊 讀句</button>
                    </div>
                    ${w.source ? `<p class="vi-ex-src">出處：${esc(w.source)}</p>` : ""}
                  </div>
                ` : ""}
                ${showMeaning && noteText ? `<div class="vi-tip"><span class="sec-tag sec-tag-tip">${w.classicalNote ? "註解" : "貼士"}</span><span>${esc(noteText)}</span></div>` : ""}
              </li>
            `;
          }).join("")}
        </ul>
      `}
    `;

    bindFilterEvents(el);
    bindSpeakAndWriter(el);

    el.querySelector("#btn-tog-m").onclick = () => { state.prefs.showMeaning = !showMeaning; saveStore(KEYS.prefs, state.prefs); renderListView(); };
    el.querySelector("#btn-tog-e").onclick = () => { state.prefs.showExample = !showExample; saveStore(KEYS.prefs, state.prefs); renderListView(); };
    el.querySelector("#btn-seq-toggle").onclick = () => {
      if (state.speech.seqRunning) { stopSpeech(); renderListView(); }
      else startSequenceFrom(resumeIdx >= 0 ? resumeIdx : 0);
    };
    const rst = el.querySelector("#btn-seq-restart");
    if (rst) rst.onclick = () => startSequenceFrom(0);
    el.querySelectorAll("[data-seq-from]").forEach((btn) => {
      btn.onclick = () => {
        const idx = Number(btn.getAttribute("data-seq-from"));
        const w = words[idx];
        if (state.speech.seqRunning && state.speech.playingId === `seq:${w.id}`) { stopSpeech(); renderListView(); }
        else startSequenceFrom(idx);
      };
    });
    el.querySelectorAll("[data-toggle-done]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-toggle-done");
        setMastered(id, !isMastered(id));
        renderListView();
      };
    });
    updateSpeakStyles();
  }

  function bindSpeakAndWriter(root) {
    root.querySelectorAll("[data-speak-id]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        speakSingle(btn.getAttribute("data-speak-id"), btn.getAttribute("data-speak-text") || "");
      };
    });
    root.querySelectorAll("[data-jump-writer]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const word = btn.getAttribute("data-jump-writer") || "";
        if (window.ZhWriter) window.ZhWriter.openWord(word);
      };
    });
  }

  // ------------------------------------------------------------
  // Custom School Dictation Pack Import / Export
  // ------------------------------------------------------------
  function renderCustomPacks() {
    const el = document.getElementById("custom-packs-list");
    if (!el) return;
    if (!state.customPacks.length) { el.innerHTML = ""; return; }
    el.innerHTML = state.customPacks.map((p) => `
      <div class="custom-pack-row">
        <span>${esc(levelMeta(p.level).label)} · ${esc(p.name)}（${p.words.length} 詞）</span>
        <button type="button" class="btn-ghost danger-text" data-del-pack="${esc(p.id)}">移除</button>
      </div>
    `).join("");
    el.querySelectorAll("[data-del-pack]").forEach((b) => {
      b.onclick = () => {
        const pid = b.getAttribute("data-del-pack");
        state.customPacks = state.customPacks.filter((p) => p.id !== pid);
        saveStore(KEYS.customPacks, state.customPacks);
        renderCustomPacks(); renderAll(); toast("已移除自訂詞表");
      };
    });
  }

  function importJson(text, fileName) {
    let raw;
    try { raw = JSON.parse(String(text || "").replace(/^\uFEFF/, "").trim()); }
    catch { setToolMsg("檔案唔係有效 JSON，請檢查逗號或引號。", true); return; }
    const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.words) ? raw.words : null);
    if (!list || !list.length) { setToolMsg("JSON 入面要包含 words 陣列。", true); return; }
    const validLvls = new Set(LEVELS.map((l) => l.id));
    const level = (raw && validLvls.has(raw.level)) ? raw.level : state.prefs.level;
    const packId = `c-${Date.now().toString(36)}`;
    const existing = new Set(getWordsForLevel(level).map((w) => w.word));
    const added = []; let skipped = 0;

    for (let i = 0; i < list.length; i += 1) {
      const it = list[i];
      if (!it || typeof it.word !== "string" || !it.word.trim() || typeof it.meaning !== "string" || !it.meaning.trim()) {
        setToolMsg(`第 ${i + 1} 筆缺少 word 或 meaning。`, true); return;
      }
      const word = it.word.trim();
      if (existing.has(word)) { skipped += 1; continue; }
      existing.add(word);
      added.push({
        id: `${packId}-${i}`,
        word,
        jyutping: String(it.jyutping || "").trim(),
        pinyin: String(it.pinyin || "").trim(),
        category: String(it.category || "易錯字").trim(),
        radical: String(it.radical || "").trim(),
        strokes: Number.isFinite(Number(it.strokes)) ? Number(it.strokes) : undefined,
        meaning: it.meaning.trim(),
        example: String(it.example || "").trim(),
        answer: String(it.answer || word).trim(),
        wrongCandidates: Array.isArray(it.wrongCandidates) ? it.wrongCandidates.filter(Boolean) : undefined,
        source: String(it.source || "").trim(),
        classicalNote: String(it.classicalNote || "").trim(),
        synonym: String(it.synonym || "").trim(),
        antonym: String(it.antonym || "").trim(),
        tip: String(it.tip || "").trim(),
        sourceType: "import",
        level
      });
    }
    if (!added.length) { setToolMsg(`所有 ${skipped} 詞已經喺詞庫入面。`, false); return; }
    state.customPacks.push({
      id: packId,
      name: (raw && raw.theme) || String(fileName || "學校默書表").replace(/\.json$/i, ""),
      level,
      words: added
    });
    saveStore(KEYS.customPacks, state.customPacks);
    renderCustomPacks(); renderAll();
    setToolMsg(`已加入 ${added.length} 詞至「${levelMeta(level).label}」${skipped ? `（略過 ${skipped} 重複）` : ""}。`, false);
    toast(`已匯入 ${added.length} 個新詞！`);
  }

  function templateJson() {
    return JSON.stringify({
      level: state.prefs.level,
      theme: "學校默書詞表",
      words: [
        {
          word: "畢竟",
          jyutping: "bit1 ging2",
          pinyin: "bì jìng",
          category: "易錯字",
          radical: "田",
          strokes: 11,
          meaning: "到底、終歸",
          example: "他畢竟年紀還小，請多包容。",
          answer: "畢竟",
          wrongCandidates: ["必竟", "畢境"],
          tip: "「畢」解完結，唔好寫錯「必」。"
        }
      ]
    }, null, 2);
  }

  // ------------------------------------------------------------
  // Shell, Navigation & PWA Hooks
  // ------------------------------------------------------------
  function syncUI() {
    document.documentElement.setAttribute("data-stage", state.prefs.level);
    const fsize = state.prefs.fontSize || "lg";
    document.documentElement.setAttribute("data-font", fsize);
    const fBtn = document.getElementById("btn-font-cycle");
    if (fBtn) fBtn.textContent = fsize === "md" ? "字：中" : fsize === "xl" ? "字：特大" : "字：大";
    document.querySelectorAll("[data-fsize]").forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-fsize") === fsize)));
    document.querySelectorAll(".level-pill").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-level") === state.prefs.level));
    });
    document.querySelectorAll(".mode-tabs button").forEach((b) => {
      b.setAttribute("aria-selected", String(b.getAttribute("data-tab") === state.prefs.tab));
    });
    ["card", "list", "writer", "dictation", "game"].forEach((t) => {
      const p = document.getElementById(`view-${t}`);
      if (p) p.hidden = t !== state.prefs.tab;
    });
    document.querySelectorAll("[data-vlang]").forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-vlang") === state.prefs.voiceLang)));
    document.querySelectorAll("[data-pmode]").forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-pmode") === state.prefs.phoneticMode)));
    document.querySelectorAll("[data-rate]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.getAttribute("data-rate")) === Number(state.prefs.rate))));
  }

  function switchTab(tab) {
    stopSpeech();
    if (window.ZhDictation && window.ZhDictation.stop) window.ZhDictation.stop();
    state.prefs.tab = tab;
    saveStore(KEYS.prefs, state.prefs);
    syncUI();
    renderActiveTab();
  }

  function switchLevel(level) {
    stopSpeech();
    state.prefs.level = level;
    state.catFilter = "全部";
    state.shuffledIds = null;
    state.cardIndex = 0;
    state.flipped = false;
    saveStore(KEYS.prefs, state.prefs);
    syncUI();
    if (window.ZhWriter && window.ZhWriter.onLevelChange) window.ZhWriter.onLevelChange();
    if (window.ZhDictation && window.ZhDictation.onLevelChange) window.ZhDictation.onLevelChange();
    if (window.ZhGames && window.ZhGames.onLevelChange) window.ZhGames.onLevelChange();
    renderActiveTab();
  }

  function renderActiveTab() {
    if (!state.ready) return;
    const t = state.prefs.tab;
    if (t === "card") renderCardView();
    else if (t === "list") renderListView();
    else if (t === "writer" && window.ZhWriter) window.ZhWriter.render();
    else if (t === "dictation" && window.ZhDictation) window.ZhDictation.render();
    else if (t === "game" && window.ZhGames) window.ZhGames.render();
  }

  function renderAll() { syncUI(); renderCustomPacks(); renderActiveTab(); }

  function bindShell() {
    document.querySelectorAll(".level-pill").forEach((b) => b.onclick = () => switchLevel(b.getAttribute("data-level")));
    document.querySelectorAll(".mode-tabs button").forEach((b) => b.onclick = () => switchTab(b.getAttribute("data-tab")));

    const sBtn = document.getElementById("btn-settings");
    const drawer = document.getElementById("panel-tools");
    sBtn.onclick = () => {
      const open = drawer.hidden;
      drawer.hidden = !open;
      sBtn.setAttribute("aria-expanded", String(open));
    };

    document.querySelectorAll("[data-vlang]").forEach((b) => {
      b.onclick = () => { state.prefs.voiceLang = b.getAttribute("data-vlang"); saveStore(KEYS.prefs, state.prefs); syncUI(); renderActiveTab(); };
    });
    document.querySelectorAll("[data-pmode]").forEach((b) => {
      b.onclick = () => { state.prefs.phoneticMode = b.getAttribute("data-pmode"); saveStore(KEYS.prefs, state.prefs); syncUI(); renderActiveTab(); };
    });
    document.querySelectorAll("[data-rate]").forEach((b) => {
      b.onclick = () => { state.prefs.rate = Number(b.getAttribute("data-rate")) || 0.92; saveStore(KEYS.prefs, state.prefs); syncUI(); };
    });
    document.querySelectorAll("[data-fsize]").forEach((b) => {
      b.onclick = () => { state.prefs.fontSize = b.getAttribute("data-fsize") || "lg"; saveStore(KEYS.prefs, state.prefs); syncUI(); };
    });
    const fontCycleBtn = document.getElementById("btn-font-cycle");
    if (fontCycleBtn) {
      fontCycleBtn.onclick = () => {
        const order = ["lg", "xl", "md"];
        const cur = state.prefs.fontSize || "lg";
        const next = order[(order.indexOf(cur) + 1) % order.length];
        state.prefs.fontSize = next;
        saveStore(KEYS.prefs, state.prefs);
        syncUI();
        toast(next === "xl" ? "已轉做「特大」字體" : next === "md" ? "已轉做「標準」字體" : "已轉做「大字」字體");
      };
    }

    document.getElementById("btn-sync").onclick = () => loadAllData(true);
    document.getElementById("import-file").onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      if (f.size > 500_000) { setToolMsg("檔案太大（上限 500KB）。", true); return; }
      try { importJson(await f.text(), f.name); } catch { setToolMsg("讀唔到呢個檔案。", true); }
    };
    document.getElementById("btn-export-custom").onclick = () => {
      if (!state.customPacks.length) { setToolMsg("暫時未有自訂詞表可匯出。", false); return; }
      const blob = new Blob([JSON.stringify(state.customPacks, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "chinese-vocab-custom.json";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setToolMsg("已下載自訂詞表備份。", false);
    };
    document.getElementById("btn-copy-template").onclick = async () => {
      try { await navigator.clipboard.writeText(templateJson()); setToolMsg("已複製 JSON 模版！", false); }
      catch { setToolMsg("複製失敗，請參閱 README.md。", true); }
    };
    document.getElementById("btn-reset-mastery").onclick = () => {
      const m = levelMeta(state.prefs.level);
      if (!confirm(`確定要重設「${m.label}」全部已記住進度？`)) return;
      for (const w of getWordsForLevel(state.prefs.level)) delete state.mastery[w.id];
      saveStore(KEYS.mastery, state.mastery);
      renderActiveTab();
      toast(`已重設${m.label}進度`);
    };

    window.addEventListener("keydown", (e) => {
      if (state.prefs.tab !== "card") return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const words = getFilteredWords();
      if (!words.length) return;
      if (e.key === "ArrowRight") { e.preventDefault(); stopSpeech(); state.flipped = false; state.cardIndex = (state.cardIndex + 1) % words.length; renderCardView(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); stopSpeech(); state.flipped = false; state.cardIndex = (state.cardIndex - 1 + words.length) % words.length; renderCardView(); }
      else if (e.key === " " && !(t instanceof HTMLElement && t.closest("[data-card-control]"))) {
        e.preventDefault();
        const card = document.getElementById("flashcard");
        if (card) card.click();
      }
    });

    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => undefined);
    const installBtn = document.getElementById("btn-install");
    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); state.deferredPrompt = e; if (installBtn) installBtn.hidden = false; });
    window.addEventListener("appinstalled", () => { state.deferredPrompt = null; if (installBtn) installBtn.hidden = true; toast("已安裝！離線都用得。"); });
    if (installBtn) {
      installBtn.onclick = async () => {
        if (!state.deferredPrompt) return;
        await state.deferredPrompt.prompt();
        const r = await state.deferredPrompt.userChoice;
        if (r.outcome === "accepted") installBtn.hidden = true;
        state.deferredPrompt = null;
      };
    }

    window.addEventListener("offline", () => { const el = document.getElementById("status-line"); if (el) el.textContent = "離線模式 · 繼續溫習"; });
    window.addEventListener("online", () => { const el = document.getElementById("status-line"); if (el) el.textContent = `離線可用 · 共 ${getAllWords().length} 詞・${state.scrambles.length} 關重組`; });
  }

  window.ZhVocab = {
    getCurrentLevel: () => state.prefs.level,
    getLevelLabel: (id) => levelMeta(id).label,
    getVoiceLang: () => state.prefs.voiceLang,
    getWords: getWordsForLevel,
    getAllWords,
    getScrambles: getScramblesForLevel,
    isMastered,
    setMastered,
    phoneticHtml,
    speakZh: speakZhQuiet,
    speakPromise,
    stopSpeech,
    shuffle,
    esc,
    toast,
    switchTab
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { bindShell(); loadAllData(false); });
  } else {
    bindShell();
    loadAllData(false);
  }
})();
