(() => {
  "use strict";

  const PLUGIN_UUID = "com.sdcwplugs.cwgrid";
  const DEFAULT_CELL_COLOR = [98, 108, 122];
  const MISSING_COLOR = [229, 72, 77];
  const REQUEST_TIMEOUT_MS = 15_000;
  const CATALOG_TIMEOUT_MS = 20_000;
  const LABEL_SAVE_DELAY_MS = 350;
  const MAX_SEARCH_RESULTS = 400;

  const el = {};
  const state = {
    ws: null,
    piUuid: null,
    actionUuid: "com.sdcwplugs.cwgrid.trigger",
    actionContext: null,
    pluginUuid: PLUGIN_UUID,
    pluginVersion: "",
    connected: false,
    ready: false,
    host: "",
    hostname: "",
    port: 5201,
    hostDirty: false,
    portDirty: false,
    hostSaving: false,
    hostError: "",
    needsHost: false,
    settings: {},
    catalog: null,
    catalogError: "",
    catalogSeq: 0,
    loading: false,
    hasLoadedOnce: false,
    overlayOpen: false,
    activeGrid: null,
    query: "",
    viewMode: "list",
    pending: new Map(),
    requestSeq: 0,
    labelTimer: null,
    labelFocused: false,
    labelComposing: false,
    labelSavePending: false,
    fontSizeTimer: null,
    fontSizePending: false,
    updateBusy: false,
    updateReady: false,
    updateLatest: "",
    updateNotes: "",
    updateError: "",
    updateChecked: false,
    updateDownloadedPath: "",
    insecureUpdate: false,
    toastTimer: null,
    lastFocus: null,
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function cacheElements() {
    for (const id of [
      "app",
      "statusPill",
      "statusText",
      "hostForm",
      "hostInput",
      "portInput",
      "hostSaveBtn",
      "hostError",
      "catalogMeta",
      "refreshBtn",
      "catalogError",
      "catalogErrorText",
      "bindingBadge",
      "bindingEmpty",
      "binding",
      "keyPreview",
      "keyPreviewStrip",
      "keyPreviewText",
      "keyPreviewBadge",
      "bindingLocation",
      "bindingActions",
      "missingWarning",
      "chooseBtn",
      "clearBtn",
      "labelInput",
      "fontSizeAuto",
      "fontSizeRange",
      "fontSizeValue",
      "pluginVersion",
      "updateStatus",
      "checkUpdateBtn",
      "openUpdateBtn",
      "insecureUpdateToggle",
      "overlay",
      "overlayClose",
      "gridTabs",
      "viewListBtn",
      "viewGridBtn",
      "searchInput",
      "searchClear",
      "overlayNotice",
      "gridView",
      "gridScroll",
      "gridStage",
      "searchView",
      "searchMeta",
      "searchResults",
      "overlayEmpty",
      "overlayLoading",
      "toast",
      "toastText",
    ]) {
      el[id] = byId(id);
    }
    el.refreshIcon = el.refreshBtn.querySelector(".refresh-icon");
  }

  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  function isNonNegativeInteger(value) {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeColor(color) {
    if (!Array.isArray(color) || color.length < 3) {
      return [...DEFAULT_CELL_COLOR];
    }
    const channels = color.slice(0, 3);
    if (!channels.every((channel) => typeof channel === "number" && Number.isFinite(channel))) {
      return [...DEFAULT_CELL_COLOR];
    }
    return channels.map((channel) => clamp(Math.round(channel), 0, 255));
  }

  function colorToCss(color, alpha) {
    const [red, green, blue] = normalizeColor(color);
    return alpha === undefined ? `rgb(${red}, ${green}, ${blue})` : `rgba(${red}, ${green}, ${blue}, ${alpha})`;
  }

  function sanitizeSettings(raw) {
    if (!isRecord(raw)) {
      return {};
    }
    const settings = {};
    if (typeof raw.gridName === "string" && raw.gridName.length > 0) {
      settings.gridName = raw.gridName;
    }
    if (isNonNegativeInteger(raw.column)) {
      settings.column = raw.column;
    }
    if (isNonNegativeInteger(raw.row)) {
      settings.row = raw.row;
    }
    if (typeof raw.cellText === "string") {
      settings.cellText = raw.cellText;
    }
    if (typeof raw.cellKey === "string") {
      settings.cellKey = raw.cellKey;
    }
    if (Array.isArray(raw.cellColor) && raw.cellColor.length >= 3) {
      const channels = raw.cellColor.slice(0, 3);
      if (channels.every((channel) => typeof channel === "number" && Number.isFinite(channel))) {
        settings.cellColor = normalizeColor(raw.cellColor);
      }
    }
    if (typeof raw.label === "string") {
      settings.label = raw.label;
    }
    if (typeof raw.fontSize === "number" && Number.isFinite(raw.fontSize)) {
      settings.fontSize = Math.round(raw.fontSize);
    }
    if (raw.missing === true) {
      settings.missing = true;
    }
    return settings;
  }

  function hasBinding(settings) {
    return (
      typeof settings.gridName === "string" &&
      settings.gridName.length > 0 &&
      isNonNegativeInteger(settings.column) &&
      isNonNegativeInteger(settings.row)
    );
  }

  function sameBinding(left, right) {
    return (
      hasBinding(left) &&
      left.gridName === right.gridName &&
      left.column === right.column &&
      left.row === right.row
    );
  }

  function normalizeCell(raw) {
    if (!isRecord(raw) || !Array.isArray(raw.position) || raw.position.length < 2) {
      return null;
    }
    const [column, row] = raw.position;
    if (!isNonNegativeInteger(column) || !isNonNegativeInteger(row)) {
      return null;
    }
    return {
      position: [column, row],
      text: typeof raw.text === "string" ? raw.text : "",
      key: typeof raw.key === "string" ? raw.key : "",
      color: normalizeColor(raw.color),
    };
  }

  function normalizeCatalog(raw, host) {
    if (!isRecord(raw) || !Array.isArray(raw.grids)) {
      throw new Error("插件返回的网格数据格式不正确。");
    }
    const grids = [];
    for (const rawGrid of raw.grids) {
      if (!isRecord(rawGrid) || typeof rawGrid.name !== "string") {
        continue;
      }
      const cells = [];
      if (Array.isArray(rawGrid.cells)) {
        for (const rawCell of rawGrid.cells) {
          const cell = normalizeCell(rawCell);
          if (cell) {
            cells.push(cell);
          }
        }
      }
      const rawSize = Array.isArray(rawGrid.size) ? rawGrid.size : [];
      const columns = isNonNegativeInteger(rawSize[0]) ? rawSize[0] : 0;
      const rows = isNonNegativeInteger(rawSize[1]) ? rawSize[1] : 0;
      grids.push({ name: rawGrid.name, size: [columns, rows], cells });
    }
    return {
      host: typeof raw.host === "string" ? raw.host : host,
      fetchedAt: typeof raw.fetchedAt === "number" ? raw.fetchedAt : Date.now(),
      grids,
    };
  }

  function dedupeLines(text) {
    if (typeof text !== "string") {
      return [];
    }
    const seen = new Set();
    const lines = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.replace(/[ \t\u3000]+/g, " ").trim();
      if (!line || seen.has(line)) {
        continue;
      }
      seen.add(line);
      lines.push(line);
    }
    return lines;
  }

  function chooseActiveGrid() {
    const grids = state.catalog?.grids ?? [];
    if (grids.length === 0) {
      state.activeGrid = null;
      return;
    }
    if (grids.some((grid) => grid.name === state.activeGrid)) {
      return;
    }
    const boundGrid = hasBinding(state.settings)
      ? grids.find((grid) => grid.name === state.settings.gridName)
      : null;
    if (boundGrid && boundGrid.cells.length > 0) {
      state.activeGrid = boundGrid.name;
      return;
    }
    const withCells = grids.find((grid) => grid.cells.length > 0);
    state.activeGrid = (withCells ?? grids[0]).name;
  }

  function totalCells(catalog) {
    return catalog?.grids.reduce((sum, grid) => sum + grid.cells.length, 0) ?? 0;
  }

  function catalogHasCells(catalog) {
    return Boolean(catalog && catalog.grids.some((grid) => grid.cells.length > 0));
  }

  function keyPreviewModel(settings) {
    if (settings.missing) {
      return { lines: ["按钮不存在", "请重新选择"], badge: null, color: MISSING_COLOR };
    }
    const color = normalizeColor(settings.cellColor);
    const customLines = dedupeLines(settings.label);
    if (customLines.length > 0) {
      return { lines: customLines, badge: null, color };
    }
    const actionLines = dedupeLines(settings.cellText);
    if (actionLines.length === 0) {
      return { lines: ["未命名按钮"], badge: null, color };
    }
    if (actionLines.length <= 3) {
      return { lines: actionLines, badge: null, color };
    }
    return {
      lines: actionLines.slice(0, 2),
      badge: `共${actionLines.length}项`,
      color,
    };
  }

  function renderKeyPreview() {
    const model = keyPreviewModel(state.settings);
    el.keyPreview.classList.toggle("has-badge", Boolean(model.badge));
    el.keyPreview.classList.toggle("is-missing", state.settings.missing === true);
    el.keyPreviewStrip.style.setProperty("--preview-color", colorToCss(model.color));
    el.keyPreviewText.replaceChildren();

    for (const line of model.lines) {
      const lineEl = document.createElement("span");
      lineEl.className = "key-preview-line";
      lineEl.textContent = line;
      el.keyPreviewText.append(lineEl);
    }

    if (model.badge) {
      el.keyPreviewBadge.hidden = false;
      el.keyPreviewBadge.textContent = model.badge;
    } else {
      el.keyPreviewBadge.hidden = true;
      el.keyPreviewBadge.textContent = "";
    }

    const longestLine = Math.max(1, ...model.lines.map((line) => [...line].length));
    let fontSize;
    if (model.badge) {
      fontSize = 10.5;
    } else if (model.lines.length === 1) {
      fontSize = 12.5;
    } else if (model.lines.length === 2) {
      fontSize = 10.8;
    } else {
      fontSize = 9.4;
    }
    if (longestLine > 8 && model.lines.length <= 2) {
      fontSize = Math.max(8, fontSize - (longestLine - 8) * 0.28);
    }
    if (typeof state.settings.fontSize === "number") {
      fontSize = clamp(Math.round(state.settings.fontSize * 0.52), 8, 16);
    }
    el.keyPreview.style.setProperty("--preview-font", `${fontSize.toFixed(1)}px`);
  }

  function renderBinding() {
    const settings = state.settings;
    const bound = hasBinding(settings);
    const missing = bound && settings.missing === true;

    el.bindingEmpty.hidden = bound;
    el.binding.hidden = !bound;
    el.clearBtn.hidden = !bound;
    el.chooseBtn.textContent = bound ? "更换按钮" : "选择网格按钮";
    el.chooseBtn.disabled = !state.connected || !state.ready || !catalogHasCells(state.catalog);
    el.bindingBadge.hidden = !bound;
    el.bindingBadge.textContent = missing ? "已失效" : "已绑定";
    el.bindingBadge.classList.toggle("is-missing", missing);
    el.labelInput.disabled = !bound || !state.connected;
    if (!state.labelFocused && !state.labelSavePending) {
      el.labelInput.value = settings.label || "";
    }

    if (!bound) {
      return;
    }

    el.bindingLocation.textContent = `${settings.gridName} · 第 ${settings.row + 1} 行 · 第 ${settings.column + 1} 列`;
    el.missingWarning.hidden = !missing;
    el.bindingActions.replaceChildren();
    const lines = dedupeLines(settings.cellText);
    if (lines.length === 0) {
      const empty = document.createElement("span");
      empty.className = "action-empty";
      empty.textContent = "这个按钮没有文字说明";
      el.bindingActions.append(empty);
    } else {
      for (const line of lines) {
        const lineEl = document.createElement("div");
        lineEl.className = "action-line";
        lineEl.textContent = line;
        el.bindingActions.append(lineEl);
      }
    }
    renderKeyPreview();
  }

  function renderFontSizeControls() {
    const bound = hasBinding(state.settings);
    const manual = typeof state.settings.fontSize === "number";
    const enabled = bound && state.connected;
    el.fontSizeAuto.disabled = !enabled;
    el.fontSizeRange.disabled = !enabled || !manual;
    el.fontSizeAuto.checked = !manual;
    if (manual) {
      el.fontSizeRange.value = String(clamp(Math.round(state.settings.fontSize), 10, 30));
      el.fontSizeValue.textContent = `${Math.round(state.settings.fontSize)} px`;
    } else {
      el.fontSizeValue.textContent = "自动";
    }
  }

  function applyFontSizeToSettings() {
    if (el.fontSizeAuto.checked) {
      const next = { ...state.settings };
      delete next.fontSize;
      state.settings = next;
    } else {
      state.settings = { ...state.settings, fontSize: Number(el.fontSizeRange.value) };
    }
  }

  function scheduleFontSizeSave() {
    if (state.fontSizeTimer !== null) {
      clearTimeout(state.fontSizeTimer);
    }
    state.fontSizePending = true;
    state.fontSizeTimer = setTimeout(() => {
      state.fontSizeTimer = null;
      flushFontSizeSave();
    }, 300);
  }

  function flushFontSizeSave() {
    if (state.fontSizeTimer !== null) {
      clearTimeout(state.fontSizeTimer);
      state.fontSizeTimer = null;
    }
    if (!state.fontSizePending) {
      return;
    }
    state.fontSizePending = false;
    if (!state.connected || !hasBinding(state.settings)) {
      return;
    }
    try {
      sendSetSettings(sanitizeSettings(state.settings));
    } catch (error) {
      showToast(`字号保存失败：${errorMessage(error)}`, "error");
    }
  }

  function handleFontSizeAutoChange() {
    applyFontSizeToSettings();
    renderFontSizeControls();
    renderKeyPreview();
    scheduleFontSizeSave();
  }

  function handleFontSizeRangeInput() {
    if (el.fontSizeAuto.checked) {
      return;
    }
    state.settings = { ...state.settings, fontSize: Number(el.fontSizeRange.value) };
    el.fontSizeValue.textContent = `${Number(el.fontSizeRange.value)} px`;
    renderKeyPreview();
    scheduleFontSizeSave();
  }

  function renderUpdate() {
    el.pluginVersion.textContent = state.pluginVersion ? `v${state.pluginVersion}` : "";
    el.checkUpdateBtn.disabled = !state.connected || state.updateBusy;
    el.checkUpdateBtn.textContent = state.updateBusy ? "检查中…" : "检查更新";
    el.openUpdateBtn.hidden = !state.updateReady;
    el.insecureUpdateToggle.checked = state.insecureUpdate === true;
    el.insecureUpdateToggle.disabled = !state.connected;

    el.updateStatus.classList.remove("is-update", "is-error");
    if (state.updateBusy) {
      el.updateStatus.textContent = "正在检查更新…";
    } else if (state.updateReady) {
      el.updateStatus.textContent = state.updateNotes
        ? `发现新版本 v${state.updateLatest}\n\n${state.updateNotes}`
        : `发现新版本 v${state.updateLatest}`;
      el.updateStatus.classList.add("is-update");
    } else if (state.updateError) {
      el.updateStatus.textContent = state.updateError;
      el.updateStatus.classList.add("is-error");
    } else if (state.updateChecked) {
      el.updateStatus.textContent = "当前已是最新版本。";
    } else {
      el.updateStatus.textContent = "尚未检查更新。";
    }
  }

  async function handleCheckUpdate() {
    if (state.updateBusy || !state.connected) {
      return;
    }
    state.updateBusy = true;
    state.updateReady = false;
    state.updateError = "";
    state.updateChecked = false;
    renderUpdate();
    try {
      const response = await request("checkUpdate", {}, 15_000);
      if (response.ok === true) {
        state.updateChecked = true;
        state.updateLatest = response.latestVersion || "";
        state.updateNotes = response.notes || "";
        state.updateReady = response.updateAvailable === true;
        if (state.updateReady) {
          await handleDownloadUpdate();
        }
      } else {
        state.updateError = response.message || "检查更新失败。";
      }
    } catch (error) {
      state.updateError = errorMessage(error);
    } finally {
      state.updateBusy = false;
      renderUpdate();
    }
  }

  async function handleDownloadUpdate() {
    if (!state.connected) {
      return;
    }
    state.updateBusy = true;
    renderUpdate();
    try {
      const response = await request("downloadUpdate", {}, 60_000);
      if (response.ok === true) {
        state.updateReady = true;
        state.updateDownloadedPath = response.path || "";
        state.updateNotes = "已自动下载新版本安装包，点击“打开安装包”即可完成更新。";
      } else {
        state.updateError = response.message || "下载更新失败。";
        state.updateReady = false;
      }
    } catch (error) {
      state.updateError = errorMessage(error);
      state.updateReady = false;
    } finally {
      state.updateBusy = false;
      renderUpdate();
    }
  }

  async function handleOpenUpdate() {
    if (!state.updateReady || !state.connected) {
      return;
    }
    try {
      const response = await request("openUpdate", {}, 15_000);
      if (response.ok === true) {
        showToast(response.message || "已打开安装包。", "success");
      } else {
        showToast(response.message || "打开安装包失败。", "error");
      }
    } catch (error) {
      showToast(errorMessage(error), "error");
    }
  }

  async function handleInsecureUpdateToggle() {
    const requested = el.insecureUpdateToggle.checked;
    try {
      const response = await request("setInsecureUpdate", { insecure: requested }, 10_000);
      if (response.ok === true) {
        state.insecureUpdate = response.insecure === true;
        el.insecureUpdateToggle.checked = state.insecureUpdate;
        showToast(
          state.insecureUpdate ? "已开启跳过证书校验（不安全，请仅临时使用）" : "已恢复证书校验",
          state.insecureUpdate ? "error" : "success",
        );
      } else {
        el.insecureUpdateToggle.checked = state.insecureUpdate;
        showToast(response.message || "设置失败。", "error");
      }
    } catch (error) {
      el.insecureUpdateToggle.checked = state.insecureUpdate;
      showToast(errorMessage(error), "error");
    }
  }

  function renderHost() {
    const disabled = !state.connected || state.hostSaving;
    el.hostInput.disabled = disabled;
    el.portInput.disabled = disabled;
    if (document.activeElement !== el.hostInput && !state.hostDirty) {
      el.hostInput.value = state.hostname;
    }
    if (document.activeElement !== el.portInput && !state.portDirty) {
      el.portInput.value = String(state.port);
    }
    el.hostSaveBtn.disabled = !state.connected || state.hostSaving;
    el.hostSaveBtn.textContent = state.hostSaving ? "保存中…" : "保存";
    el.hostError.hidden = !state.hostError;
    el.hostError.textContent = state.hostError;
  }

  function renderStatus() {
    let kind;
    let text;
    if (!state.connected) {
      kind = "offline";
      text = "未连接";
    } else if (state.hostSaving) {
      kind = "loading";
      text = "保存中";
    } else if (state.loading) {
      kind = "loading";
      text = state.catalog ? "刷新中" : "读取中";
    } else if (state.needsHost) {
      kind = "error";
      text = "未配置地址";
    } else if (state.catalogError && !state.catalog) {
      kind = "error";
      text = "连接失败";
    } else if (state.catalog || state.hasLoadedOnce) {
      kind = "online";
      text = "已连接";
    } else {
      kind = "loading";
      text = "读取中";
    }
    el.statusPill.className = `status-pill is-${kind}`;
    el.statusText.textContent = text;
  }

  function renderCatalogMeta() {
    let text;
    if (!state.connected) {
      text = "等待与 Stream Deck 连接";
    } else if (state.hostSaving) {
      text = "正在保存地址…";
    } else if (state.loading && !state.catalog) {
      text = state.hasLoadedOnce ? "正在重新读取网格…" : "正在读取网格…";
    } else if (state.needsHost) {
      text = "尚未配置控制器地址";
    } else if (state.catalog) {
      text = `${state.catalog.grids.length} 个网格 · ${totalCells(state.catalog)} 个按钮`;
    } else if (state.catalogError) {
      text = "读取失败";
    } else if (state.hasLoadedOnce) {
      text = "0 个网格 · 0 个按钮";
    } else {
      text = "等待读取";
    }
    el.catalogMeta.textContent = text;
    el.refreshBtn.disabled = !state.connected || !state.ready || state.loading || state.hostSaving;
    el.refreshIcon.classList.toggle("is-spinning", state.loading);
  }

  function renderCatalogError() {
    if (!state.catalogError) {
      el.catalogError.hidden = true;
      el.catalogErrorText.textContent = "";
      return;
    }
    el.catalogError.hidden = false;
    el.catalogErrorText.textContent = state.catalog
      ? `刷新失败：${state.catalogError} 当前显示的是上次成功读取的数据。`
      : state.catalogError;
  }

  function render() {
    renderHost();
    renderStatus();
    renderCatalogMeta();
    renderCatalogError();
    renderBinding();
    renderFontSizeControls();
    renderUpdate();
    if (state.overlayOpen) {
      renderOverlay();
    }
  }

  function createEmptyOverlayMessage(title, text) {
    const strong = document.createElement("strong");
    strong.textContent = title;
    const p = document.createElement("p");
    p.textContent = text;
    el.overlayEmpty.replaceChildren(strong, p);
    el.overlayEmpty.hidden = false;
  }

  function renderOverlay() {
    if (!state.overlayOpen) {
      return;
    }
    const catalog = state.catalog;
    const hasCatalog = Boolean(catalog);
    el.overlayLoading.hidden = !(state.loading && !hasCatalog);
    el.overlayNotice.hidden = !(state.catalogError && hasCatalog);
    if (state.catalogError && hasCatalog) {
      el.overlayNotice.textContent = `刷新失败：${state.catalogError} 当前显示的是上次读取的数据。`;
    }

    renderGridTabs();
    renderViewToggle();
    el.overlayEmpty.hidden = true;
    el.searchView.hidden = true;
    el.gridView.hidden = true;

    if (!catalog) {
      if (!state.loading) {
        createEmptyOverlayMessage("还没有读取到网格", "请关闭面板，检查控制器地址与网络后重试。");
      }
      return;
    }

    if (!catalogHasCells(catalog)) {
      createEmptyOverlayMessage("暂无可选按钮", "CharacterWorks 的网格中还没有可用按钮。请先在 CharacterWorks 中配置网格，再点击刷新。");
      return;
    }

    if (state.query.trim().length > 0) {
      el.searchView.hidden = false;
      renderSearchResults();
      return;
    }

    const grid = catalog.grids.find((item) => item.name === state.activeGrid) ?? catalog.grids[0];
    if (!grid) {
      createEmptyOverlayMessage("暂无可选按钮", "CharacterWorks 的网格中还没有可用按钮。");
      return;
    }
    if (grid.cells.length === 0) {
      createEmptyOverlayMessage(`“${grid.name}”中暂无按钮`, "切换到其他网格，或使用上方搜索查找全部网格中的按钮。");
      return;
    }

    if (state.viewMode === "grid") {
      el.gridView.hidden = false;
      renderGridView(grid);
    } else {
      el.searchView.hidden = false;
      renderGridList(grid);
    }
  }

  function renderViewToggle() {
    const isGrid = state.viewMode === "grid";
    el.viewListBtn.classList.toggle("is-active", !isGrid);
    el.viewGridBtn.classList.toggle("is-active", isGrid);
  }

  function handleViewModeChange(mode) {
    if (mode !== "list" && mode !== "grid") {
      return;
    }
    state.viewMode = mode;
    renderOverlay();
  }

  function renderGridTabs() {
    el.gridTabs.replaceChildren();
    const grids = state.catalog?.grids ?? [];
    if (grids.length === 0) {
      return;
    }
    const activeName = state.activeGrid ?? grids[0].name;
    const fragment = document.createDocumentFragment();
    for (const grid of grids) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "grid-tab";
      tab.dataset.gridName = grid.name;
      tab.setAttribute("role", "tab");
      const active = grid.name === activeName;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
      tab.textContent = `${grid.name} · ${grid.cells.length}`;
      fragment.append(tab);
    }
    el.gridTabs.append(fragment);
  }

  function createGridCell(grid, cell) {
    const [column, row] = cell.position;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "grid-cell";
    button.dataset.gridName = grid.name;
    button.dataset.column = String(column);
    button.dataset.row = String(row);
    button.style.setProperty("--cell-color", colorToCss(cell.color));

    const lines = dedupeLines(cell.text);
    const displayText = lines.join("\n") || "（无文字）";
    button.title = `${grid.name} · 第 ${row + 1} 行 · 第 ${column + 1} 列\n${displayText}`;
    button.setAttribute("aria-label", `${displayText}，${grid.name}，第 ${row + 1} 行第 ${column + 1} 列`);
    if (
      hasBinding(state.settings) &&
      state.settings.gridName === grid.name &&
      state.settings.column === column &&
      state.settings.row === row
    ) {
      button.classList.add("is-bound");
      button.setAttribute("aria-pressed", "true");
    } else {
      button.setAttribute("aria-pressed", "false");
    }

    const strip = document.createElement("span");
    strip.className = "grid-cell-strip";
    strip.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "grid-cell-label";
    label.textContent = displayText;

    button.append(strip, label);

    if (
      hasBinding(state.settings) &&
      state.settings.gridName === grid.name &&
      state.settings.column === column &&
      state.settings.row === row
    ) {
      const check = document.createElement("span");
      check.className = "grid-cell-check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = "✓";
      button.append(check);
    }
    if (lines.length > 1) {
      button.classList.add("has-count");
      const count = document.createElement("span");
      count.className = "grid-cell-count";
      count.textContent = `${lines.length}项`;
      count.setAttribute("aria-hidden", "true");
      button.append(count);
    }
    return button;
  }

  function renderGridView(grid) {
    let columns = isNonNegativeInteger(grid.size[0]) ? grid.size[0] : 0;
    let rows = isNonNegativeInteger(grid.size[1]) ? grid.size[1] : 0;
    for (const cell of grid.cells) {
      columns = Math.max(columns, cell.position[0] + 1);
      rows = Math.max(rows, cell.position[1] + 1);
    }
    columns = Math.max(1, columns);
    rows = Math.max(1, rows);

    el.gridStage.style.setProperty("--grid-columns", String(columns));
    el.gridStage.setAttribute("aria-label", `${grid.name} 网格按钮，共 ${grid.cells.length} 个`);
    const cellsByPosition = new Map(grid.cells.map((cell) => [`${cell.position[0]},${cell.position[1]}`, cell]));
    const fragment = document.createDocumentFragment();

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const cell = cellsByPosition.get(`${column},${row}`);
        if (cell) {
          fragment.append(createGridCell(grid, cell));
        } else {
          const empty = document.createElement("div");
          empty.className = "grid-cell is-empty";
          empty.setAttribute("aria-hidden", "true");
          fragment.append(empty);
        }
      }
    }

    el.gridStage.replaceChildren(fragment);
    el.gridScroll.scrollTop = 0;
    el.gridScroll.scrollLeft = 0;
  }

  function cellMatchesQuery(grid, cell, tokens) {
    const haystack = `${grid.name}\n${cell.text}\n${cell.key}`.toLowerCase();
    const compact = haystack.replace(/\s+/g, "");
    return tokens.every((token) => haystack.includes(token) || compact.includes(token.replace(/\s+/g, "")));
  }

  function createSearchResult(grid, cell) {
    const [column, row] = cell.position;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "search-result";
    button.dataset.gridName = grid.name;
    button.dataset.column = String(column);
    button.dataset.row = String(row);
    button.style.setProperty("--cell-color", colorToCss(cell.color));

    const lines = dedupeLines(cell.text);
    const displayText = lines.join("\n") || "（无文字）";
    button.title = `${grid.name} · 第 ${row + 1} 行 · 第 ${column + 1} 列\n${displayText}`;
    if (
      hasBinding(state.settings) &&
      state.settings.gridName === grid.name &&
      state.settings.column === column &&
      state.settings.row === row
    ) {
      button.classList.add("is-bound");
    }

    const colorBar = document.createElement("span");
    colorBar.className = "search-result-color";
    colorBar.setAttribute("aria-hidden", "true");

    const body = document.createElement("span");
    body.className = "search-result-body";
    const location = document.createElement("span");
    location.className = "search-result-location";
    location.textContent = `${grid.name} · 第 ${row + 1} 行 · 第 ${column + 1} 列`;
    const text = document.createElement("span");
    text.className = "search-result-text";
    text.textContent = displayText;
    body.append(location, text);

    const arrow = document.createElement("span");
    arrow.className = "search-result-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "›";

    button.append(colorBar, body, arrow);
    return button;
  }

  function renderGridList(grid) {
    el.searchMeta.textContent = `${grid.name} · ${grid.cells.length} 个按钮`;
    el.searchResults.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const cell of grid.cells) {
      fragment.append(createSearchResult(grid, cell));
    }
    el.searchResults.append(fragment);
  }

  function renderSearchResults() {
    const query = state.query.trim();
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = [];
    for (const grid of state.catalog?.grids ?? []) {
      for (const cell of grid.cells) {
        if (cellMatchesQuery(grid, cell, tokens)) {
          matches.push({ grid, cell });
        }
      }
    }

    const shown = matches.slice(0, MAX_SEARCH_RESULTS);
    el.searchMeta.textContent =
      matches.length === 0
        ? `没有找到匹配“${query}”的按钮`
        : matches.length > shown.length
          ? `找到 ${matches.length} 个按钮，显示前 ${shown.length} 个`
          : `找到 ${matches.length} 个匹配“${query}”的按钮`;

    el.searchResults.replaceChildren();
    if (matches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "search-empty";
      const title = document.createElement("strong");
      title.textContent = "没有找到匹配的按钮";
      const hint = document.createElement("p");
      hint.textContent = "试试更短的关键词，或清空搜索返回列表。";
      empty.append(title, hint);
      el.searchResults.append(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const { grid, cell } of shown) {
      fragment.append(createSearchResult(grid, cell));
    }
    el.searchResults.append(fragment);
  }

  function handleTriggerResult(payload) {
    if (payload.ok) {
      showToast(payload.message || "已发送到 CharacterWorks。", "success");
    } else {
      showToast(payload.message || "触发失败。", "error");
    }
  }

  function handleSocketMessage(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(message)) {
      return;
    }

    if (message.event === "didReceiveSettings") {
      handleIncomingSettings(message.payload?.settings);
      return;
    }

    if (message.event !== "sendToPropertyInspector" || !isRecord(message.payload)) {
      return;
    }
    const payload = message.payload;
    if (payload.type === "triggerResult") {
      if (typeof payload.actionId !== "string" || payload.actionId === state.actionContext) {
        handleTriggerResult(payload);
      }
      return;
    }
    if (typeof payload.pi === "string" && payload.pi !== state.piUuid) {
      return;
    }
    if (typeof payload.reqId === "string") {
      const pending = state.pending.get(payload.reqId);
      if (pending) {
        clearTimeout(pending.timer);
        state.pending.delete(payload.reqId);
        pending.resolve(payload);
      }
    }
  }

  function handleIncomingSettings(raw) {
    const incoming = sanitizeSettings(raw);
    const local = state.settings;
    const same = hasBinding(local) && sameBinding(local, incoming);
    if (same && (state.labelFocused || state.labelSavePending)) {
      incoming.label = local.label || "";
    }
    if (same && state.fontSizePending) {
      if (typeof local.fontSize === "number") {
        incoming.fontSize = local.fontSize;
      } else {
        delete incoming.fontSize;
      }
    }
    if (!same) {
      cancelLabelSave();
    }
    state.settings = incoming;
    if (!state.labelFocused) {
      el.labelInput.value = incoming.label || "";
    }
    render();
  }

  function handleSocketClosed() {
    state.connected = false;
    state.ready = false;
    state.loading = false;
    state.hostSaving = false;
    for (const [requestId, pending] of state.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("属性面板与 Stream Deck 的连接已断开。"));
      state.pending.delete(requestId);
    }
    closeOverlay(false);
    render();
  }

  function sendRaw(message) {
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
      throw new Error("尚未连接到 Stream Deck 属性面板。");
    }
    state.ws.send(JSON.stringify(message));
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function request(type, data = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
        reject(new Error("尚未连接到 Stream Deck 属性面板。"));
        return;
      }
      state.requestSeq += 1;
      const reqId = `cw-${Date.now()}-${state.requestSeq}`;
      const timer = setTimeout(() => {
        state.pending.delete(reqId);
        reject(new Error("插件响应超时，请关闭并重新打开属性面板。"));
      }, timeoutMs);
      state.pending.set(reqId, { resolve, reject, timer });
      try {
        sendRaw({
          event: "sendToPlugin",
          action: state.actionUuid,
          context: state.piUuid,
          payload: { ...data, type, reqId, pi: state.piUuid },
        });
      } catch (error) {
        clearTimeout(timer);
        state.pending.delete(reqId);
        reject(error);
      }
    });
  }

  async function requestHello() {
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await request("hello", {}, 4_000);
      } catch (error) {
        lastError = error;
        if (!state.connected) {
          throw error;
        }
        await sleep(400);
      }
    }
    throw lastError ?? new Error("插件未响应。");
  }

  function sendSetSettings(settings) {
    sendRaw({
      event: "setSettings",
      action: state.actionUuid,
      context: state.piUuid,
      payload: settings,
    });
  }

  async function handshake() {
    state.ready = false;
    state.loading = true;
    state.catalogError = "";
    render();
    try {
      const bootstrap = await requestHello();
      if (bootstrap.type !== "bootstrap") {
        throw new Error("插件返回了意外的初始化响应。");
      }
      if (bootstrap.code === "not_configured" || (bootstrap.ok === false && !bootstrap.host)) {
        state.host = "";
        state.hostname = "";
        state.port = 5201;
        state.hostDirty = false;
        state.portDirty = false;
        state.needsHost = true;
        state.catalog = null;
        state.catalogError = bootstrap.message || "尚未配置 CharacterWorks 控制器地址。";
        state.ready = true;
        state.loading = false;
        render();
        requestAnimationFrame(() => el.hostInput.focus());
        return;
      }
      if (bootstrap.ok === false) {
        throw new Error(bootstrap.message || "插件初始化失败。");
      }
      state.host = typeof bootstrap.host === "string" ? bootstrap.host : "";
      state.hostname = typeof bootstrap.hostname === "string" ? bootstrap.hostname : "";
      state.port = typeof bootstrap.port === "number" ? bootstrap.port : 5201;
      state.hostDirty = false;
      state.portDirty = false;
      state.needsHost = false;
      state.insecureUpdate = bootstrap.insecureUpdate === true;
      if (!state.labelFocused && !state.labelSavePending) {
        state.settings = sanitizeSettings(bootstrap.settings);
        el.labelInput.value = state.settings.label || "";
      }
      state.ready = true;
      state.loading = false;
      render();
      await loadCatalog(false);
    } catch (error) {
      if (!state.connected) {
        return;
      }
      state.loading = false;
      state.catalogError = `插件未响应：${errorMessage(error)}`;
      render();
    }
  }

  async function loadCatalog(force = false) {
    if (!state.connected || !state.ready) {
      return;
    }
    state.catalogSeq += 1;
    const sequence = state.catalogSeq;
    const requestedHost = state.host;
    state.loading = true;
    state.catalogError = "";
    render();

    try {
      const response = await request("getCatalog", { force: Boolean(force) }, CATALOG_TIMEOUT_MS);
      if (sequence !== state.catalogSeq || requestedHost !== state.host) {
        return;
      }
      if (response.ok === true && response.host === state.host && response.catalog) {
        state.catalog = normalizeCatalog(response.catalog, state.host);
        chooseActiveGrid();
        reconcileCurrentBinding();
        state.catalogError = "";
      } else {
        state.catalogError = response.message || "CharacterWorks 返回了无法识别的结果。";
      }
    } catch (error) {
      if (sequence !== state.catalogSeq) {
        return;
      }
      state.catalogError = errorMessage(error);
    } finally {
      if (sequence === state.catalogSeq) {
        state.loading = false;
        state.hasLoadedOnce = true;
        render();
      }
    }
  }

  function reconcileCurrentBinding() {
    const settings = state.settings;
    if (!hasBinding(settings) || !state.catalog) {
      return;
    }
    const grid = state.catalog.grids.find((item) => item.name === settings.gridName);
    const cell = grid?.cells.find(
      (item) => item.position[0] === settings.column && item.position[1] === settings.row,
    );
    if (cell) {
      const next = {
        ...settings,
        cellText: cell.text,
        cellKey: cell.key,
        cellColor: [...cell.color],
      };
      delete next.missing;
      state.settings = next;
    } else {
      state.settings = { ...settings, missing: true };
    }
  }

  function cancelLabelSave() {
    if (state.labelTimer !== null) {
      clearTimeout(state.labelTimer);
      state.labelTimer = null;
    }
    state.labelSavePending = false;
  }

  function scheduleLabelSave() {
    if (state.labelTimer !== null) {
      clearTimeout(state.labelTimer);
    }
    state.labelSavePending = true;
    state.labelTimer = setTimeout(() => {
      state.labelTimer = null;
      flushLabelSave();
    }, LABEL_SAVE_DELAY_MS);
  }

  function flushLabelSave() {
    if (state.labelTimer !== null) {
      clearTimeout(state.labelTimer);
      state.labelTimer = null;
    }
    if (!state.labelSavePending) {
      return;
    }
    state.labelSavePending = false;
    if (!state.connected || !hasBinding(state.settings)) {
      return;
    }
    state.settings = { ...state.settings, label: el.labelInput.value.trim() };
    try {
      sendSetSettings(sanitizeSettings(state.settings));
    } catch (error) {
      showToast(`标签保存失败：${errorMessage(error)}`, "error");
    }
  }

  function handleLabelInput() {
    if (state.labelComposing) {
      return;
    }
    state.settings = { ...state.settings, label: el.labelInput.value };
    if (hasBinding(state.settings)) {
      renderKeyPreview();
      scheduleLabelSave();
    }
  }

  function persistSettings(nextSettings, previousSettings, successMessage) {
    if (!state.connected || !state.ws || state.ws.readyState !== WebSocket.OPEN) {
      showToast("属性面板未连接，设置未保存。", "error");
      return false;
    }
    try {
      sendSetSettings(nextSettings);
      if (successMessage) {
        showToast(successMessage, "success");
      }
      return true;
    } catch (error) {
      state.settings = previousSettings;
      el.labelInput.value = previousSettings.label || "";
      render();
      showToast(`保存失败：${errorMessage(error)}`, "error");
      return false;
    }
  }

  function bindCell(gridName, column, row) {
    if (!state.connected || !state.catalog) {
      return;
    }
    const grid = state.catalog.grids.find((item) => item.name === gridName);
    const cell = grid?.cells.find((item) => item.position[0] === column && item.position[1] === row);
    if (!grid || !cell) {
      showToast("这个按钮已不存在，请刷新网格后重试。", "error");
      return;
    }

    const same = sameBinding(state.settings, { gridName, column, row });
    const keepLabel = same ? state.settings.label || "" : "";
    cancelLabelSave();
    const previous = state.settings;
    const next = {
      gridName,
      column,
      row,
      cellText: cell.text,
      cellKey: cell.key,
      cellColor: [...cell.color],
      label: keepLabel,
    };
    closeOverlay(false);
    state.settings = next;
    state.labelFocused = false;
    el.labelInput.value = keepLabel;
    render();
    if (persistSettings(next, previous, `已绑定：${gridName} · 第 ${row + 1} 行 · 第 ${column + 1} 列`)) {
      el.chooseBtn.focus({ preventScroll: true });
    }
  }

  function clearBinding() {
    if (!hasBinding(state.settings)) {
      return;
    }
    if (!state.connected || !state.ws || state.ws.readyState !== WebSocket.OPEN) {
      showToast("属性面板未连接，无法解除绑定。", "error");
      return;
    }
    cancelLabelSave();
    const previous = state.settings;
    const next = {};
    state.settings = next;
    state.labelFocused = false;
    el.labelInput.value = "";
    render();
    if (persistSettings(next, previous, "已解除按钮绑定。")) {
      el.chooseBtn.focus({ preventScroll: true });
    }
  }

  function openOverlay() {
    if (!state.connected || !state.ready) {
      showToast("属性面板尚未连接到插件。", "error");
      return;
    }
    if (!catalogHasCells(state.catalog)) {
      showToast("还没有读到可选的网格按钮，请先刷新。", "error");
      return;
    }
    const grids = state.catalog.grids;
    const boundGrid = hasBinding(state.settings)
      ? grids.find((grid) => grid.name === state.settings.gridName)
      : null;
    if (boundGrid && boundGrid.cells.length > 0) {
      state.activeGrid = boundGrid.name;
    } else if (!grids.some((grid) => grid.name === state.activeGrid && grid.cells.length > 0)) {
      const withCells = grids.find((grid) => grid.cells.length > 0);
      state.activeGrid = (withCells ?? grids[0]).name;
    }

    if (state.toastTimer !== null) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    el.toast.hidden = true;
    state.query = "";
    el.searchInput.value = "";
    el.searchClear.hidden = true;
    state.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    state.overlayOpen = true;
    el.overlay.hidden = false;
    el.app.inert = true;
    document.body.classList.add("overlay-open");
    renderOverlay();
    requestAnimationFrame(() => {
      el.searchInput.focus({ preventScroll: true });
    });
  }

  function closeOverlay(restoreFocus = true) {
    if (!state.overlayOpen) {
      return;
    }
    state.overlayOpen = false;
    el.overlay.hidden = true;
    el.app.inert = false;
    document.body.classList.remove("overlay-open");
    if (restoreFocus) {
      const target = state.lastFocus;
      if (target instanceof HTMLElement && target.isConnected && !target.hidden && !target.disabled) {
        target.focus({ preventScroll: true });
      } else {
        el.chooseBtn.focus({ preventScroll: true });
      }
    }
    state.lastFocus = null;
  }

  function handleGlobalKeydown(event) {
    if (!state.overlayOpen) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeOverlay();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    const focusable = [...el.overlay.querySelectorAll("button, input")].filter(
      (node) =>
        !node.disabled &&
        !node.hidden &&
        node.tabIndex !== -1 &&
        node.getClientRects().length > 0,
    );
    if (focusable.length === 0) {
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleHostInput() {
    state.hostDirty = el.hostInput.value.trim() !== state.hostname;
    if (state.hostError) {
      state.hostError = "";
      el.hostError.hidden = true;
    }
  }

  function parsePortInput() {
    const raw = el.portInput.value.trim();
    if (raw === "") {
      return null;
    }
    const value = Number.parseInt(raw, 10);
    return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null;
  }

  function handlePortInput() {
    state.portDirty = (parsePortInput() ?? 5201) !== state.port;
    if (state.hostError) {
      state.hostError = "";
      el.hostError.hidden = true;
    }
  }

  async function saveHost() {
    if (state.hostSaving || !state.connected) {
      return;
    }
    const draftHost = el.hostInput.value.trim();
    if (!draftHost) {
      state.hostError = "请输入 CharacterWorks 的网格控制器地址。";
      renderHost();
      el.hostInput.focus();
      return;
    }
    const parsedPort = parsePortInput();
    if (el.portInput.value.trim() !== "" && parsedPort === null) {
      state.hostError = "端口号需为 1 到 65535 之间的整数。";
      renderHost();
      el.portInput.focus();
      return;
    }
    const port = parsedPort ?? 5201;
    state.hostSaving = true;
    state.hostError = "";
    render();
    let saved = false;
    try {
      const response = await request("saveHost", { host: draftHost, port }, 10_000);
      if (response.ok === true && typeof response.host === "string") {
        state.host = response.host;
        state.hostname = typeof response.hostname === "string" ? response.hostname : draftHost;
        state.port = typeof response.port === "number" ? response.port : port;
        state.hostDirty = false;
        state.portDirty = false;
        state.needsHost = false;
        el.hostInput.value = state.hostname;
        el.portInput.value = String(state.port);
        state.catalog = null;
        state.catalogError = "";
        state.hasLoadedOnce = false;
        state.activeGrid = null;
        state.catalogSeq += 1;
        state.loading = false;
        closeOverlay(false);
        saved = true;
      } else {
        state.hostError = response.message || "控制器地址无效。";
      }
    } catch (error) {
      state.hostError = `保存地址失败：${errorMessage(error)}`;
    } finally {
      state.hostSaving = false;
      render();
    }
    if (saved) {
      el.hostInput.blur();
      el.portInput.blur();
      await loadCatalog(true);
    }
  }

  function handleRefresh() {
    if (state.loading || !state.connected || !state.ready) {
      return;
    }
    if (!state.host) {
      state.hostError = "请先输入 CharacterWorks 控制器地址并点击“保存”。";
      renderHost();
      el.hostInput.focus();
      return;
    }
    if (state.hostDirty || state.portDirty) {
      state.hostError = "地址或端口已修改，请先点击“保存”，再刷新网格。";
      renderHost();
      el.hostInput.focus();
      return;
    }
    loadCatalog(true);
  }

  function handleGridTabClick(event) {
    const target = event.target instanceof Element ? event.target.closest("button.grid-tab") : null;
    if (!target || typeof target.dataset.gridName !== "string") {
      return;
    }
    state.activeGrid = target.dataset.gridName;
    if (state.query) {
      state.query = "";
      el.searchInput.value = "";
      el.searchClear.hidden = true;
    }
    renderOverlay();
  }

  function handleCellClick(event) {
    const target = event.target instanceof Element ? event.target.closest("button.grid-cell, button.search-result") : null;
    if (!target) {
      return;
    }
    const gridName = target.dataset.gridName;
    const column = Number(target.dataset.column);
    const row = Number(target.dataset.row);
    if (typeof gridName !== "string" || !Number.isInteger(column) || !Number.isInteger(row)) {
      return;
    }
    bindCell(gridName, column, row);
  }

  function handleSearchInput() {
    state.query = el.searchInput.value;
    el.searchClear.hidden = state.query.length === 0;
    renderOverlay();
  }

  function clearSearch() {
    state.query = "";
    el.searchInput.value = "";
    el.searchClear.hidden = true;
    renderOverlay();
    el.searchInput.focus({ preventScroll: true });
  }

  function handleOverlayClose() {
    closeOverlay();
  }

  function handleSocketOpen(ws, registerEvent) {
    if (state.ws !== ws) {
      return;
    }
    state.connected = true;
    try {
      sendRaw({ event: registerEvent || "registerPropertyInspector", uuid: state.piUuid });
      sendRaw({ event: "getSettings", action: state.actionUuid, context: state.piUuid });
    } catch (error) {
      showToast(errorMessage(error), "error");
    }
    void handshake();
  }

  function connectElgatoStreamDeckSocket(port, uuid, registerEvent, infoJson, actionInfoJson) {
    let info = {};
    let actionInfo = {};
    try {
      info = infoJson ? JSON.parse(infoJson) : {};
    } catch {
      info = {};
    }
    try {
      actionInfo = actionInfoJson ? JSON.parse(actionInfoJson) : {};
    } catch {
      actionInfo = {};
    }

    if (state.ws) {
      try {
        state.ws.close();
      } catch {
        // Ignore; a fresh socket replaces it below.
      }
    }
    for (const [requestId, pending] of state.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("属性面板已重新加载。"));
      state.pending.delete(requestId);
    }

    state.piUuid = uuid;
    state.actionUuid = actionInfo.action || "com.sdcwplugs.cwgrid.trigger";
    state.actionContext = actionInfo.context || null;
    state.pluginUuid = info?.plugin?.uuid || PLUGIN_UUID;
    state.pluginVersion = info?.plugin?.version || "";
    state.connected = false;
    state.ready = false;
    state.loading = false;
    state.hasLoadedOnce = false;
    state.catalog = null;
    state.catalogError = "";
    state.activeGrid = null;
    state.viewMode = "list";
    state.host = "";
    state.hostname = "";
    state.port = 5201;
    state.hostDirty = false;
    state.portDirty = false;
    state.hostSaving = false;
    state.hostError = "";
    state.needsHost = false;
    state.updateBusy = false;
    state.updateReady = false;
    state.updateLatest = "";
    state.updateNotes = "";
    state.updateError = "";
    state.updateChecked = false;
    state.updateDownloadedPath = "";
    state.insecureUpdate = false;
    state.settings = sanitizeSettings(actionInfo?.payload?.settings);
    state.labelFocused = false;
    state.labelComposing = false;
    cancelLabelSave();
    if (state.fontSizeTimer !== null) {
      clearTimeout(state.fontSizeTimer);
      state.fontSizeTimer = null;
    }
    state.fontSizePending = false;
    closeOverlay(false);
    el.hostInput.value = state.hostname;
    el.portInput.value = String(state.port);
    el.labelInput.value = state.settings.label || "";
    render();

    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    state.ws = ws;
    ws.addEventListener("open", () => handleSocketOpen(ws, registerEvent));
    ws.addEventListener("message", (event) => {
      if (state.ws === ws) {
        handleSocketMessage(event.data);
      }
    });
    ws.addEventListener("close", () => {
      if (state.ws === ws) {
        handleSocketClosed();
      }
    });
    ws.addEventListener("error", () => {
      // A close event follows and updates the UI.
    });
  }

  function errorMessage(error) {
    if (error instanceof Error && error.message) {
      return error.message;
    }
    return "发生未知错误。";
  }

  function showToast(message, kind = "info") {
    if (state.toastTimer !== null) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    el.toast.className = `toast is-${kind}`;
    el.toastText.textContent = message;
    el.toast.hidden = false;
    state.toastTimer = setTimeout(
      () => {
        el.toast.hidden = true;
        state.toastTimer = null;
      },
      kind === "error" ? 4200 : 2200,
    );
  }

  function bindEvents() {
    el.hostForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void saveHost();
    });
    el.hostInput.addEventListener("input", handleHostInput);
    el.portInput.addEventListener("input", handlePortInput);
    el.refreshBtn.addEventListener("click", handleRefresh);
    el.chooseBtn.addEventListener("click", openOverlay);
    el.clearBtn.addEventListener("click", clearBinding);

    el.labelInput.addEventListener("focus", () => {
      state.labelFocused = true;
      if (state.overlayOpen) {
        closeOverlay(false);
      }
    });
    el.labelInput.addEventListener("blur", () => {
      state.labelFocused = false;
      flushLabelSave();
    });
    el.labelInput.addEventListener("input", handleLabelInput);
    el.labelInput.addEventListener("compositionstart", () => {
      state.labelComposing = true;
    });
    el.labelInput.addEventListener("compositionend", () => {
      state.labelComposing = false;
      handleLabelInput();
    });
    el.fontSizeAuto.addEventListener("change", handleFontSizeAutoChange);
    el.fontSizeRange.addEventListener("input", handleFontSizeRangeInput);
    el.checkUpdateBtn.addEventListener("click", () => void handleCheckUpdate());
    el.openUpdateBtn.addEventListener("click", () => void handleOpenUpdate());
    el.insecureUpdateToggle.addEventListener("change", () => void handleInsecureUpdateToggle());

    el.overlayClose.addEventListener("click", handleOverlayClose);
    el.gridTabs.addEventListener("click", handleGridTabClick);
    el.viewListBtn.addEventListener("click", () => handleViewModeChange("list"));
    el.viewGridBtn.addEventListener("click", () => handleViewModeChange("grid"));
    el.gridStage.addEventListener("click", handleCellClick);
    el.searchResults.addEventListener("click", handleCellClick);
    el.searchInput.addEventListener("input", handleSearchInput);
    el.searchClear.addEventListener("click", clearSearch);
    document.addEventListener("keydown", handleGlobalKeydown);
    window.addEventListener("beforeunload", () => {
      if (state.labelSavePending) {
        flushLabelSave();
      }
      if (state.fontSizePending) {
        flushFontSizeSave();
      }
      if (state.ws) {
        try {
          state.ws.close();
        } catch {
          // Nothing else to clean up during unload.
        }
      }
    });
  }

  function init() {
    cacheElements();
    bindEvents();
    render();
  }

  window.connectElgatoStreamDeckSocket = connectElgatoStreamDeckSocket;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
