"use strict";

const root = document.documentElement;
const editor = document.querySelector("#editor");
const documentName = document.querySelector("#document-name");
const fileInput = document.querySelector("#file-input");
const dropOverlay = document.querySelector("#drop-overlay");
const preview = document.querySelector("#rendered");
const emptyPreview = document.querySelector("#empty-preview");
const previewScroll = document.querySelector(".preview-scroll");
const lineNumbers = document.querySelector("#line-numbers");
const lineNumberText = document.querySelector("#line-number-text");
const currentLineNumber = document.querySelector("#current-line-number");
const mobileLineNumber = document.querySelector("#mobile-line-number");
const saveStatus = document.querySelector("#save-status");
const documentCount = document.querySelector("#document-count");
const notice = document.querySelector("#notice");
const viewButtons = [...document.querySelectorAll(".view-mode button")];
const formatBar = document.querySelector(".format-bar");
const clearButton = document.querySelector("#clear-editor");
const undoExampleButton = document.querySelector("#undo-example");
const followButton = document.querySelector("#follow-caret");
const previewPane = document.querySelector("#preview-pane");
const themePicker = document.querySelector("#preview-theme");
const themeSummary = themePicker.querySelector("summary");
const themeLabel = document.querySelector("#selected-theme");
const themeOptions = [...themePicker.querySelectorAll(".theme-option")];
const mobile = matchMedia("(max-width: 760px)");
const draftKey = "moye-markdown-draft-v1";
const themeKey = "moye-preview-theme";
const markdownExtension = /\.(?:md|markdown|mdown|mkd)$/i;
const purifier = window.DOMPurify?.isSupported ? window.DOMPurify : null;
const markdown = typeof window.markdownit === "function"
  ? window.markdownit({ html: Boolean(purifier), linkify: true })
  : null;
const previewHtmlOptions = {
  ALLOWED_TAGS: [
    "a", "b", "blockquote", "br", "caption", "code", "dd", "del", "details", "div", "dl", "dt",
    "em", "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "input",
    "ins", "kbd", "li", "mark", "ol", "p", "pre", "s", "samp", "small", "span", "strong", "sub",
    "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul"
  ],
  ALLOWED_ATTR: [
    "align", "alt", "aria-label", "checked", "class", "colspan", "data-source-lines",
    "disabled", "height", "href", "open", "rowspan", "src", "start", "title", "type", "width"
  ],
  ALLOW_ARIA_ATTR: false,
  ALLOW_DATA_ATTR: false,
  RETURN_DOM_FRAGMENT: true
};

let saveTimer = 0;
let noticeTimer = 0;
let renderFrame = 0;
let renderPending = false;
let sourceBlocks = [];
let activeBlock = null;
let highlightTimer = 0;
let caretTracked = false;
let lastCaretPosition = -1;
let replacedDocument = null;
let previousLineCount = 0;
let revision = 0;
let importRequest = 0;
let dragDepth = 0;
let diagramFrame = null;
let diagramTimer = 0;
const diagramCache = new Map();

if (markdown) {
  markdown.core.ruler.after("inline", "task_lists", (state) => {
    const tokens = state.tokens;
    for (let index = 2; index < tokens.length; index += 1) {
      const inline = tokens[index];
      if (inline.type !== "inline" || tokens[index - 1].type !== "paragraph_open"
          || tokens[index - 2].type !== "list_item_open") continue;

      const first = inline.children[0];
      const marker = /^\[([ xX])\]([ \t]+|$)/.exec(inline.content);
      if (!marker || first?.type !== "text" || !first.content.startsWith(marker[0])) continue;

      tokens[index - 2].attrJoin("class", "task-item");
      first.content = first.content.slice(marker[0].length);
      const checkbox = new state.Token("html_inline", "", 0);
      const checked = marker[1].toLowerCase() === "x";
      checkbox.content = checked
        ? '<input type="checkbox" aria-label="已完成" checked disabled>'
        : '<input type="checkbox" aria-label="未完成" disabled>';
      inline.children.unshift(checkbox);
    }
  });

  markdown.renderer.rules.table_open = (tokens, index, options, env, renderer) =>
    '<div class="table-scroll">' + renderer.renderToken(tokens, index, options);
  markdown.renderer.rules.table_close = () => '</table></div>\n';
  markdown.renderer.rules.html_block = (tokens, index) => {
    const { content, map } = tokens[index];
    return content.replace(/^(\s*<[a-z][a-z\d-]*)(?=[\s/>])/i, (_, tag) =>
      tag + ' data-source-lines="' + map.join(":") + '"');
  };
}

function renderPreview(tokens, env) {
  const html = markdown.renderer.render(tokens, markdown.options, env);
  if (!purifier) {
    preview.innerHTML = html;
    return;
  }

  const fragment = purifier.sanitize(html, previewHtmlOptions);
  for (const element of fragment.querySelectorAll("[class]")) {
    const classes = [...element.classList].filter((name) =>
      name === "task-item" || name === "table-scroll" || /^language-[\w+-]+$/.test(name));
    if (classes.length) element.className = classes.join(" ");
    else element.removeAttribute("class");
  }
  for (const input of fragment.querySelectorAll("input")) {
    if (input.type === "checkbox") input.disabled = true;
    else input.remove();
  }
  for (const table of fragment.querySelectorAll("table")) {
    if (table.parentElement?.classList.contains("table-scroll")) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "table-scroll";
    table.replaceWith(wrapper);
    wrapper.append(table);
  }
  preview.replaceChildren(fragment);
}

function sourceRange(element) {
  const value = element.dataset.sourceLines;
  if (!/^\d+:\d+$/.test(value)) return null;
  const [start, end] = value.split(":").map(Number);
  return start < end && end <= previousLineCount ? { start, end } : null;
}

function diagramRenderer() {
  if (diagramFrame) return diagramFrame;

  const frame = document.createElement("iframe");
  frame.className = "diagram-renderer";
  frame.title = "Mermaid 渲染";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("sandbox", "allow-scripts");
  diagramFrame = new Promise((resolve) => {
    frame.addEventListener("load", () => resolve(frame.contentWindow), { once: true });
  });
  frame.src = "./mermaid-preview.html";
  document.body.append(frame);
  return diagramFrame;
}

function requestDiagram(source, dark) {
  const key = JSON.stringify([dark, source]);
  if (diagramCache.has(key)) return diagramCache.get(key);

  const render = new Promise((resolve) => {
    const channel = new MessageChannel();
    let expired = false;
    const finish = (result) => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(result);
    };
    const timeout = setTimeout(() => {
      expired = true;
      if (diagramCache.get(key) === render) diagramCache.delete(key);
      finish({ error: "Mermaid 加载超时，请检查部署文件或重新尝试。" });
    }, 20000);
    channel.port1.onmessage = ({ data }) => finish(data);
    diagramRenderer().then((target) => {
      if (!expired) {
        target.postMessage({ type: "render-mermaid", source, dark }, "*", [channel.port2]);
      }
    });
  });
  if (diagramCache.size >= 32) diagramCache.delete(diagramCache.keys().next().value);
  diagramCache.set(key, render);
  return render;
}

function copyWithSelection(text) {
  const field = document.createElement("textarea");
  field.className = "clipboard-field";
  field.value = text;
  field.readOnly = true;
  const focused = document.activeElement;
  document.body.append(field);
  try {
    field.select();
    return document.execCommand?.("copy") === true;
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
}

function copyButton(text) {
  const button = document.createElement("button");
  button.className = "copy-code";
  button.type = "button";
  button.textContent = "复制";
  button.setAttribute("aria-label", "复制代码块");
  let resetTimer;
  button.addEventListener("click", async (event) => {
    event.stopPropagation();
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      // 部署在 HTTP 时也尝试通过选区复制。
    }
    if (!copied) {
      try {
        copied = copyWithSelection(text);
      } catch {
        copied = false;
      }
    }
    if (!copied) {
      showNotice("复制失败，请检查浏览器的剪贴板权限。");
      return;
    }

    clearTimeout(resetTimer);
    button.textContent = "✓";
    button.setAttribute("aria-label", "已复制代码");
    button.classList.add("is-copied");
    resetTimer = setTimeout(() => {
      button.textContent = "复制";
      button.setAttribute("aria-label", "复制代码块");
      button.classList.remove("is-copied");
    }, 3000);
  });
  return button;
}

function addCodeCopyButtons() {
  for (const pre of preview.querySelectorAll("pre")) {
    const block = document.createElement("div");
    block.className = "code-preview";
    const copy = copyButton((pre.querySelector("code") || pre).textContent);
    pre.replaceWith(block);
    block.append(pre, copy);
  }
}

function renderFencedPreviews(tokens) {
  const languages = new Map();
  for (const token of tokens) {
    if (token.type !== "fence") continue;
    const language = token.info.trim().split(/\s+/)[0].toLowerCase();
    if (language === "html-preview" || language === "mermaid") {
      languages.set(token.map.join(":"), { language, content: token.content });
    }
  }

  const dark = previewPane.dataset.theme === "github-dark";
  const diagrams = [];
  for (const code of preview.querySelectorAll("pre > code[data-source-lines]")) {
    const fence = languages.get(code.dataset.sourceLines);
    if (!fence) continue;

    const block = document.createElement("div");
    block.className = "fence-preview";
    block.dataset.sourceLines = code.dataset.sourceLines;
    const sourceLink = document.createElement("button");
    sourceLink.className = "fence-source";
    sourceLink.type = "button";
    sourceLink.textContent = fence.language === "mermaid" ? "Mermaid · 定位源码" : "HTML · 定位源码";
    block.append(sourceLink, copyButton(fence.content));
    code.parentElement.replaceWith(block);

    if (fence.language === "mermaid") {
      const status = document.createElement("p");
      status.className = "diagram-status";
      status.textContent = "正在渲染图表…";
      block.append(status);
      diagrams.push({ source: fence.content, status });
    } else {
      const frame = document.createElement("iframe");
      frame.title = "HTML 预览";
      frame.className = "html-preview";
      frame.setAttribute("sandbox", "");
      frame.srcdoc = [
        '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">',
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';',
        ' img-src data: https: http:; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">',
        '<style>html { color-scheme: ' + (dark ? "dark" : "light") + '; }',
        ' body { margin: 16px; font: 15px/1.6 system-ui, sans-serif; } img { max-width: 100%; }</style>',
        fence.content
      ].join("");
      block.append(frame);
    }
  }

  clearTimeout(diagramTimer);
  if (!diagrams.length) return;
  diagramTimer = setTimeout(() => {
    for (const { source, status } of diagrams) {
      requestDiagram(source, dark).then(({ svg, error }) => {
        if (!status.isConnected) return;
        if (!svg) {
          status.textContent = error || "无法渲染图表。";
          return;
        }

        const image = document.createElement("img");
        image.className = "mermaid-diagram";
        image.alt = "Mermaid 图表";
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        status.replaceWith(image);
      });
    }
  }, 160);
}

function renderDocument() {
  const source = editor.value;
  const count = source.split("\n").length;
  documentCount.textContent = count.toLocaleString("zh-CN") + " 行 · "
    + [...source].length.toLocaleString("zh-CN") + " 字符";

  if (count !== previousLineCount) {
    lineNumberText.textContent = Array.from({ length: count }, (_, index) => index + 1).join("\n");
    previousLineCount = count;
  }
  syncGutter();

  if (!markdown) {
    emptyPreview.textContent = "Markdown 渲染组件加载失败，请检查页面文件后刷新。";
    return;
  }

  const hasContent = source.trim().length > 0;
  preview.hidden = !hasContent;
  emptyPreview.hidden = hasContent;
  const env = {};
  const tokens = hasContent ? markdown.parse(source, env) : [];
  for (const token of tokens) {
    if (token.map && token.tag && !token.hidden) {
      token.attrSet("data-source-lines", token.map.join(":"));
    }
    if (token.tag === "td" || token.tag === "th") {
      const align = /^text-align:(left|center|right)$/.exec(token.attrGet("style"));
      if (align) token.attrSet("align", align[1]);
    }
  }
  clearPreviewHighlight();
  renderPreview(tokens, env);
  renderFencedPreviews(tokens);
  addCodeCopyButtons();
  sourceBlocks = [];
  for (const node of preview.querySelectorAll("[data-source-lines]")) {
    const range = sourceRange(node);
    if (range) sourceBlocks.push({ ...range, element: node.closest(".code-preview") || node });
  }

  for (const link of preview.querySelectorAll("a[href]")) {
    if (link.getAttribute("href").startsWith("#")) continue;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  for (const image of preview.querySelectorAll("img")) {
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
  }
}

function syncGutter() {
  lineNumbers.style.transform = "translateY(" + -editor.scrollTop + "px)";
}

function clearPreviewHighlight() {
  clearTimeout(highlightTimer);
  activeBlock?.classList.remove("preview-current");
  activeBlock = null;
}

function caretPosition() {
  return editor.selectionDirection === "backward" ? editor.selectionStart : editor.selectionEnd;
}

function updateCaretLine() {
  const line = editor.value.slice(0, caretPosition()).split("\n").length - 1;
  const number = String(line + 1);
  if (currentLineNumber.textContent !== number) {
    currentLineNumber.textContent = number;
    currentLineNumber.style.setProperty("--caret-line", line);
    mobileLineNumber.textContent = "第 " + number + " 行";
  }
  return line;
}

function locateCaret(line) {
  if (!caretTracked || !previewScroll.clientHeight) return;
  caretTracked = false;
  if (followButton.getAttribute("aria-pressed") !== "true" || !sourceBlocks.length) return;

  let containing;
  let preceding;
  for (const block of sourceBlocks) {
    if (block.start > line) continue;
    if (line < block.end) {
      if (!containing || block.end - block.start <= containing.end - containing.start) containing = block;
    } else if (!preceding || block.end >= preceding.end) {
      preceding = block;
    }
  }
  const block = containing || preceding || sourceBlocks[0];
  const target = block.element;
  for (let details = target.parentElement?.closest("details"); details;
    details = details.parentElement?.closest("details")) details.open = true;
  if (activeBlock !== target) {
    activeBlock?.classList.remove("preview-current");
    target.classList.add("preview-current");
    activeBlock = target;
  }
  clearTimeout(highlightTimer);
  highlightTimer = setTimeout(clearPreviewHighlight, 3000);

  const viewport = previewScroll.getBoundingClientRect();
  const bounds = target.getBoundingClientRect();
  if (bounds.height >= previewScroll.clientHeight - 24) {
    const row = Math.max(0, Math.min(line - block.start, block.end - block.start - 1));
    const positionInBlock = row / Math.max(1, block.end - block.start - 1);
    const point = bounds.top + positionInBlock * Math.max(0, bounds.height - 24);
    if (point < viewport.top || point >= viewport.bottom - 24) {
      previewScroll.scrollTop += point - viewport.top - 16;
    }
  } else if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
    previewScroll.scrollTop += bounds.top - viewport.top - 16;
  }
}

function schedulePreview(render = false) {
  renderPending ||= render;
  if (renderFrame) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    if (renderPending) {
      renderPending = false;
      renderDocument();
    }
    locateCaret(updateCaretLine());
  });
}

function trackCaret() {
  if (document.activeElement !== editor || lastCaretPosition === caretPosition()) return;
  lastCaretPosition = caretPosition();
  caretTracked = true;
  schedulePreview();
}

function sourceLineTop(line, offset) {
  const style = getComputedStyle(editor);
  if (style.whiteSpace === "pre") return line * parseFloat(style.lineHeight) + parseFloat(style.paddingTop);

  // 复用编辑器的字体、内边距和断行样式，计算自动换行后的实际位置。
  const measure = document.createElement("div");
  measure.className = "editor-measure";
  measure.style.width = editor.clientWidth + "px";
  for (const property of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "padding",
    "letterSpacing", "whiteSpace", "overflowWrap", "wordBreak", "tabSize"]) {
    measure.style[property] = style[property];
  }
  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  measure.textContent = editor.value.slice(0, offset);
  measure.append(marker);
  editor.parentElement.append(measure);
  const top = marker.getBoundingClientRect().top - measure.getBoundingClientRect().top;
  measure.remove();
  return top;
}

preview.addEventListener("click", (event) => {
  if (renderPending || event.target.closest("a[href], input, summary") || window.getSelection()?.isCollapsed === false) return;
  const bounds = event.target.closest("[data-source-lines]");
  const range = bounds && sourceRange(bounds);
  if (!range) return;
  const line = range.start;
  let offset = 0;
  for (let index = 0; index < line; index += 1) offset = editor.value.indexOf("\n", offset) + 1;

  if (mobile.matches || root.dataset.view === "preview") {
    root.dataset.view = "split";
    root.dataset.mobilePane = "edit";
    updateViewButtons();
  }
  if (!mobile.matches) editor.focus({ preventScroll: true });
  editor.setSelectionRange(offset, offset);
  lastCaretPosition = offset;
  caretTracked = false;
  clearPreviewHighlight();
  editor.scrollLeft = 0;
  editor.scrollTop = Math.max(0, sourceLineTop(line, offset) - editor.clientHeight / 3);
  syncGutter();
  schedulePreview();
});

function applyPreviewTheme(option) {
  const theme = option.dataset.theme;
  const changesDarkMode = (previewPane.dataset.theme === "github-dark") !== (theme === "github-dark");
  previewPane.dataset.theme = theme;
  themeLabel.textContent = option.textContent;
  themeSummary.setAttribute("aria-label", "预览主题，当前为" + option.textContent);
  for (const item of themeOptions) item.setAttribute("aria-pressed", String(item === option));
  if (changesDarkMode && preview.querySelector(".fence-preview")) schedulePreview(true);
}

function restorePreviewTheme() {
  const palette = themeSummary.querySelector(".theme-palette");
  for (const option of themeOptions) {
    option.prepend(palette.cloneNode(true));
  }
  let theme;
  try {
    theme = localStorage.getItem(themeKey);
  } catch {
    // 浏览器禁用本地存储时使用默认主题。
  }
  applyPreviewTheme(themeOptions.find((option) => option.dataset.theme === theme) || themeOptions[0]);
}

themePicker.addEventListener("click", (event) => {
  const option = event.target.closest(".theme-option");
  if (!option) return;
  applyPreviewTheme(option);
  themePicker.open = false;
  themeSummary.focus();
  try {
    localStorage.setItem(themeKey, option.dataset.theme);
  } catch {
    // 当前页面仍可切换主题。
  }
});

themePicker.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !themePicker.open) return;
  event.preventDefault();
  themePicker.open = false;
  themeSummary.focus();
});
document.addEventListener("click", (event) => {
  if (themePicker.open && !themePicker.contains(event.target)) themePicker.open = false;
});

function showNotice(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  noticeTimer = setTimeout(() => { notice.textContent = ""; }, 4200);
}

function saveDraft() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    localStorage.setItem(draftKey, JSON.stringify({ name: documentName.value, source: editor.value }));
    saveStatus.textContent = "已保存到此浏览器";
  } catch {
    saveStatus.textContent = "草稿保存失败，请下载文档";
  }
}

function markChanged() {
  revision += 1;
  clearTimeout(saveTimer);
  saveStatus.textContent = "正在保存草稿…";
  saveTimer = setTimeout(saveDraft, 300);
}

function restoreDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey));
    if (typeof draft?.source !== "string" || typeof draft?.name !== "string") return;
    editor.value = draft.source;
    documentName.value = draft.name;
    saveStatus.textContent = "已恢复本地草稿";
  } catch {
    // 浏览器禁用存储或草稿不可读时，保留页面内置示例。
  }
}

function updateViewButtons() {
  const view = root.dataset.view;
  const visibleView = mobile.matches && view === "split" ? root.dataset.mobilePane : view;
  for (const button of viewButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.view === visibleView));
  }
}

for (const button of viewButtons) {
  button.addEventListener("click", () => {
    const view = button.dataset.view;
    if (mobile.matches && view !== "split") {
      root.dataset.view = "split";
      root.dataset.mobilePane = view;
    } else {
      root.dataset.view = view;
      if (view !== "split") root.dataset.mobilePane = view;
    }
    updateViewButtons();
    schedulePreview();
  });
}

async function importMarkdown(file) {
  if (!file) return;

  const request = ++importRequest;
  const startingRevision = revision;
  if (!markdownExtension.test(file.name)) {
    showNotice("请选择 .md、.markdown、.mdown 或 .mkd 文件。");
    return;
  }

  let source;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let encoding = "utf-8";
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
    if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
    source = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    if (request === importRequest) showNotice("无法读取文件，请使用 UTF-8 或带 BOM 的 UTF-16 编码。");
    return;
  }

  if (request !== importRequest) return;
  if (startingRevision !== revision) {
    showNotice("文件读取期间文档已修改，请重新导入。");
    return;
  }

  documentName.value = file.name;
  editor.value = source;
  replacedDocument = null;
  caretTracked = false;
  lastCaretPosition = -1;
  updateClearButton();
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  editor.scrollLeft = 0;
  previewScroll.scrollTop = 0;
  if (mobile.matches && root.dataset.view === "split") {
    root.dataset.mobilePane = "preview";
    updateViewButtons();
  }
  markChanged();
  saveDraft();
  schedulePreview(true);
  showNotice("已导入 " + file.name);
}

function downloadMarkdown() {
  const name = documentName.value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim() || "未命名";
  const fileName = markdownExtension.test(name) ? name : name + ".md";
  const file = new Blob([editor.value], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const tick = String.fromCharCode(96);
const inlineFormats = {
  bold: ["**", "**", "加粗文字"],
  italic: ["*", "*", "斜体文字"],
  strike: ["~~", "~~", "删除文字"],
  link: ["[", "](https://example.com)", "链接文字"],
  image: ["![", "](https://example.com/image.png)", "图片说明"],
  code: [tick, tick, "代码"]
};
const linePrefixes = { heading: "## ", list: "- ", task: "- [ ] ", quote: "> " };
const blockTemplates = {
  table: "| 列名一 | 列名二 |\n| --- | --- |\n| 内容一 | 内容二 |",
  rule: "---"
};

function replaceSelection(start, end, text, selectionStart, selectionEnd) {
  editor.focus();
  editor.setSelectionRange(start, end);
  // insertText 可将工具栏编辑纳入浏览器的撤销历史。
  if (!document.execCommand?.(text ? "insertText" : "delete", false, text)) {
    editor.setRangeText(text, start, end);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }
  editor.setSelectionRange(start + selectionStart, start + selectionEnd);
  trackCaret();
}

function insertBlock(start, end, text, selectionStart, selectionEnd) {
  const before = editor.value.slice(0, start);
  const after = editor.value.slice(end);
  const prefix = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const suffix = !after || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  replaceSelection(start, end, prefix + text + suffix, prefix.length + selectionStart, prefix.length + selectionEnd);
}

function applyFormat(format) {
  const { value, selectionStart: start, selectionEnd: end } = editor;
  const selected = value.slice(start, end);
  if (format in blockTemplates) {
    const block = blockTemplates[format];
    if (format === "rule") {
      insertBlock(end, end, block + "\n", block.length + 1, block.length + 1);
    } else {
      insertBlock(end, end, block, 2, 6);
    }
    return;
  }
  if (format in linePrefixes || format === "ordered") {
    const lineStart = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
    const endOfSelection = selected.endsWith("\n") ? end - 1 : end;
    const nextBreak = value.indexOf("\n", endOfSelection);
    const lineEnd = nextBreak === -1 ? value.length : nextBreak;
    const prefix = format === "ordered" ? "1. " : linePrefixes[format];
    const text = value.slice(lineStart, lineEnd).split("\n")
      .map((line, index) => (format === "ordered" ? (index + 1) + ". " : prefix) + line)
      .join("\n");
    const caret = start === end ? start - lineStart + prefix.length : text.length;
    replaceSelection(lineStart, lineEnd, text, start === end ? caret : prefix.length, caret);
    return;
  }

  if (format === "codeBlock" || (format === "code" && selected)) {
    let longestRun = 0;
    for (const run of selected.matchAll(/\x60+/g)) longestRun = Math.max(longestRun, run[0].length);
    if (format === "codeBlock" || selected.includes("\n")) {
      const fence = tick.repeat(Math.max(3, longestRun + 1));
      const text = selected || "在这里输入代码";
      const block = fence + "\n" + text + (text.endsWith("\n") ? "" : "\n") + fence;
      insertBlock(start, end, block, fence.length + 1, fence.length + 1 + text.length);
      return;
    }
    const delimiter = tick.repeat(longestRun + 1);
    const padding = selected.trim() && /^[\x60 ]|[\x60 ]$/.test(selected) ? " " : "";
    const before = delimiter + padding;
    replaceSelection(start, end, before + selected + padding + delimiter, before.length, before.length + selected.length);
    return;
  }

  const [before, after, placeholder] = inlineFormats[format];
  const text = selected || placeholder;
  replaceSelection(start, end, before + text + after, before.length, before.length + text.length);
}

function updateClearButton() {
  const canUndoClear = replacedDocument?.action === "clear";
  clearButton.textContent = canUndoClear ? "撤销清空" : "清空";
  clearButton.toggleAttribute("data-can-undo", canUndoClear);
  clearButton.disabled = !editor.value && !canUndoClear;
  undoExampleButton.hidden = replacedDocument?.action !== "example";
}

function replaceDocumentText(source, action) {
  const previous = { source: editor.value, start: editor.selectionStart, end: editor.selectionEnd, action };
  replaceSelection(0, editor.value.length, source, 0, 0);
  replacedDocument = previous;
  editor.scrollTop = 0;
  editor.scrollLeft = 0;
  previewScroll.scrollTop = 0;
  updateClearButton();
  saveDraft();
}

function undoDocumentReplacement() {
  const { source, start, end } = replacedDocument;
  replaceSelection(0, editor.value.length, source, start, end);
  replacedDocument = null;
  updateClearButton();
  saveDraft();
}

clearButton.addEventListener("click", () => {
  if (replacedDocument?.action === "clear") undoDocumentReplacement();
  else if (editor.value) replaceDocumentText("", "clear");
});
undoExampleButton.addEventListener("click", undoDocumentReplacement);

followButton.addEventListener("click", () => {
  const enabled = followButton.getAttribute("aria-pressed") !== "true";
  followButton.setAttribute("aria-pressed", String(enabled));
  if (enabled) {
    caretTracked = true;
    schedulePreview();
  } else {
    caretTracked = false;
    clearPreviewHighlight();
  }
});

const syntaxGuide = document.querySelector("#syntax-guide");
document.querySelector("#open-guide").addEventListener("click", () => syntaxGuide.showModal());
document.querySelector("#load-example").addEventListener("click", () => {
  syntaxGuide.close();
  if (editor.value !== editor.defaultValue) replaceDocumentText(editor.defaultValue, "example");
  showNotice("已加载 Markdown 语法示例");
});

editor.addEventListener("input", () => {
  replacedDocument = null;
  updateClearButton();
  lastCaretPosition = caretPosition();
  caretTracked = true;
  markChanged();
  schedulePreview(true);
});
editor.addEventListener("scroll", syncGutter);
for (const event of ["selectionchange", "click", "keyup", "select", "focus"]) {
  editor.addEventListener(event, trackCaret);
}
documentName.addEventListener("input", markChanged);
mobile.addEventListener("change", () => {
  updateViewButtons();
  schedulePreview();
});
window.addEventListener("pagehide", saveDraft);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveDraft();
});

document.querySelector("#open-file").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  importMarkdown(fileInput.files[0]);
  fileInput.value = "";
});
document.querySelector("#download-file").addEventListener("click", downloadMarkdown);

formatBar.addEventListener("mousedown", (event) => {
  if (event.target.closest("button")) event.preventDefault();
});
formatBar.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-format]");
  if (button) applyFormat(button.dataset.format);
});

window.addEventListener("dragenter", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  dragDepth += 1;
  dropOverlay.hidden = false;
});
window.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
window.addEventListener("drop", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  const { files } = event.dataTransfer;
  if (files.length > 1) {
    showNotice("请一次导入一份 Markdown 文件。");
    return;
  }
  importMarkdown(files[0]);
});

restoreDraft();
restorePreviewTheme();
updateClearButton();
updateViewButtons();
renderDocument();
updateCaretLine();
