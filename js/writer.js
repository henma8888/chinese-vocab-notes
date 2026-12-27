(function () {
  "use strict";

  const HANZI_CDN = "https://cdn.jsdelivr.net/npm/hanzi-writer@3.5/dist/hanzi-writer.min.js";
  const HANZI_DATA_BASE = "https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/";

  const ws = {
    mode: "animate", // "animate" (hanzi-writer) | "pad" (100% offline 米字格 canvas)
    word: "",
    chars: [],
    charIdx: 0,
    showOutline: true,
    showGuide: true,
    penColor: "#2b3a4a",
    writerInst: null,
    status: "",
    loadFailed: false,
    strokes: [],
    currentStroke: null,
    padCanvas: null
  };

  function api() { return window.ZhVocab; }

  function extractCjkChars(str) {
    const out = [];
    for (const ch of String(str || "")) {
      const code = ch.codePointAt(0) || 0;
      if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
        out.push(ch);
      }
    }
    return out;
  }

  function setWord(rawWord) {
    const chars = extractCjkChars(rawWord);
    if (!chars.length) return false;
    ws.word = chars.join("");
    ws.chars = chars;
    ws.charIdx = 0;
    ws.strokes = [];
    ws.status = "";
    ws.loadFailed = false;
    return true;
  }

  let scriptPromise = null;
  function loadHanziWriterLib() {
    if (typeof window.HanziWriter !== "undefined") return Promise.resolve(window.HanziWriter);
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = HANZI_CDN;
      s.async = true;
      s.onload = () => {
        if (window.HanziWriter) resolve(window.HanziWriter);
        else reject(new Error("hanzi-writer not loaded"));
      };
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error("offline"));
      };
      document.head.appendChild(s);
    });
    return scriptPromise;
  }

  function setStatusText(msg) {
    ws.status = msg || "";
    const el = document.getElementById("writer-status");
    if (el) el.textContent = ws.status;
  }

  async function mountHanziWriter() {
    const box = document.getElementById("hanzi-target");
    if (!box) return;
    box.innerHTML = "";
    ws.writerInst = null;
    ws.loadFailed = false;

    const ch = ws.chars[ws.charIdx];
    if (!ch) return;

    setStatusText("載入緊筆順資料（瀏覽一次之後離線都睇到）…");

    try {
      const HW = await loadHanziWriterLib();
      if (ws.mode !== "animate" || ws.chars[ws.charIdx] !== ch) return;
      const size = Math.max(180, Math.min(286, box.clientWidth || 260));
      const writer = HW.create(box, ch, {
        width: size,
        height: size,
        padding: 14,
        showOutline: ws.showOutline,
        showCharacter: true,
        strokeAnimationSpeed: 1,
        delayBetweenStrokes: 220,
        strokeColor: "#2b3a4a",
        radicalColor: "#b84233",
        outlineColor: "#ddd3c3",
        drawingColor: "#2e6f5e",
        drawingWidth: 16,
        charDataLoader: (char, onLoad, onError) => {
          fetch(`${HANZI_DATA_BASE}${encodeURIComponent(char)}.json`)
            .then((r) => {
              if (!r.ok) throw new Error("missing");
              return r.json();
            })
            .then(onLoad)
            .catch(() => {
              if (onError) onError();
              if (ws.mode === "animate" && ws.chars[ws.charIdx] === char) {
                ws.loadFailed = true;
                setStatusText("暫時離線或字庫未收錄此字，請轉用右邊「離線手寫格」練習。");
              }
            });
        }
      });
      ws.writerInst = writer;
      setStatusText(`「${ch}」準備好：可播放筆順或逐筆描紅。`);
    } catch {
      ws.loadFailed = true;
      setStatusText("目前離線未載入到筆順動畫庫，可以直接切去「離線手寫格」描紅。");
    }
  }

  function redrawPad() {
    const canvas = ws.padCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of ws.strokes) {
      if (!s.pts.length) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.moveTo(s.pts[0].x, s.pts[0].y);
      if (s.pts.length === 1) {
        ctx.lineTo(s.pts[0].x + 0.1, s.pts[0].y + 0.1);
      } else {
        for (let i = 1; i < s.pts.length; i += 1) {
          ctx.lineTo(s.pts[i].x, s.pts[i].y);
        }
      }
      ctx.stroke();
    }
  }

  function bindPadCanvas(canvas) {
    ws.padCanvas = canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const size = Math.max(200, Math.round((rect.width || 270) * dpr));
    canvas.width = size;
    canvas.height = size;
    redrawPad();

    function getPt(e) {
      const r = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - r.left) / (r.width || 1)) * canvas.width,
        y: ((e.clientY - r.top) / (r.height || 1)) * canvas.height
      };
    }

    canvas.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      const stroke = { color: ws.penColor, width: Math.round(9 * dpr), pts: [getPt(e)] };
      ws.currentStroke = stroke;
      ws.strokes.push(stroke);
      redrawPad();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!ws.currentStroke) return;
      e.preventDefault();
      ws.currentStroke.pts.push(getPt(e));
      redrawPad();
    });
    const end = () => { ws.currentStroke = null; };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  function render() {
    const el = document.getElementById("view-writer");
    if (!el) return;
    const E = api();
    const words = E.getWords(E.getCurrentLevel());

    if (!ws.chars.length) {
      const fallbackWord = words[0] ? words[0].word : "學字";
      setWord(fallbackWord);
    }
    const curChar = ws.chars[ws.charIdx] || "字";

    el.innerHTML = `
      <div class="writer-stage">
        <div class="seg" role="tablist" aria-label="寫字練習模式" style="align-self:center;">
          <button type="button" data-wmode="animate" aria-pressed="${ws.mode === "animate"}">筆順動畫／測驗</button>
          <button type="button" data-wmode="pad" aria-pressed="${ws.mode === "pad"}">離線手寫格</button>
        </div>

        <form class="writer-input-row" id="writer-form">
          <input type="text" class="writer-input" id="writer-custom-input" placeholder="輸入任何中文字練習（例如：整齊）" maxlength="10" value="${E.esc(ws.word)}" />
          <button type="submit" class="btn-outline">載入</button>
        </form>

        <div class="writer-char-row" role="group" aria-label="揀選單字">
          ${ws.chars.map((c, i) => `
            <button type="button" class="char-btn" data-char-idx="${i}" aria-pressed="${i === ws.charIdx}">${E.esc(c)}</button>
          `).join("")}
          <button type="button" class="speak-btn" id="w-speak" style="margin-left:auto;">🔊 讀「${E.esc(curChar)}」</button>
        </div>

        <div class="writer-box-wrap">
          <div class="mizige-frame">
            ${ws.mode === "animate"
              ? `<div id="hanzi-target" class="hanzi-target" aria-label="${E.esc(curChar)} 筆順動畫"></div>`
              : `${ws.showGuide ? `<div class="pad-guide" aria-hidden="true">${E.esc(curChar)}</div>` : ""}
                 <canvas id="writer-pad-canvas" class="pad-canvas" aria-label="${E.esc(curChar)} 離線手寫描紅格"></canvas>`
            }
          </div>
        </div>

        <p class="writer-status" id="writer-status">${E.esc(ws.mode === "pad" ? "完全離線可用：用手指或觸控筆喺米字格臨摹寫字。" : ws.status || "準備載入筆順…")}</p>

        ${ws.mode === "animate" ? `
          <div class="writer-controls">
            <button type="button" class="btn-primary" id="w-play">▶ 播放筆順</button>
            <button type="button" class="btn-outline" id="w-quiz">✎ 描紅測驗</button>
            <button type="button" class="mini-btn${ws.showOutline ? " active" : ""}" id="w-outline">${ws.showOutline ? "輪廓：開" : "輪廓：關"}</button>
          </div>
        ` : `
          <div class="writer-controls">
            <button type="button" class="mini-btn${ws.showGuide ? " active" : ""}" id="p-guide">${ws.showGuide ? "底字：開" : "底字：關"}</button>
            <button type="button" class="mini-btn${ws.penColor === "#2b3a4a" ? " active" : ""}" id="p-ink">墨黑</button>
            <button type="button" class="mini-btn${ws.penColor === "#b84233" ? " active" : ""}" id="p-red">朱紅</button>
            <button type="button" class="mini-btn" id="p-undo">復原一筆</button>
            <button type="button" class="mini-btn danger-text" id="p-clear">清除</button>
          </div>
        `}

        <p class="writer-note">
          提示：筆順動畫資料來自開源字庫（Make Me a Hanzi），首次開啟某字需連網（之後會自動快取離線用）；個別漢字筆順或與香港教育局課本有異，請以學校老師教法為準。
        </p>

        <div>
          <span class="rad-meta">快選本階段生字（${E.esc(E.getLevelLabel(E.getCurrentLevel()))}）：</span>
          <div class="writer-word-chips">
            ${words.slice(0, 24).map((w) => `
              <button type="button" class="mini-btn${ws.word === extractCjkChars(w.word).join("") ? " active" : ""}" data-pick-word="${E.esc(w.word)}">${E.esc(w.word)}</button>
            `).join("")}
          </div>
        </div>
      </div>
    `;

    el.querySelectorAll("[data-wmode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ws.mode = btn.getAttribute("data-wmode");
        render();
      });
    });

    el.querySelector("#writer-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const val = el.querySelector("#writer-custom-input").value;
      if (!setWord(val)) {
        E.toast("請輸入最少一個中文字。");
        return;
      }
      render();
    });

    el.querySelectorAll("[data-char-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ws.charIdx = Number(btn.getAttribute("data-char-idx")) || 0;
        ws.strokes = [];
        render();
      });
    });

    el.querySelector("#w-speak").addEventListener("click", () => {
      E.speakZh(curChar);
    });

    el.querySelectorAll("[data-pick-word]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setWord(btn.getAttribute("data-pick-word"));
        render();
      });
    });

    if (ws.mode === "animate") {
      mountHanziWriter();
      el.querySelector("#w-play").addEventListener("click", () => {
        if (!ws.writerInst) { mountHanziWriter(); return; }
        ws.writerInst.showCharacter();
        ws.writerInst.animateCharacter();
        setStatusText(`播放緊「${curChar}」嘅筆順動畫…`);
      });
      el.querySelector("#w-quiz").addEventListener("click", () => {
        if (!ws.writerInst) { setStatusText("筆順資料未載入，可轉用「離線手寫格」。"); return; }
        setStatusText(`請喺框入面跟住筆順描寫「${curChar}」！`);
        ws.writerInst.quiz({
          onMistake: () => setStatusText("呢一筆次序或方向唔啱，再試一次！"),
          onCorrectStroke: (data) => setStatusText(`寫啱第 ${data.strokeNum + 1} 筆，繼續！`),
          onComplete: (summary) => {
            setStatusText(`完成「${curChar}」！共出錯 ${summary.totalMistakes} 次，叻！`);
            E.toast(`寫完「${curChar}」喇！`);
          }
        });
      });
      el.querySelector("#w-outline").addEventListener("click", () => {
        ws.showOutline = !ws.showOutline;
        render();
      });
    } else {
      const canvas = el.querySelector("#writer-pad-canvas");
      if (canvas) bindPadCanvas(canvas);
      el.querySelector("#p-guide").addEventListener("click", () => {
        ws.showGuide = !ws.showGuide;
        render();
      });
      el.querySelector("#p-ink").addEventListener("click", () => {
        ws.penColor = "#2b3a4a";
        render();
      });
      el.querySelector("#p-red").addEventListener("click", () => {
        ws.penColor = "#b84233";
        render();
      });
      el.querySelector("#p-undo").addEventListener("click", () => {
        ws.strokes.pop();
        redrawPad();
      });
      el.querySelector("#p-clear").addEventListener("click", () => {
        ws.strokes = [];
        redrawPad();
      });
    }
  }

  function openWord(word) {
    if (setWord(word)) {
      api().switchTab("writer");
    }
  }

  window.ZhWriter = {
    render,
    openWord,
    onLevelChange: () => {
      const words = api().getWords(api().getCurrentLevel());
      if (words[0]) setWord(words[0].word);
      else { ws.word = ""; ws.chars = []; }
    }
  };
})();
