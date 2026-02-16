/* ============================================================
   AI Spring Couplet Polaroid Generator - app.js
   ============================================================ */

/* ---- Application State ---- */
const state = {
  contentPrompt: "",
  stylePrompt: "",
  wordCount: 7,
  isGenerating: false,
  aiStatus: {
    checked: false,
    configured: false,
    model: "",
    provider: "",
    endpoint: "",
    lastError: ""
  },
  couplet: null,
  keepParts: {
    upper: false,
    lower: false,
    horizontal: false
  },
  photoDataUrl: "",
  fontFamily: "'Ma Shan Zheng', cursive",
  signature: ""
};

const renderCache = {
  fontReady: {},
  photoImageSrc: "",
  photoImage: null,
  photoImageLoadPromise: null,
  diwenTileCanvas: {}
};
let renderFrameId = 0;
let renderToken = 0;
let signatureTimerId = 0;
let aiHealthLoading = false;

const fonts = [
  { label: "毛笔行书", value: "'Ma Shan Zheng', cursive" },
  { label: "毛笔草书", value: "'Liu Jian Mao Cao', cursive" },
  { label: "芝麻行体", value: "'Zhi Mang Xing', cursive" },
  { label: "手写文艺", value: "'Long Cang', cursive" },
  { label: "可爱快乐", value: "'ZCOOL KuaiLe', sans-serif" },
  { label: "圆润黄油", value: "'ZCOOL QingKe HuangYou', sans-serif" },
  { label: "小薇宋体", value: "'ZCOOL XiaoWei', serif" },
  { label: "楷体", value: "KaiTi, STKaiti, serif" },
  { label: "隶书", value: "LiSu, SimLi, serif" },
  { label: "宋体", value: "SimSun, STSong, serif" },
  { label: "仿宋", value: "FangSong, STFangsong, serif" }
];

const contentPresets = ["家庭团圆", "事业顺利", "学业进步", "财运亨通", "健康平安", "万事如意"];
const stylePresets = ["传统", "新潮", "搞笑", "国风雅致", "热血", "轻松治愈"];
const HORIZONTAL_WORD_COUNT = 4;
const LAST_COUPLET_STORAGE_KEY = "spring-couplet:last-generated";

/* ---- Lunar Date Helper ---- */
function getLunarDateString() {
  try {
    var parts = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
      year: "numeric",
      month: "long",
      day: "numeric"
    }).formatToParts(new Date());
    var yearStem = "";
    var month = "";
    var day = "";
    parts.forEach(function (p) {
      if (p.type === "year") yearStem = p.value;
      if (p.type === "month") month = p.value;
      if (p.type === "day") day = p.value;
    });
    if (yearStem && month && day) {
      return yearStem + "年 " + month + day;
    }
  } catch (e) {}
  var now = new Date();
  return now.getFullYear() + "年" + (now.getMonth() + 1) + "月" + now.getDate() + "日";
}

/* ---- SVG Asset Preloader (for Canvas rendering) ---- */
const svgAssets = {};

(function preloadCanvasAssets() {
  var sources = {
    bg: "bg.jpg",
    diwen: "diwen.svg",
    denglong: "denglong.svg",
    biankuang: "duilianbiankuang.svg"
  };
  var keys = Object.keys(sources);
  var loaded = 0;

  keys.forEach(function (key) {
    var img = new Image();
    img.onload = function () {
      svgAssets[key] = img;
      loaded += 1;
      if (loaded === keys.length) onAssetsReady();
    };
    img.onerror = function () {
      loaded += 1;
      if (loaded === keys.length) onAssetsReady();
    };
    img.src = sources[key];
  });

  function onAssetsReady() {
    if (window.location.hash === "#/preview" && state.couplet) {
      renderPolaroid();
    }
  }
})();

/* ---- Router ---- */
const app = document.getElementById("app");

if (!window.location.hash) {
  window.location.hash = "#/generate";
}

window.addEventListener("hashchange", renderRoute);
renderRoute();

function renderRoute() {
  if (window.location.hash === "#/preview") {
    if (!state.couplet) {
      window.location.hash = "#/generate";
      return;
    }
    renderPreviewPage();
    return;
  }
  renderGeneratePage();
}

function ensureAiHealthChecked() {
  if (state.aiStatus.checked || aiHealthLoading) return;
  aiHealthLoading = true;
  fetch("/api/ai/health")
    .then(function (res) { return res.ok ? res.json() : Promise.reject(new Error("health_http_" + res.status)); })
    .then(function (data) {
      state.aiStatus.checked = true;
      state.aiStatus.configured = !!(data && data.configured);
      state.aiStatus.model = data && data.model ? String(data.model) : "";
      state.aiStatus.provider = data && data.provider ? String(data.provider) : "ai";
      state.aiStatus.endpoint = data && data.endpoint ? String(data.endpoint) : "";
      state.aiStatus.lastError = "";
      if (window.location.hash !== "#/preview") renderGeneratePage();
    })
    .catch(function (error) {
      state.aiStatus.checked = true;
      state.aiStatus.configured = false;
      state.aiStatus.lastError = String(error && error.message ? error.message : "health_failed");
      if (window.location.hash !== "#/preview") renderGeneratePage();
    })
    .finally(function () {
      aiHealthLoading = false;
    });
}

function renderAiStatusNotice() {
  if (!state.aiStatus.checked) {
    return '<div class="ai-status ai-status--loading">AI 状态检测中...</div>';
  }
  if (state.aiStatus.configured) {
    var model = state.aiStatus.model ? (" · 模型：" + escapeHtml(state.aiStatus.model)) : "";
    return '<div class="ai-status ai-status--ok">AI 已连接（' + escapeHtml(state.aiStatus.provider || "ai") + model + "）</div>";
  }
  return '<div class="ai-status ai-status--warn">AI 未配置：请设置 DEEPSEEK_API_KEY。当前会使用本地回退生成。</div>';
}

/* ============================================================
   Generate Page
   ============================================================ */
function renderGeneratePage() {
  ensureAiHealthChecked();

  var contentPresetButtons = contentPresets
    .map(function (item) { return '<button type="button" data-content-preset="' + escapeHtml(item) + '">' + escapeHtml(item) + "</button>"; })
    .join("");
  var stylePresetButtons = stylePresets
    .map(function (item) { return '<button type="button" data-style-preset="' + escapeHtml(item) + '">' + escapeHtml(item) + "</button>"; })
    .join("");
  var aiStatusHtml = renderAiStatusNotice();

  app.innerHTML = `
    <main class="page">
      <section class="hero">
        <img class="hero-deco" src="horse.svg" alt="" />
        <h1 class="hero-title">贴一副对联吧！</h1>
        <p class="hero-sub">AI 生成一副你喜欢的对联，然后把它“贴”在门上</p>
      </section>

      <section class="card generate-shell">
        ${aiStatusHtml}
        <div class="generate-layout">
          <div class="generate-main">
            <div class="row">
              <div>
                <label for="contentPromptInput">内容提示词</label>
                <textarea id="contentPromptInput" placeholder="例如：家庭团圆、事业顺利、龙腾虎跃...">${escapeHtml(state.contentPrompt)}</textarea>
                <div class="notice">描述你想表达的主题、对象、祝福场景。</div>
              </div>
            </div>

            <div class="row">
              <div>
                <label for="stylePromptInput">风格提示词</label>
                <input id="stylePromptInput" type="text" placeholder="例如：传统 / 新潮 / 搞笑 / 国风雅致" value="${escapeHtml(state.stylePrompt)}" maxlength="30" />
                <div class="notice">可自由输入风格词，不限于固定选项。</div>
              </div>
            </div>

            <div class="row">
              <div>
                <label for="wordCountInput">每联字数（自定义）</label>
                <input id="wordCountInput" type="number" min="4" max="8" value="${state.wordCount}" />
                <div class="notice">建议 5/7，支持 4-8 字；横批固定 ${HORIZONTAL_WORD_COUNT} 字。</div>
              </div>
            </div>

            <div class="actions">
              <button id="generateBtn" class="primary" ${state.isGenerating ? "disabled" : ""}>${state.isGenerating ? "<span class=\"spinner\"></span> 生成中..." : "生成春联"}</button>
              <button id="regenBtn" class="ghost" ${state.isGenerating ? "disabled" : ""}>重新生成</button>
              <button id="nextBtn" class="secondary" ${state.couplet ? "" : "disabled"}>下一步</button>
            </div>

            <div class="result" id="resultBox">
              ${renderCoupletResult()}
            </div>
          </div>

          <aside class="generate-side">
            <section class="preset-card">
              <label>内容推荐</label>
              <div class="switch" id="contentPresetSwitch">
                ${contentPresetButtons}
              </div>
            </section>

            <section class="preset-card">
              <label>风格推荐</label>
              <div class="switch" id="stylePresetSwitch">
                ${stylePresetButtons}
              </div>
            </section>
          </aside>
        </div>
      </section>
    </main>
  `;

  bindGenerateEvents();
}

function bindGenerateEvents() {
  var contentPromptInput = document.getElementById("contentPromptInput");
  var stylePromptInput = document.getElementById("stylePromptInput");
  var wordCountInput = document.getElementById("wordCountInput");
  var generateBtn = document.getElementById("generateBtn");
  var regenBtn = document.getElementById("regenBtn");
  var nextBtn = document.getElementById("nextBtn");

  contentPromptInput.addEventListener("input", function (event) {
    state.contentPrompt = event.target.value;
  });

  stylePromptInput.addEventListener("input", function (event) {
    state.stylePrompt = event.target.value;
  });

  wordCountInput.addEventListener("input", function (event) {
    state.wordCount = Number(event.target.value || 0);
  });

  document.getElementById("contentPresetSwitch").addEventListener("click", function (event) {
    var value = event.target && event.target.dataset ? event.target.dataset.contentPreset : "";
    if (!value) return;
    state.contentPrompt = value;
    contentPromptInput.value = value;
  });

  document.getElementById("stylePresetSwitch").addEventListener("click", function (event) {
    var value = event.target && event.target.dataset ? event.target.dataset.stylePreset : "";
    if (!value) return;
    state.stylePrompt = value;
    stylePromptInput.value = value;
  });

  generateBtn.addEventListener("click", async function () {
    await tryGenerate();
  });

  regenBtn.addEventListener("click", async function () {
    if (!state.contentPrompt.trim()) {
      alert("请先输入内容提示词。");
      return;
    }
    await tryGenerate(true);
  });

  nextBtn.addEventListener("click", function () {
    if (!state.couplet) {
      alert("请先生成春联。");
      return;
    }
    window.location.hash = "#/preview";
  });

  bindResultEvents();
}

function bindResultEvents() {
  var keepUpper = document.getElementById("keepUpper");
  var keepLower = document.getElementById("keepLower");
  var keepHorizontal = document.getElementById("keepHorizontal");
  if (!keepUpper || !keepLower || !keepHorizontal) return;

  keepUpper.addEventListener("change", function (event) {
    state.keepParts.upper = !!event.target.checked;
  });
  keepLower.addEventListener("change", function (event) {
    state.keepParts.lower = !!event.target.checked;
  });
  keepHorizontal.addEventListener("change", function (event) {
    state.keepParts.horizontal = !!event.target.checked;
  });
}

/* ============================================================
   Preview Page
   ============================================================ */
function renderPreviewPage() {
  var fontOptions = fonts
    .map(function (font) {
      return '<option value="' + font.value + '" ' + (font.value === state.fontFamily ? "selected" : "") + ">" + font.label + "</option>";
    })
    .join("");

  var photoSlotContent = state.photoDataUrl
    ? '<img id="photoPreview" src="' + state.photoDataUrl + '" alt="photo" />'
    : '<div class="photo-placeholder">点击下方上传照片</div>';

  app.innerHTML = `
    <main class="page">
      <section class="hero">
        <h1 class="hero-title">对联贴好啦！</h1>
        <p class="hero-sub">上传照片、选字体，导出你的专属拍立得</p>
      </section>

      <section class="preview-layout" style="margin-top:16px;">
        <div class="scene unfold" id="scene">
          <div class="horizontal" id="horizontalText">
            <img class="h-lantern" src="denglong.svg" alt="" />
            <span>${escapeHtml(state.couplet.horizontal)}</span>
            <img class="h-lantern" src="denglong.svg" alt="" />
          </div>
          <div class="couplet left">
            <img class="couplet-border couplet-border-top" src="duilianbiankuang.svg" alt="" />
            <div class="vert" id="upperText">${escapeHtml(state.couplet.upper)}</div>
            <img class="couplet-border couplet-border-bottom" src="duilianbiankuang.svg" alt="" />
          </div>
          <div class="couplet right">
            <img class="couplet-border couplet-border-top" src="duilianbiankuang.svg" alt="" />
            <div class="vert" id="lowerText">${escapeHtml(state.couplet.lower)}</div>
            <img class="couplet-border couplet-border-bottom" src="duilianbiankuang.svg" alt="" />
          </div>
          <div class="photo-slot" id="photoSlot">
            ${photoSlotContent}
          </div>
        </div>

        <div class="controls">
          <section class="card">
            <label for="photoInput">上传照片</label>
            <input id="photoInput" type="file" accept="image/*" />
            <div class="notice">建议竖图，系统将按 3:4 区域展示。</div>
          </section>

          <section class="card">
            <label for="fontSelect">春联字体</label>
            <select id="fontSelect">${fontOptions}</select>
            <div class="font-preview" id="fontPreview">福启新岁 万事胜意</div>
          </section>

          <section class="card">
            <label for="signatureInput">地点 / 署名</label>
            <input id="signatureInput" type="text" placeholder="例：北京 · 小明" value="${escapeHtml(state.signature)}" maxlength="20" />
          </section>

          <section class="card">
            <label>导出预览（拍立得）</label>
            <canvas id="renderCanvas" width="1080" height="1350"></canvas>
            <div class="actions">
              <button id="backBtn" class="ghost">返回修改</button>
              <button id="renderBtn" class="secondary">刷新合成</button>
              <button id="downloadBtn" class="primary">导出 PNG</button>
            </div>
          </section>
        </div>
      </section>
    </main>
  `;

  bindPreviewEvents();
  applyFont();
  renderPolaroid();
}

function bindPreviewEvents() {
  var photoInput = document.getElementById("photoInput");
  var fontSelect = document.getElementById("fontSelect");

  photoInput.addEventListener("change", function (event) {
    var fileList = event.target.files || [];
    var file = fileList[0];
    if (!file) return;

    var reader = new FileReader();
    reader.onload = function () {
      state.photoDataUrl = String(reader.result || "");
      renderCache.photoImageSrc = "";
      renderCache.photoImage = null;
      renderCache.photoImageLoadPromise = null;
      updatePreviewPhotoSlot();
      scheduleRenderPolaroid();
    };
    reader.readAsDataURL(file);
  });

  fontSelect.addEventListener("change", function (event) {
    state.fontFamily = event.target.value;
    applyFont();
    scheduleRenderPolaroid();
  });

  var signatureInput = document.getElementById("signatureInput");
  signatureInput.addEventListener("input", function (event) {
    state.signature = event.target.value;
    if (signatureTimerId) clearTimeout(signatureTimerId);
    signatureTimerId = setTimeout(function () {
      scheduleRenderPolaroid();
    }, 80);
  });

  document.getElementById("backBtn").addEventListener("click", function () {
    window.location.hash = "#/generate";
  });

  document.getElementById("renderBtn").addEventListener("click", function () {
    renderPolaroid();
  });

  document.getElementById("downloadBtn").addEventListener("click", function () {
    renderPolaroid(true);
  });
}

function applyFont() {
  var ids = ["upperText", "lowerText", "horizontalText", "fontPreview"];
  var allText = "";
  if (state.couplet) {
    allText = (state.couplet.upper || "") + (state.couplet.lower || "") + (state.couplet.horizontal || "");
  }
  if (!allText) allText = "福启新岁万事胜意";
  if (state.signature) {
    allText += state.signature;
  }

  function setFont() {
    ids.forEach(function (id) {
      var element = document.getElementById(id);
      if (element) {
        element.style.fontFamily = state.fontFamily;
      }
    });
  }

  setFont();
  ensureFontReady("32px " + state.fontFamily, allText).then(function () {
    setFont();
    scheduleRenderPolaroid();
  });
}

/* ============================================================
   Canvas - Polaroid Rendering
   ============================================================ */
function renderPolaroid(download) {
  var canvas = document.getElementById("renderCanvas");
  if (!canvas) return;

  var allText = "";
  if (state.couplet) {
    allText = (state.couplet.upper || "") + (state.couplet.lower || "") + (state.couplet.horizontal || "");
  }
  if (state.signature) {
    allText += state.signature;
  }
  if (!allText) allText = "福";

  var fontSpec = "48px " + state.fontFamily;
  var token = ++renderToken;

  ensureFontReady(fontSpec, allText).then(function () {
    if (!download && token !== renderToken) return;
    doRenderPolaroid(canvas, download, token);
  });
}

function doRenderPolaroid(canvas, download, token) {
  var ctx = canvas.getContext("2d");
  if (!ctx) return;

  var W = canvas.width;
  var H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  /* 1 - Background: cover-fill canvas (center + crop) */
  if (svgAssets.bg) {
    ctx.fillStyle = "#f8593c";
    ctx.fillRect(0, 0, W, H);
    var bgIW = svgAssets.bg.naturalWidth || svgAssets.bg.width || 1040;
    var bgIH = svgAssets.bg.naturalHeight || svgAssets.bg.height || 624;
    var bgScale = Math.max(W / bgIW, H / bgIH);
    var bgDW = bgIW * bgScale;
    var bgDH = bgIH * bgScale;
    var bgDX = (W - bgDW) / 2;
    var bgDY = (H - bgDH) / 2;
    ctx.drawImage(svgAssets.bg, bgDX, bgDY, bgDW, bgDH);
  } else {
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#f8ddb4");
    bg.addColorStop(1, "#e8b164");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }
  /* 2 - White polaroid frame */
  ctx.fillStyle = "#f8f3ea";
  roundRect(ctx, 90, 120, 900, 1060, 18, true, false);
  /* 3 - Photo area base */
  ctx.fillStyle = "#f0eadf";
  roundRect(ctx, 145, 175, 790, 790, 12, true, false);
  /* 4 - Photo or placeholder, then all decorations */
  if (state.photoDataUrl) {
    getPhotoImageReady().then(function (img) {
      if (!download && token !== renderToken) return;
      drawPhotoCover(ctx, img, 145, 175, 790, 790);
      drawCanvasDecorations(ctx, W, H);
      if (download) downloadCanvas(canvas);
    }).catch(function () {
      if (!download && token !== renderToken) return;
      drawPhotoPlaceholder(ctx, W, H);
      drawCanvasDecorations(ctx, W, H);
      if (download) downloadCanvas(canvas);
    });
    return;
  } else {
    drawPhotoPlaceholder(ctx, W, H);
    drawCanvasDecorations(ctx, W, H);
    if (download) downloadCanvas(canvas);
    return;
  }
}

/* ---- All Canvas Overlay Decorations ---- */
function drawCanvasDecorations(ctx, W, H) {
  var charCount = state.couplet.upper.length;
  var LX = 200;
  var RX = 790;
  var SY = 220;
  var SW = 90;
  var CHAR_STEP = 80;
  var SH = charCount * CHAR_STEP + 60;
  var BORDER_H = 12;
  /* Left couplet strip */
  ctx.fillStyle = "#b31312";
  roundRect(ctx, LX, SY, SW, SH, 6, true, false);
  /* Right couplet strip */
  ctx.fillStyle = "#b31312";
  roundRect(ctx, RX, SY, SW, SH, 6, true, false);
  /* Diwen texture on both strips */
  if (svgAssets.diwen) {
    drawDiwenOnArea(ctx, LX, SY, SW, SH, 6);
    drawDiwenOnArea(ctx, RX, SY, SW, SH, 6);
  }
  /* Border decorations on strips (top + bottom) */
  if (svgAssets.biankuang) {
    ctx.globalAlpha = 0.9;
    ctx.drawImage(svgAssets.biankuang, LX + 2, SY + 4, SW - 4, BORDER_H);
    ctx.drawImage(svgAssets.biankuang, LX + 2, SY + SH - BORDER_H - 4, SW - 4, BORDER_H);
    ctx.drawImage(svgAssets.biankuang, RX + 2, SY + 4, SW - 4, BORDER_H);
    ctx.drawImage(svgAssets.biankuang, RX + 2, SY + SH - BORDER_H - 4, SW - 4, BORDER_H);
    ctx.globalAlpha = 1;
  }
  /* Couplet text (adapts to word count) */
  drawCoupletText(ctx, state.couplet.upper, LX + SW / 2, SY, SH, BORDER_H);
  drawCoupletText(ctx, state.couplet.lower, RX + SW / 2, SY, SH, BORDER_H);
  /* Horizontal strip */
  var HW = 400;
  var HX = (W - HW) / 2;
  var HY = 190;
  var HH = 94;

  ctx.fillStyle = "#b31312";
  roundRect(ctx, HX, HY, HW, HH, 8, true, false);
  /* Diwen on horizontal strip */
  if (svgAssets.diwen) {
    drawDiwenOnArea(ctx, HX, HY, HW, HH, 8);
  }
  /* Lanterns inside horizontal strip, flanking text */
  var lRatio = 43.19 / 35.47;
  var lw = 34;
  var lh = lw * lRatio;
  var lanternPad = 12;

  if (svgAssets.denglong) {
    var lanternY = HY + (HH - lh) / 2;
    ctx.drawImage(svgAssets.denglong, HX + lanternPad, lanternY, lw, lh);
    ctx.drawImage(svgAssets.denglong, HX + HW - lw - lanternPad, lanternY, lw, lh);
  }
  /* Horizontal text (centered between lanterns) */
  ctx.save();
  var hFontSize = Math.min(58, (HH - 20) * 0.72);
  ctx.font = hFontSize + "px " + state.fontFamily;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#d9aa4a";
  ctx.fillText(state.couplet.horizontal, HX + HW / 2, HY + HH / 2);
  ctx.restore();
  /* Bottom: lunar date */
  ctx.fillStyle = "#6f3d1f";
  ctx.font = "34px serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(getLunarDateString(), W / 2, 1060);
  /* Bottom: signature / location */
  if (state.signature) {
    ctx.fillStyle = "#8c6239";
    ctx.font = "28px sans-serif";
    ctx.fillText(state.signature, W / 2, 1105);
  }
}

/* ---- Draw diwen.svg as semi-transparent tile inside a clipped area ---- */
function drawDiwenOnArea(ctx, x, y, w, h, radius) {
  ctx.save();
  ctx.globalAlpha = 0.12;
  roundRect(ctx, x, y, w, h, radius, false, false);
  ctx.clip();

  var tileCanvas = getDiwenTileCanvas(45);
  if (tileCanvas) {
    var pattern = ctx.createPattern(tileCanvas, "repeat");
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(x, y, w, h);
    }
  }

  ctx.restore();
}

function getDiwenTileCanvas(size) {
  if (!svgAssets.diwen) return null;
  if (renderCache.diwenTileCanvas[size]) return renderCache.diwenTileCanvas[size];

  var tile = document.createElement("canvas");
  tile.width = size;
  tile.height = size;
  var tctx = tile.getContext("2d");
  if (!tctx) return null;
  tctx.drawImage(svgAssets.diwen, 0, 0, size, size);
  renderCache.diwenTileCanvas[size] = tile;
  return tile;
}

/* ---- Draw couplet text with adaptive sizing ---- */
function drawCoupletText(ctx, text, centerX, stripY, stripH, borderH) {
  var count = text.length;
  if (count === 0) return;

  var pad = borderH + 12;
  var availH = stripH - 2 * pad;
  var step = Math.min(92, availH / count);
  var fontSize = Math.min(64, Math.floor(step * 0.72));
  var totalH = step * (count - 1);
  var startY = stripY + pad + (availH - totalH) / 2;

  ctx.save();
  ctx.font = fontSize + "px " + state.fontFamily;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#d9aa4a";

  text.split("").forEach(function (char, i) {
    ctx.fillText(char, centerX, startY + i * step);
  });

  ctx.restore();
}

/* ============================================================
   Couplet Generation
   ============================================================ */
async function tryGenerate(isRegenerate) {
  if (state.isGenerating) return;

  var contentPrompt = state.contentPrompt.trim();
  var stylePrompt = state.stylePrompt.trim();
  if (!contentPrompt) {
    alert("请输入内容提示词后再生成。");
    return;
  }

  if (!Number.isInteger(state.wordCount) || state.wordCount < 4 || state.wordCount > 8) {
    alert("字数请设置为 4 到 8 的整数。");
    return;
  }

  var lockedParts = getLockedPartsFromState();
  var lockError = validateLockedPartsForWordCount(lockedParts, state.wordCount);
  if (lockError) {
    alert(lockError);
    return;
  }

  state.isGenerating = true;
  renderGeneratePage();

  var previousCouplet = snapshotCurrentCouplet();
  var avoidCouplet = getLastGeneratedCoupletFromStorage(state.wordCount);
  var generated = null;
  var didGenerate = false;
  var usedFallback = false;
  var fallbackReason = "";
  var apiError = null;
  try {
    var maxApiAttempts = isRegenerate ? 3 : 4;
    for (var apiAttempt = 1; apiAttempt <= maxApiAttempts; apiAttempt += 1) {
      try {
        var candidate = await requestCoupletFromApi({
          content_prompt: contentPrompt,
          style_prompt: stylePrompt,
          word_count: state.wordCount,
          locked_parts: lockedParts,
          regenerate: !!isRegenerate,
          previous_couplet: previousCouplet || undefined,
          avoid_couplet: avoidCouplet || undefined,
          request_seed: buildRequestSeed(contentPrompt, stylePrompt, apiAttempt, !!isRegenerate)
        });

        var balanceCheck = isCoupletBalanced(candidate.upper, candidate.lower, state.wordCount);
        if (!balanceCheck.ok) {
          apiError = new Error("couplet_balance_not_good");
          apiError.apiMessage = "AI 结果对仗工整度不足，已自动重试。";
          if (apiAttempt < maxApiAttempts) continue;
          break;
        }
        if (isRegenerate && previousCouplet && !isGenerationDiverseEnough(previousCouplet, candidate, lockedParts, state.wordCount)) {
          apiError = new Error("regenerate_too_similar");
          apiError.apiMessage = "AI 重生成结果与上一版差异不足，已自动重试。";
          if (apiAttempt < maxApiAttempts) continue;
          break;
        }
        if (isDuplicateAgainstRecent(candidate, previousCouplet, avoidCouplet, lockedParts)) {
          apiError = new Error("generation_duplicated_recent");
          apiError.apiMessage = "AI 结果与最近一次重复，已自动重试。";
          if (apiAttempt < maxApiAttempts) continue;
          break;
        }
        generated = candidate;
        apiError = null;
        break;
      } catch (error) {
        apiError = error;
        if (apiAttempt < maxApiAttempts && canRetryApiGenerate(error)) {
          continue;
        }
        break;
      }
    }

    if (!generated) {
      usedFallback = true;
      fallbackReason = formatApiErrorMessage(apiError);
      generated = generateLocalCoupletWithRetries(
        contentPrompt,
        state.wordCount,
        stylePrompt,
        lockedParts,
        !!isRegenerate,
        previousCouplet,
        avoidCouplet
      );
    }

    var invalidUpper = !lockedParts.upper && (!generated.upper || countChars(generated.upper) !== state.wordCount);
    var invalidLower = !lockedParts.lower && (!generated.lower || countChars(generated.lower) !== state.wordCount);
    var invalidHorizontal = !lockedParts.horizontal && (!generated.horizontal || countChars(generated.horizontal) !== HORIZONTAL_WORD_COUNT);
    var invalidBalance = generated ? !isCoupletBalanced(generated.upper, generated.lower, state.wordCount).ok : true;
    var invalidDuplicate = generated ? isDuplicateAgainstRecent(generated, previousCouplet, avoidCouplet, lockedParts) : true;
    if (!generated || invalidUpper || invalidLower || invalidHorizontal || invalidBalance || invalidDuplicate) {
      if (!usedFallback) {
        usedFallback = true;
        fallbackReason = fallbackReason || "AI 结果质量校验未通过，已切换本地生成。";
      }
      generated = generateLocalCoupletWithRetries(
        contentPrompt,
        state.wordCount,
        stylePrompt,
        lockedParts,
        !!isRegenerate,
        previousCouplet,
        avoidCouplet
      );
    }

    state.couplet = {
      upper: lockedParts.upper || generated.upper,
      lower: lockedParts.lower || generated.lower,
      horizontal: lockedParts.horizontal || generated.horizontal,
      contentPrompt: contentPrompt,
      stylePrompt: stylePrompt,
      reason: generated.reason || buildGenerationReason(contentPrompt, stylePrompt, generated.styleTag, lockedParts, state.wordCount, generated),
      source: usedFallback ? "local_fallback" : "ai",
      fallbackReason: fallbackReason
    };
    saveLastGeneratedCoupletToStorage(state.couplet);
    didGenerate = true;
  } finally {
    state.isGenerating = false;
  }
  if (didGenerate) {
    renderRoute();
  } else {
    renderGeneratePage();
  }
}

function formatApiErrorMessage(error) {
  if (!error) return "AI 请求失败";
  if (error.apiMessage) return String(error.apiMessage);
  if (error.message === "couplet_balance_not_good") return "生成结果对仗工整度不足";
  if (error.message === "generation_duplicated_recent") return "生成结果与最近一次重复";
  if (error.message === "regenerate_too_similar") return "重生成结果与上一版差异不足";
  if (error.status === 409) return "重生成结果与上一版过于相似";
  if (error.status === 501) return "AI 未配置（请设置 DEEPSEEK_API_KEY）";
  if (error.name === "AbortError") return "AI 请求超时";
  return String(error.message || "AI 请求失败");
}

function snapshotCurrentCouplet() {
  if (!state.couplet) return null;
  return {
    upper: String(state.couplet.upper || ""),
    lower: String(state.couplet.lower || ""),
    horizontal: String(state.couplet.horizontal || "")
  };
}

function buildRequestSeed(contentPrompt, stylePrompt, attempt, isRegenerate) {
  var mode = isRegenerate ? "regen" : "generate";
  var raw = mode + "|" + String(Date.now()) + "|" + Math.random().toString(36).slice(2, 10) + "|" + String(attempt || 1) + "|" + contentPrompt + "|" + stylePrompt;
  return String(Math.abs(hashCode(raw)));
}

function canRetryApiGenerate(error) {
  if (!error) return false;
  if (error.name === "AbortError") return true;
  if (error.status === 409) return true;
  if (error.status === 400 || error.status === 413 || error.status === 501) return false;
  if (typeof error.status === "number" && error.status >= 500) return true;
  return false;
}

function generateLocalCoupletWithRetries(contentPrompt, count, stylePrompt, lockedParts, isRegenerate, previousCouplet, avoidCouplet) {
  var attempts = isRegenerate ? 8 : 4;
  var candidate = null;
  for (var i = 1; i <= attempts; i += 1) {
    candidate = generateCouplet(contentPrompt, count, stylePrompt, lockedParts, buildLocalSalt(isRegenerate, i));
    var balancedOk = isCoupletBalanced(candidate.upper, candidate.lower, count).ok;
    var diverseOk = !isRegenerate || !previousCouplet || isGenerationDiverseEnough(previousCouplet, candidate, lockedParts, count);
    var duplicateOk = !isDuplicateAgainstRecent(candidate, previousCouplet, avoidCouplet, lockedParts);
    if (balancedOk && diverseOk && duplicateOk) {
      return candidate;
    }
  }
  for (var extra = 1; extra <= 24; extra += 1) {
    var fallbackCandidate = generateCouplet(contentPrompt, count, stylePrompt, lockedParts, buildLocalSalt(isRegenerate, attempts + extra));
    if (isCoupletBalanced(fallbackCandidate.upper, fallbackCandidate.lower, count).ok &&
      !isDuplicateAgainstRecent(fallbackCandidate, previousCouplet, avoidCouplet, lockedParts)) {
      return fallbackCandidate;
    }
  }
  return candidate || generateCouplet(contentPrompt, count, stylePrompt, lockedParts, buildLocalSalt(isRegenerate, attempts + 99));
}

function buildLocalSalt(isRegenerate, attempt) {
  var raw = (isRegenerate ? "regen" : "generate") + "|" + String(Date.now()) + "|" + Math.random().toString(36).slice(2, 10) + "|" + String(attempt || 1);
  return Math.abs(hashCode(raw));
}

function isGenerationDiverseEnough(previousCouplet, newCouplet, lockedParts, wordCount) {
  if (!previousCouplet || !newCouplet) return true;

  var checks = [];
  if (!lockedParts.upper && previousCouplet.upper && newCouplet.upper) {
    checks.push({
      prev: previousCouplet.upper,
      next: newCouplet.upper,
      minDiff: Math.max(2, Math.ceil(wordCount * 0.5))
    });
  }
  if (!lockedParts.lower && previousCouplet.lower && newCouplet.lower) {
    checks.push({
      prev: previousCouplet.lower,
      next: newCouplet.lower,
      minDiff: Math.max(2, Math.ceil(wordCount * 0.5))
    });
  }
  if (!lockedParts.horizontal && previousCouplet.horizontal && newCouplet.horizontal) {
    checks.push({
      prev: previousCouplet.horizontal,
      next: newCouplet.horizontal,
      minDiff: 2
    });
  }

  if (!checks.length) return true;
  return checks.every(function (item) {
    return countDifferentChars(item.prev, item.next) >= item.minDiff;
  });
}

function countDifferentChars(a, b) {
  var aChars = [...String(a || "")];
  var bChars = [...String(b || "")];
  var maxLen = Math.max(aChars.length, bChars.length);
  var diff = 0;
  for (var i = 0; i < maxLen; i += 1) {
    if ((aChars[i] || "") !== (bChars[i] || "")) diff += 1;
  }
  return diff;
}

function countSamePositionChars(a, b) {
  var aChars = [...String(a || "")];
  var bChars = [...String(b || "")];
  var maxLen = Math.min(aChars.length, bChars.length);
  var same = 0;
  for (var i = 0; i < maxLen; i += 1) {
    if (aChars[i] === bChars[i]) same += 1;
  }
  return same;
}

function isCoupletBalanced(upper, lower, wordCount) {
  var u = String(upper || "");
  var l = String(lower || "");
  if (!u || !l) return { ok: false, reason: "empty" };
  if (countChars(u) !== wordCount || countChars(l) !== wordCount) return { ok: false, reason: "length_mismatch" };
  if (u === l) return { ok: false, reason: "same_line" };

  var samePos = countSamePositionChars(u, l);
  var maxSamePos = Math.max(1, Math.floor(wordCount / 3));
  if (samePos > maxSamePos) return { ok: false, reason: "too_many_same_position_chars" };

  var uChars = [...u];
  var lChars = [...l];
  var edgeSame = 0;
  if (uChars[0] === lChars[0]) edgeSame += 1;
  if (uChars[uChars.length - 1] === lChars[lChars.length - 1]) edgeSame += 1;
  if (edgeSame >= 2) return { ok: false, reason: "edge_chars_same" };

  return { ok: true };
}

function isSameCouplet(a, b) {
  if (!a || !b) return false;
  return normalizeLine(a.upper) === normalizeLine(b.upper) &&
    normalizeLine(a.lower) === normalizeLine(b.lower) &&
    normalizeHorizontal(a.horizontal) === normalizeHorizontal(b.horizontal);
}

function hasAllPartsLocked(lockedParts) {
  if (!lockedParts) return false;
  return !!(lockedParts.upper && lockedParts.lower && lockedParts.horizontal);
}

function isDuplicateAgainstRecent(candidate, previousCouplet, avoidCouplet, lockedParts) {
  if (!candidate || hasAllPartsLocked(lockedParts)) return false;
  if (previousCouplet && isSameCouplet(previousCouplet, candidate)) return true;
  if (avoidCouplet && isSameCouplet(avoidCouplet, candidate)) return true;
  return false;
}

function getLastGeneratedCoupletFromStorage(wordCount) {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    var raw = window.localStorage.getItem(LAST_COUPLET_STORAGE_KEY);
    if (!raw) return null;
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    var upper = normalizeLine(parsed.upper || "");
    var lower = normalizeLine(parsed.lower || "");
    var horizontal = normalizeHorizontal(parsed.horizontal || "");
    if (!upper || !lower || !horizontal) return null;
    if (wordCount && (countChars(upper) !== wordCount || countChars(lower) !== wordCount)) return null;
    if (countChars(horizontal) !== HORIZONTAL_WORD_COUNT) return null;
    return { upper: upper, lower: lower, horizontal: horizontal };
  } catch (e) {
    return null;
  }
}

function saveLastGeneratedCoupletToStorage(couplet) {
  if (!couplet || typeof window === "undefined" || !window.localStorage) return;
  try {
    var payload = {
      upper: String(couplet.upper || ""),
      lower: String(couplet.lower || ""),
      horizontal: String(couplet.horizontal || ""),
      savedAt: Date.now()
    };
    window.localStorage.setItem(LAST_COUPLET_STORAGE_KEY, JSON.stringify(payload));
  } catch (e) {}
}

function getLockedPartsFromState() {
  if (!state.couplet) {
    return { upper: "", lower: "", horizontal: "" };
  }
  return {
    upper: state.keepParts.upper ? state.couplet.upper : "",
    lower: state.keepParts.lower ? state.couplet.lower : "",
    horizontal: state.keepParts.horizontal ? state.couplet.horizontal : ""
  };
}

function validateLockedPartsForWordCount(lockedParts, wordCount) {
  if (lockedParts.upper && countChars(lockedParts.upper) !== wordCount) {
    return "已保留的上联字数与当前设置不一致，请取消保留上联或调整字数。";
  }
  if (lockedParts.lower && countChars(lockedParts.lower) !== wordCount) {
    return "已保留的下联字数与当前设置不一致，请取消保留下联或调整字数。";
  }
  if (lockedParts.horizontal && countChars(lockedParts.horizontal) !== HORIZONTAL_WORD_COUNT) {
    return "已保留的横批必须固定为 4 字，请取消保留横批后重新生成。";
  }
  return "";
}

async function requestCoupletFromApi(payload) {
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, 12000);

  try {
    var response = await fetch("/api/couplets/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!response.ok) {
      var errPayload = null;
      try {
        errPayload = await response.json();
      } catch (e) {}
      var apiError = new Error("api_error_" + response.status);
      apiError.status = response.status;
      apiError.apiMessage = errPayload && (errPayload.message || errPayload.error)
        ? String(errPayload.message || errPayload.error)
        : "";
      throw apiError;
    }

    var data = await response.json();
    var lockedParts = payload.locked_parts || {};
    var upper = lockedParts.upper || normalizeLine(data && data.upper ? data.upper : "");
    var lower = lockedParts.lower || normalizeLine(data && data.lower ? data.lower : "");
    var horizontal = lockedParts.horizontal || normalizeHorizontal(data && data.horizontal ? data.horizontal : "");
    var reason = data && data.reason ? String(data.reason) : "";

    if (!upper || !lower || !horizontal) {
      throw new Error("invalid_payload");
    }
    if (countChars(upper) !== payload.word_count || countChars(lower) !== payload.word_count) {
      throw new Error("invalid_payload_word_count");
    }
    if (countChars(horizontal) !== HORIZONTAL_WORD_COUNT) {
      throw new Error("invalid_payload");
    }
    if (!isCoupletBalanced(upper, lower, payload.word_count).ok) {
      throw new Error("invalid_payload_balance");
    }

    return {
      upper: upper,
      lower: lower,
      horizontal: horizontal,
      reason: reason,
      styleTag: resolveStyleTag(payload.style_prompt || "")
    };
  } finally {
    clearTimeout(timer);
  }
}

function resolveStyleTag(stylePrompt) {
  var text = String(stylePrompt || "");
  var funnyKeywords = ["搞笑", "幽默", "沙雕", "脑洞", "整活", "玩梗"];
  if (funnyKeywords.some(function (word) { return text.includes(word); })) {
    return "funny";
  }
  var trendyKeywords = ["新潮", "潮流", "网感", "赛博", "年轻", "酷", "流行"];
  if (trendyKeywords.some(function (word) { return text.includes(word); })) {
    return "trendy";
  }
  return "traditional";
}

function generateCouplet(contentPrompt, count, stylePrompt, lockedParts, salt) {
  if (salt === undefined) salt = 1;
  var styleTag = resolveStyleTag(stylePrompt);
  var tokens = tokenizePrompt(contentPrompt + " " + stylePrompt);
  var lexicon = styleTag === "traditional" ? traditionalLexicon() : (styleTag === "funny" ? funnyLexicon() : trendyLexicon());
  var upper = lockedParts.upper || buildLine(count, ["春", "福", "瑞"], tokens, lexicon, salt);
  var lower = lockedParts.lower || buildLine(count, ["喜", "吉", "安"], tokens.slice().reverse(), lexicon, salt + 11);

  var horizontalPool = styleTag === "traditional"
    ? ["吉庆有余", "万事顺遂", "新春纳福", "福满人间", "岁岁平安"]
    : (styleTag === "funny"
      ? ["笑口常开", "快乐翻倍", "好运接龙", "一路开挂", "日子有梗"]
      : ["好运拉满", "心想全开", "开年爆灯", "快乐上线", "新年开挂"]);

  var horizontalCandidate = lockedParts.horizontal || horizontalPool[(Math.abs(hashCode(contentPrompt + stylePrompt)) + salt) % horizontalPool.length];
  var horizontal = normalizeHorizontal(horizontalCandidate) || horizontalPool[0];
  var result = {
    upper: upper,
    lower: lower,
    horizontal: horizontal,
    styleTag: styleTag
  };
  result.reason = buildGenerationReason(contentPrompt, stylePrompt, styleTag, lockedParts, count, result);
  return {
    upper: result.upper,
    lower: result.lower,
    horizontal: result.horizontal,
    styleTag: result.styleTag,
    reason: result.reason
  };
}

function traditionalLexicon() {
  return ["春", "福", "瑞", "安", "和", "盛", "昌", "顺", "泰", "锦", "鸿", "华", "祥", "盈", "宁", "康"];
}

function trendyLexicon() {
  return ["燃", "酷", "潮", "乐", "旺", "赞", "飒", "嗨", "红", "闪", "爆", "稳", "爽", "跃", "耀", "新"];
}

function funnyLexicon() {
  return ["笑", "乐", "梗", "逗", "喜", "旺", "顺", "甜", "赞", "妙", "牛", "红", "嗨", "开", "发", "福"];
}

function buildGenerationReason(contentPrompt, stylePrompt, styleTag, lockedParts, count, generated) {
  var styleName = styleTag === "traditional" ? "传统" : (styleTag === "funny" ? "搞笑" : "新潮");
  var contentKeywords = extractKeywords(contentPrompt, 4);
  var styleKeywords = extractKeywords(stylePrompt, 3);
  var keepText = describeKeepParts(lockedParts);
  var styleStrategy = describeStyleStrategy(styleTag, stylePrompt);
  var structureText = "采用“上联铺意、下联收势、横批点题”的三段结构，每联控制在" + count + "字。";
  var lexicalText = describeLexicalChoice(styleTag, generated);
  var keywordText = contentKeywords.length
    ? ("围绕主题词“" + contentKeywords.join("、") + "”展开。")
    : "依据你输入的主题语义展开。";
  var styleKeywordText = styleKeywords.length
    ? ("风格参考词“" + styleKeywords.join("、") + "”参与了语气调节。")
    : "未提供明确风格词，使用默认风格策略。";

  return "① " + keywordText +
    " ② " + styleStrategy + styleKeywordText +
    " ③ " + structureText + keepText +
    " ④ " + lexicalText;
}

function extractKeywords(text, limit) {
  var tokens = tokenizePrompt(text || "");
  var out = [];
  for (var i = 0; i < tokens.length; i += 1) {
    var t = tokens[i];
    if (!t || out.indexOf(t) >= 0) continue;
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

function describeKeepParts(lockedParts) {
  var kept = [];
  if (lockedParts.upper) kept.push("上联");
  if (lockedParts.lower) kept.push("下联");
  if (lockedParts.horizontal) kept.push("横批");
  if (!kept.length) return "本次未锁定保留项，三部分均重新生成。";
  return "本次保留了" + kept.join("、") + "，其余部分按当前语义重新协同。";
}

function describeStyleStrategy(styleTag, stylePrompt) {
  if (styleTag === "funny") {
    return "风格定位为搞笑，优先使用轻松、反差、带梗的表达。";
  }
  if (styleTag === "trendy") {
    return "风格定位为新潮，优先使用节奏感更强、语气更亮的表达。";
  }
  if (stylePrompt) {
    return "风格定位为传统，保持祝颂语气与年节仪式感。";
  }
  return "按默认传统风格处理，强调稳重、吉庆与对仗感。";
}

function describeLexicalChoice(styleTag, generated) {
  var upperCore = generated && generated.upper ? generated.upper.slice(0, 2) : "";
  var lowerCore = generated && generated.lower ? generated.lower.slice(0, 2) : "";
  var horizontalCore = generated && generated.horizontal ? generated.horizontal.slice(0, 4) : "";
  var coreText = (upperCore || lowerCore || horizontalCore)
    ? ("关键词落在“" + [upperCore, lowerCore, horizontalCore].filter(Boolean).join(" / ") + "”一带，")
    : "";

  if (styleTag === "funny") {
    return coreText + "通过“喜、笑、梗、开”等高情绪词提高趣味度，同时保留春节祝福语义。";
  }
  if (styleTag === "trendy") {
    return coreText + "通过“潮、燃、赞、闪”等现代语汇增强传播感与轻快节奏。";
  }
  return coreText + "通过“福、瑞、安、和”等传统吉语维持年味与庄重感。";
}

function buildLine(count, seeds, tokens, lexicon, salt) {
  var pool = seeds.concat(tokensToChars(tokens), lexicon);
  var out = [];

  for (var i = 0; i < count; i += 1) {
    var idx = Math.abs(hashCode(pool.join("") + i + salt)) % pool.length;
    out.push(pool[idx]);
  }

  return out.join("");
}

function tokenizePrompt(prompt) {
  return prompt
    .replace(/[\s,.，。！？!?:：；;]/g, "")
    .split("")
    .filter(Boolean)
    .slice(0, 12);
}

function tokensToChars(tokens) {
  return tokens.length ? tokens : ["春", "节", "好", "运", "来"];
}

function hashCode(str) {
  var hash = 0;
  for (var i = 0; i < str.length; i += 1) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

function normalizeLine(text) {
  return String(text || "")
    .replace(/\s+/g, "")
    .replace(/[，。！？,.!?:：；"'`-]/g, "")
    .trim();
}

function normalizeHorizontal(text) {
  var normalized = normalizeLine(text);
  if (!normalized) return "";
  var chars = [...normalized];
  if (chars.length < HORIZONTAL_WORD_COUNT) return "";
  return chars.slice(0, HORIZONTAL_WORD_COUNT).join("");
}

function countChars(text) {
  return [...String(text || "")].length;
}

function renderCoupletResult() {
  if (state.isGenerating) {
    return '<p class="notice">AI 正在生成中，请稍候...</p>' +
      '<div class="reason-box"><strong>AI 生成说明：</strong>正在根据你的内容词、风格词和字数要求组织用词。</div>';
  }

  if (!state.couplet) {
    return '<p class="notice">生成结果会展示在这里（上联 / 下联 / 横批），并附上 AI 生成说明。</p>';
  }

  var styleText = (state.couplet.stylePrompt || "").trim() || "未填写（默认传统）";
  var reasonText = state.couplet.reason || "AI 根据你的内容与风格提示词完成了生成。";
  var sourceText = state.couplet.source === "ai" ? "AI" : "本地回退";
  var fallbackNote = state.couplet.source === "local_fallback" && state.couplet.fallbackReason
    ? ('<p class="notice">AI 调用失败，已使用本地生成：' + escapeHtml(state.couplet.fallbackReason) + '</p>')
    : "";

  return '<p><strong>上联：</strong>' + escapeHtml(state.couplet.upper) + '</p>' +
    '<p><strong>下联：</strong>' + escapeHtml(state.couplet.lower) + '</p>' +
    '<p><strong>横批：</strong>' + escapeHtml(state.couplet.horizontal) + '</p>' +
    '<p class="meta">风格词：' + escapeHtml(styleText) + ' | 每联字数：' + state.wordCount + ' | 来源：' + sourceText + '</p>' +
    fallbackNote +
    '<div class="reason-box"><strong>AI 生成说明：</strong>' + escapeHtml(reasonText) + '</div>' +
    '<div class="keep-locks">' +
    '<label><input id="keepUpper" type="checkbox" ' + (state.keepParts.upper ? "checked" : "") + ' /> 保留上联</label>' +
    '<label><input id="keepLower" type="checkbox" ' + (state.keepParts.lower ? "checked" : "") + ' /> 保留下联</label>' +
    '<label><input id="keepHorizontal" type="checkbox" ' + (state.keepParts.horizontal ? "checked" : "") + ' /> 保留横批</label>' +
    '</div>' +
    '<p class="notice">勾选要保留的部分后，点击“重新生成”可只改其余部分。</p>';
}

/* ============================================================
   Canvas - Utility Functions
   ============================================================ */
function drawPhotoCover(ctx, image, x, y, width, height) {
  var imageRatio = image.width / image.height;
  var boxRatio = width / height;
  var sx, sy, sw, sh;

  if (imageRatio > boxRatio) {
    sh = image.height;
    sw = sh * boxRatio;
    sx = (image.width - sw) / 2;
    sy = 0;
  } else {
    sw = image.width;
    sh = sw / boxRatio;
    sx = 0;
    sy = (image.height - sh) / 2;
  }

  ctx.drawImage(image, sx, sy, sw, sh, x, y, width, height);
}

function drawPhotoPlaceholder(ctx, W, H) {
  ctx.fillStyle = "#8f7657";
  ctx.font = "36px serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("未上传照片", W / 2, 570);
}

function drawVerticalText(ctx, text, x, top, step) {
  text.split("").forEach(function (char, index) {
    ctx.fillText(char, x, top + index * step);
  });
}

function ensureFontReady(fontSpec, sampleText) {
  if (!document.fonts) return Promise.resolve();
  var sample = sampleText || "福";
  if (sample.length > 24) sample = sample.slice(0, 24);
  var cacheKey = fontSpec + "|" + sample;
  if (!renderCache.fontReady[cacheKey]) {
    renderCache.fontReady[cacheKey] = document.fonts.load(fontSpec, sample).then(function () {
      return true;
    }).catch(function () {
      return false;
    });
  }
  return renderCache.fontReady[cacheKey];
}

function getPhotoImage() {
  if (!state.photoDataUrl) return null;
  if (renderCache.photoImage && renderCache.photoImageSrc === state.photoDataUrl) {
    return renderCache.photoImage;
  }

  var img = new Image();
  img.decoding = "async";
  renderCache.photoImageLoadPromise = new Promise(function (resolve, reject) {
    img.onload = function () { resolve(img); };
    img.onerror = function () { reject(new Error("photo_load_failed")); };
  });
  img.src = state.photoDataUrl;
  if (img.complete && img.naturalWidth > 0) {
    renderCache.photoImageLoadPromise = Promise.resolve(img);
  }

  renderCache.photoImageSrc = state.photoDataUrl;
  renderCache.photoImage = img;
  return img;
}

function getPhotoImageReady() {
  var img = getPhotoImage();
  if (!img) return Promise.reject(new Error("photo_missing"));
  if (img.complete && img.naturalWidth > 0) return Promise.resolve(img);
  if (renderCache.photoImageLoadPromise) return renderCache.photoImageLoadPromise;
  return Promise.reject(new Error("photo_load_failed"));
}

function updatePreviewPhotoSlot() {
  var slot = document.getElementById("photoSlot");
  if (!slot) return;

  slot.innerHTML = "";
  if (state.photoDataUrl) {
    var img = document.createElement("img");
    img.id = "photoPreview";
    img.alt = "photo";
    img.src = state.photoDataUrl;
    slot.appendChild(img);
    return;
  }

  var placeholder = document.createElement("div");
  placeholder.className = "photo-placeholder";
  placeholder.textContent = "点击下方上传照片";
  slot.appendChild(placeholder);
}

function scheduleRenderPolaroid() {
  if (renderFrameId) return;
  renderFrameId = window.requestAnimationFrame(function () {
    renderFrameId = 0;
    renderPolaroid();
  });
}

function downloadCanvas(canvas) {
  var filename = "spring-couplet-" + Date.now() + ".png";

  try {
    if (canvas.toBlob) {
      canvas.toBlob(function (blob) {
        if (!blob) {
          fallbackDownloadFromDataUrl(canvas, filename);
          return;
        }
        triggerDownload(blob, filename);
      }, "image/png");
      return;
    }
    fallbackDownloadFromDataUrl(canvas, filename);
  } catch (error) {
    notifyExportError(error);
  }
}

function triggerDownload(blob, filename) {
  var url = URL.createObjectURL(blob);
  var link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 500);
}

function fallbackDownloadFromDataUrl(canvas, filename) {
  try {
    var link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch (error) {
    notifyExportError(error);
  }
}

function notifyExportError(error) {
  console.error("export_failed", error);
  alert("导出失败：请使用 http://localhost 打开页面，且确保装饰图片为同源资源。");
}

function roundRect(ctx, x, y, width, height, radius, fill, stroke) {
  var r = typeof radius === "number"
    ? { tl: radius, tr: radius, br: radius, bl: radius }
    : radius;

  ctx.beginPath();
  ctx.moveTo(x + r.tl, y);
  ctx.lineTo(x + width - r.tr, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r.tr);
  ctx.lineTo(x + width, y + height - r.br);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r.br, y + height);
  ctx.lineTo(x + r.bl, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r.bl);
  ctx.lineTo(x, y + r.tl);
  ctx.quadraticCurveTo(x, y, x + r.tl, y);
  ctx.closePath();

  if (fill) ctx.fill();
  if (stroke) ctx.stroke();
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}



