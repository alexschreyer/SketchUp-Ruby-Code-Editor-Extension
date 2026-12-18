// =========================================================
// JavaScript controller for Ruby Code Editor (HtmlDialog)
// =========================================================

(function () {
  'use strict';

  const MODES_BY_EXT = {
    rb: 'ruby',
    html: 'htmlmixed',
    htm: 'htmlmixed',
    js: 'javascript',
    json: 'javascript',
    css: 'css',
    xml: 'xml',
    svg: 'xml'
  };

  const state = {
    editor: null,
    tabs: [],
    activeTabId: null,
    tabCounter: 0,
    defaultCode: '',
    settings: {},
    lastReportedDirty: false,
    consoleOpen: true,
    aiOpen: false,
    aiWidth: 340
  };

  const dom = {};

  // =========================================================
  // SketchUp Bridge Helper
  // =========================================================

  function callSketchup(name, ...args) {
    if (window.sketchup && typeof window.sketchup[name] === 'function') {
      window.sketchup[name](...args);
    }
  }

  // =========================================================
  // Tab Management (Multi-File CodeMirror Docs)
  // =========================================================

  function getActiveTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  function detectModeFromName(filename) {
    const ext = (filename || '').split('.').pop().toLowerCase();
    return MODES_BY_EXT[ext] || 'ruby';
  }

  function createTab(name, filepath, code, mode) {
    state.tabCounter += 1;
    const id = 'tab-' + state.tabCounter;
    const resolvedName = name || 'untitled.rb';
    const resolvedMode = mode || detectModeFromName(resolvedName);
    const doc = CodeMirror.Doc(code || '', resolvedMode);

    const tab = {
      id: id,
      name: resolvedName,
      filepath: filepath || '',
      mode: resolvedMode,
      doc: doc
    };

    state.tabs.push(tab);
    switchToTab(id);
    return tab;
  }

  function switchToTab(tabId) {
    const tab = state.tabs.find((t) => t.id === tabId);
    if (!tab) return;

    state.activeTabId = tab.id;
    state.editor.swapDoc(tab.doc);
    dom.langSelect.value = tab.mode;
    updateRunButtonState();
    renderTabs();
    updateFileBadge();
    updateCursorPos();
    state.editor.refresh();
    state.editor.focus();
  }

  function closeTab(tabId) {
    const idx = state.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;

    const tab = state.tabs[idx];
    if (!tab.doc.isClean()) {
      const ok = window.confirm('"' + tab.name + '" has unsaved changes. Close tab anyway?');
      if (!ok) return;
    }

    state.tabs.splice(idx, 1);

    if (state.tabs.length === 0) {
      createTab('untitled.rb', '', state.defaultCode, 'ruby');
    } else if (state.activeTabId === tabId) {
      const nextIdx = Math.min(idx, state.tabs.length - 1);
      switchToTab(state.tabs[nextIdx].id);
    } else {
      renderTabs();
    }

    syncDirtyState();
  }

  function renderTabs() {
    dom.tabsList.innerHTML = '';

    state.tabs.forEach((tab) => {
      const isActive = tab.id === state.activeTabId;
      const isDirty = !tab.doc.isClean();

      const li = document.createElement('li');
      li.className = 'nav-item';
      li.setAttribute('role', 'presentation');

      const link = document.createElement('a');
      link.href = '#';
      link.className = 'nav-link' + (isActive ? ' active' : '');
      link.title = tab.filepath || tab.name;
      link.addEventListener('click', (e) => {
        e.preventDefault();
        switchToTab(tab.id);
      });

      const titleSpan = document.createElement('span');
      titleSpan.className = 'tab-title';
      titleSpan.textContent = tab.name;
      link.appendChild(titleSpan);

      if (isDirty) {
        const dot = document.createElement('span');
        dot.className = 'tab-dirty-dot';
        dot.textContent = '●';
        dot.title = 'Unsaved changes';
        link.appendChild(dot);
      }

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tab-close-btn';
      closeBtn.title = 'Close tab';
      closeBtn.setAttribute('aria-label', 'Close ' + tab.name);
      closeBtn.innerHTML = '<i class="bi bi-x"></i>';
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeTab(tab.id);
      });
      link.appendChild(closeBtn);

      li.appendChild(link);
      dom.tabsList.appendChild(li);
    });
  }

  function updateFileBadge() {
    const tab = getActiveTab();
    if (!tab) return;

    const dirtyPrefix = tab.doc.isClean() ? '' : '* ';
    dom.fileNameBadge.textContent = dirtyPrefix + tab.name;
    dom.fileNameBadge.title = tab.filepath || tab.name;
  }

  function updateCursorPos() {
    if (!state.editor) return;
    const cur = state.editor.getCursor();
    dom.cursorPos.textContent = 'Ln ' + (cur.line + 1) + ', Col ' + (cur.ch + 1);
  }

  function syncDirtyState() {
    const anyDirty = state.tabs.some((t) => !t.doc.isClean());
    if (anyDirty !== state.lastReportedDirty) {
      state.lastReportedDirty = anyDirty;
      callSketchup('set_dirty', anyDirty);
    }
  }

  function updateRunButtonState() {
    const tab = getActiveTab();
    const isRuby = tab && tab.mode === 'ruby';
    dom.btnRun.disabled = !isRuby;
    dom.actionRun.classList.toggle('disabled', !isRuby);
  }

  // =========================================================
  // File Operations
  // =========================================================

  function openNewTab() {
    createTab('untitled.rb', '', state.defaultCode, 'ruby');
    addResults('Opened new tab.', 'info');
    syncDirtyState();
  }

  function openFile(target) {
    // Reuse the single active tab only if it is an untouched untitled buffer
    const active = getActiveTab();
    const reuseActive = active && !active.filepath && active.doc.isClean();
    const targetTabId = reuseActive ? active.id : '__new__';
    callSketchup('load', targetTabId, target || 'dialog');
  }

  function saveActiveTab(saveAs) {
    const tab = getActiveTab();
    if (!tab) return;
    const saveBackup = dom.prefSaveBackup.checked;
    callSketchup(
      'save',
      tab.id,
      tab.doc.getValue(),
      tab.name,
      tab.filepath,
      saveBackup,
      Boolean(saveAs)
    );
  }

  function exitEditor() {
    const dirtyTabs = state.tabs.filter((t) => !t.doc.isClean());
    if (dirtyTabs.length > 0) {
      const ok = window.confirm(
        dirtyTabs.length + ' tab(s) have unsaved changes. Exit editor and discard changes?'
      );
      if (!ok) return;
    }
    callSketchup('quit', true);
  }

  // =========================================================
  // Execution & Console Output
  // =========================================================

  function runActiveCode() {
    const tab = getActiveTab();
    if (!tab || tab.mode !== 'ruby') return;

    setConsoleOpen(true);
    setRunningState(true);
    addResults('Running ' + tab.name + '...', 'info');

    // Defer slightly so the spinner renders before synchronous Ruby evaluation
    window.setTimeout(() => {
      callSketchup(
        'exec',
        tab.doc.getValue(),
        dom.prefSingleUndo.checked,
        dom.prefLoadPath1.value,
        dom.prefLoadPath2.value,
        tab.filepath || tab.name
      );
    }, 15);
  }

  function setRunningState(running) {
    dom.runningIndicator.classList.toggle('d-none', !running);
    dom.btnRun.disabled = running || (getActiveTab() && getActiveTab().mode !== 'ruby');
    dom.btnUndo.disabled = running;
  }

  function addResults(text, kind, autoOpen) {
    if (autoOpen) setConsoleOpen(true);
    if (text === undefined || text === null || text === '') return;

    const entry = document.createElement('div');
    entry.className = 'console-entry console-' + (kind || 'output');
    entry.textContent = String(text);
    dom.results.appendChild(entry);
    dom.results.scrollTop = dom.results.scrollHeight;
  }

  function clearResults() {
    dom.results.innerHTML = '';
  }

  function setConsoleOpen(open) {
    state.consoleOpen = Boolean(open);
    dom.consoleDrawer.classList.toggle('open', state.consoleOpen);
    dom.btnToggleConsole.classList.toggle('active', state.consoleOpen);
    if (state.editor) state.editor.refresh();
  }

  // =========================================================
  // Slide-in AI Helper Split Pane
  // =========================================================

  function setAiOpen(open) {
    state.aiOpen = Boolean(open);
    dom.aiSplitPane.classList.toggle('open', state.aiOpen);
    dom.aiSplitPane.style.width = state.aiOpen ? state.aiWidth + 'px' : '';
    dom.btnToggleAi.classList.toggle('active', state.aiOpen);
    window.setTimeout(() => {
      if (state.editor) state.editor.refresh();
    }, 230);
  }

  // =========================================================
  // MRU Recent Files Menu
  // =========================================================

  function renderMru(mruList) {
    dom.mruMenu.innerHTML = '';

    if (!Array.isArray(mruList) || mruList.length === 0) {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.className = 'dropdown-item-text text-body-secondary small';
      span.textContent = 'No recent files';
      li.appendChild(span);
      dom.mruMenu.appendChild(li);
      return;
    }

    mruList.forEach((filePath) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'dropdown-item';
      a.title = filePath;
      a.textContent = filePath.replace(/^.*[\\/]/, '');
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openFile(filePath);
        closeAllDropdowns();
      });
      li.appendChild(a);
      dom.mruMenu.appendChild(li);
    });
  }

  function closeAllDropdowns() {
    document.querySelectorAll('#main-navbar .dropdown-toggle.show').forEach((el) => {
      const instance = bootstrap.Dropdown.getInstance(el);
      if (instance) instance.hide();
    });
    document.querySelectorAll('#main-navbar .dropdown-submenu.show').forEach((el) => {
      el.classList.remove('show');
    });
  }

  // =========================================================
  // Settings & Theme Handling
  // =========================================================

  function applyUiTheme(mode) {
    let effective = mode;
    if (mode === 'auto') {
      effective = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-bs-theme', effective);
  }

  function applyEditorTheme(theme) {
    const chosen = theme || 'default';
    if (dom.cmThemeLink) {
      if (chosen === 'default') {
        dom.cmThemeLink.disabled = true;
      } else {
        const cssName = chosen.split(' ')[0];
        dom.cmThemeLink.href = 'codemirror5/theme/' + cssName + '.css';
        dom.cmThemeLink.disabled = false;
      }
    }
    state.editor.setOption('theme', chosen);
  }

  function applySettingsToUi(settings) {
    state.settings = Object.assign({}, settings);

    dom.prefUiTheme.value = settings.ui_theme || 'auto';
    applyUiTheme(dom.prefUiTheme.value);

    const editorTheme = settings.editor_theme || 'eclipse';
    dom.prefEditorTheme.value = editorTheme;
    applyEditorTheme(editorTheme);

    const fontSize = parseInt(settings.font_size, 10) || 9;
    dom.prefFontSize.value = fontSize;
    state.editor.getWrapperElement().style.fontSize = fontSize + 'pt';

    const indentSize = parseInt(settings.indent_size, 10) || 2;
    dom.prefIndentSize.value = String(indentSize);
    state.editor.setOption('indentUnit', indentSize);
    state.editor.setOption('tabSize', indentSize);

    const indentTabs = Boolean(settings.indent_with_tabs);
    dom.prefIndentTabs.checked = indentTabs;
    state.editor.setOption('indentWithTabs', indentTabs);

    const smartIndent = Boolean(settings.smart_indent);
    dom.prefSmartIndent.checked = smartIndent;
    state.editor.setOption('smartIndent', smartIndent);

    const lineNumbers = settings.line_numbers !== false;
    dom.prefLineNumbers.checked = lineNumbers;
    state.editor.setOption('lineNumbers', lineNumbers);

    const lineWrapping = settings.line_wrapping !== false;
    dom.prefLineWrapping.checked = lineWrapping;
    state.editor.setOption('lineWrapping', lineWrapping);

    const activeLine = settings.active_line !== false;
    dom.prefActiveLine.checked = activeLine;
    state.editor.setOption('styleActiveLine', activeLine);

    const matchBrackets = settings.match_brackets !== false;
    dom.prefMatchBrackets.checked = matchBrackets;
    state.editor.setOption('matchBrackets', matchBrackets);

    const autoCloseBrackets = settings.auto_close_brackets !== false;
    dom.prefAutoCloseBrackets.checked = autoCloseBrackets;
    state.editor.setOption('autoCloseBrackets', autoCloseBrackets);

    const codeFolding = settings.code_folding !== false;
    dom.prefCodeFolding.checked = codeFolding;
    updateFoldGutter(codeFolding);

    const highlightMatches = settings.highlight_matches !== false;
    dom.prefHighlightMatches.checked = highlightMatches;
    state.editor.setOption(
      'highlightSelectionMatches',
      highlightMatches ? { showToken: /\w/, annotateScrollbar: true } : false
    );

    const trailingSpace = Boolean(settings.trailing_space);
    dom.prefTrailingSpace.checked = trailingSpace;
    state.editor.setOption('showTrailingSpace', trailingSpace);

    dom.prefSaveBackup.checked = settings.save_backup !== false;
    dom.prefSingleUndo.checked = settings.single_undo !== false;
    dom.prefLoadPath1.value = settings.load_path_1 || '';
    dom.prefLoadPath2.value = settings.load_path_2 || '';

    setConsoleOpen(settings.show_console !== false);
    state.editor.refresh();
  }

  function updateFoldGutter(enabled) {
    if (enabled) {
      state.editor.setOption('gutters', ['CodeMirror-linenumbers', 'CodeMirror-foldgutter']);
      state.editor.setOption('foldGutter', {
        rangeFinder: new CodeMirror.fold.combine(CodeMirror.fold.brace, CodeMirror.fold.indent)
      });
    } else {
      state.editor.setOption('foldGutter', false);
      state.editor.setOption('gutters', ['CodeMirror-linenumbers']);
    }
  }

  function saveSetting(key, value) {
    state.settings[key] = value;
    callSketchup('save_setting', key, value);
  }

  // =========================================================
  // Print Helper
  // =========================================================

  function printEditor() {
    const cm = state.editor;
    const prevMargin = cm.getOption('viewportMargin');
    const prevWrap = cm.getOption('lineWrapping');

    cm.setOption('viewportMargin', Infinity);
    cm.setOption('lineWrapping', true);
    cm.refresh();

    window.print();

    cm.setOption('viewportMargin', prevMargin);
    cm.setOption('lineWrapping', prevWrap);
    cm.refresh();
  }

  // =========================================================
  // Drag Resizers (Console & AI Split Pane)
  // =========================================================

  function setupResizers() {
    // Vertical resizer for Output Console
    dom.consoleResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const startY = e.clientY;
      const startHeight = dom.consoleDrawer.getBoundingClientRect().height;

      function onMove(ev) {
        const delta = startY - ev.clientY;
        const maxH = Math.round(window.innerHeight * 0.65);
        const nextH = Math.max(80, Math.min(maxH, startHeight + delta));
        dom.consoleDrawer.style.height = nextH + 'px';
        state.editor.refresh();
      }

      function onUp() {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      }

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    // Horizontal resizer for AI Split Pane
    dom.aiResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = dom.aiSplitPane.getBoundingClientRect().width;
      dom.aiSplitPane.classList.add('resizing');

      function onMove(ev) {
        const delta = startX - ev.clientX;
        const maxW = Math.round(window.innerWidth * 0.55);
        const nextW = Math.max(240, Math.min(maxW, startWidth + delta));
        state.aiWidth = nextW;
        dom.aiSplitPane.style.width = nextW + 'px';
        state.editor.refresh();
      }

      function onUp() {
        dom.aiSplitPane.classList.remove('resizing');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      }

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  // =========================================================
  // Ruby -> JS Callbacks (Global Entry Points)
  // =========================================================

  window.rceInit = function (payload) {
    state.defaultCode = payload.defaultCode || '';
    applySettingsToUi(payload.settings || {});
    renderMru(payload.mru || []);

    if (payload.version && dom.aboutVersion) {
      dom.aboutVersion.textContent = payload.version;
    }
    if (dom.aboutLicense) {
      dom.aboutLicense.textContent = payload.licenseText || '';
    }

    if (state.tabs.length === 0) {
      createTab('untitled.rb', '', state.defaultCode, 'ruby');
    }

    addResults('Ruby Code Editor ready.', 'info');
  };

  window.rceApplySettings = function (settings, mru) {
    applySettingsToUi(settings || {});
    if (Array.isArray(mru)) renderMru(mru);
  };

  window.rceFileLoaded = function (payload) {
    const mode = detectModeFromName(payload.name);
    let tab = state.tabs.find((t) => t.id === payload.tabId);

    if (tab) {
      tab.name = payload.name;
      tab.filepath = payload.filepath;
      tab.mode = mode;
      tab.doc.setValue(payload.code || '');
      state.editor.setOption('mode', mode);
      tab.doc.markClean();
      tab.doc.clearHistory();
      switchToTab(tab.id);
    } else {
      tab = createTab(payload.name, payload.filepath, payload.code || '', mode);
      tab.doc.markClean();
      tab.doc.clearHistory();
      renderTabs();
      updateFileBadge();
    }

    if (Array.isArray(payload.mru)) renderMru(payload.mru);
    addResults('Loaded: ' + (payload.filepath || payload.name), 'info');
    syncDirtyState();
  };

  window.rceFileSaved = function (payload) {
    const tab = state.tabs.find((t) => t.id === payload.tabId);
    if (tab) {
      tab.name = payload.name;
      tab.filepath = payload.filepath;
      tab.mode = detectModeFromName(payload.name);
      tab.doc.markClean();
      if (tab.id === state.activeTabId) {
        state.editor.setOption('mode', tab.mode);
        dom.langSelect.value = tab.mode;
        updateRunButtonState();
      }
      renderTabs();
      updateFileBadge();
    }

    if (Array.isArray(payload.mru)) renderMru(payload.mru);
    addResults('Saved: ' + (payload.filepath || payload.name), 'info');
    syncDirtyState();
  };

  window.rceExecDone = function (payload) {
    setRunningState(false);

    if (payload.output) {
      addResults(payload.output.replace(/\n$/, ''), 'output');
    }
    if (payload.stderr) {
      addResults(payload.stderr.replace(/\n$/, ''), 'error');
    }
    if (payload.ok) {
      addResults('=> ' + payload.result, 'result');
    } else {
      addResults('Error: ' + payload.error, 'error');
    }
  };

  window.rceInsertText = function (text) {
    if (!state.editor) return;
    state.editor.replaceSelection(text || '');
    state.editor.focus();
  };

  window.addResults = addResults;

  // =========================================================
  // Initialization & Event Wiring
  // =========================================================

  function cacheDom() {
    dom.tabsList = document.getElementById('editor-tabs');
    dom.btnNewTab = document.getElementById('btn-new-tab');
    dom.editorContainer = document.getElementById('editor-container');
    dom.consoleDrawer = document.getElementById('console-drawer');
    dom.consoleResizer = document.getElementById('console-resizer');
    dom.results = document.getElementById('results');
    dom.fileNameBadge = document.getElementById('file-name-badge');
    dom.cursorPos = document.getElementById('cursor-pos');
    dom.runningIndicator = document.getElementById('running-indicator');
    dom.langSelect = document.getElementById('lang-select');
    dom.btnToggleAi = document.getElementById('btn-toggle-ai');
    dom.btnToggleConsole = document.getElementById('btn-toggle-console');
    dom.btnRun = document.getElementById('btn-run');
    dom.btnUndo = document.getElementById('btn-undo');
    dom.actionRun = document.getElementById('action-run');
    dom.mruMenu = document.getElementById('mru-menu');
    dom.aiSplitPane = document.getElementById('ai-split-pane');
    dom.aiResizer = document.getElementById('ai-resizer');
    dom.cmThemeLink = document.getElementById('cm-theme-link');
    dom.aboutVersion = document.getElementById('about-version');
    dom.aboutLicense = document.getElementById('about-license');

    // Preferences
    dom.prefUiTheme = document.getElementById('pref-ui-theme');
    dom.prefEditorTheme = document.getElementById('pref-editor-theme');
    dom.prefFontSize = document.getElementById('pref-font-size');
    dom.prefIndentSize = document.getElementById('pref-indent-size');
    dom.prefIndentTabs = document.getElementById('pref-indent-tabs');
    dom.prefSmartIndent = document.getElementById('pref-smart-indent');
    dom.prefLineNumbers = document.getElementById('pref-line-numbers');
    dom.prefLineWrapping = document.getElementById('pref-line-wrapping');
    dom.prefActiveLine = document.getElementById('pref-active-line');
    dom.prefMatchBrackets = document.getElementById('pref-match-brackets');
    dom.prefAutoCloseBrackets = document.getElementById('pref-auto-close-brackets');
    dom.prefCodeFolding = document.getElementById('pref-code-folding');
    dom.prefHighlightMatches = document.getElementById('pref-highlight-matches');
    dom.prefTrailingSpace = document.getElementById('pref-trailing-space');
    dom.prefSaveBackup = document.getElementById('pref-save-backup');
    dom.prefSingleUndo = document.getElementById('pref-single-undo');
    dom.prefLoadPath1 = document.getElementById('pref-load-path-1');
    dom.prefLoadPath2 = document.getElementById('pref-load-path-2');
  }

  function initCodeMirror() {
    CodeMirror.commands.autocomplete = function (cm) {
      CodeMirror.showHint(cm, CodeMirror.surubyHint);
    };

    const isMac = /Mac/i.test(navigator.platform);
    const mod = isMac ? 'Cmd' : 'Ctrl';

    const extraKeys = {
      'Tab': 'indentMore',
      'Shift-Tab': 'indentLess',
      'Alt-F': 'findPersistent',
      'Alt-G': 'jumpToLine'
    };
    extraKeys[mod + '-Space'] = 'autocomplete';
    extraKeys[mod + '-N'] = () => openNewTab();
    extraKeys[mod + '-O'] = () => openFile('dialog');
    extraKeys[mod + '-S'] = () => saveActiveTab(false);
    extraKeys['Shift-' + mod + '-S'] = () => saveActiveTab(true);
    extraKeys[mod + '-W'] = () => {
      const tab = getActiveTab();
      if (tab) closeTab(tab.id);
    };
    extraKeys[mod + '-P'] = () => printEditor();
    extraKeys[mod + '-R'] = () => runActiveCode();
    extraKeys[mod + '-U'] = () => callSketchup('undo');
    extraKeys[mod + '-L'] = () => callSketchup('exec_load');
    extraKeys[mod + '-F4'] = () => exitEditor();
    extraKeys[mod + '-Q'] = (cm) => cm.foldCode(cm.getCursor());

    state.editor = CodeMirror(dom.editorContainer, {
      mode: 'ruby',
      theme: 'eclipse',
      smartIndent: false,
      lineNumbers: true,
      lineWrapping: true,
      autofocus: true,
      styleActiveLine: true,
      matchBrackets: true,
      autoCloseBrackets: true,
      highlightSelectionMatches: { showToken: /\w/, annotateScrollbar: true },
      scrollbarStyle: 'simple',
      gutters: ['CodeMirror-linenumbers', 'CodeMirror-foldgutter'],
      foldGutter: {
        rangeFinder: new CodeMirror.fold.combine(CodeMirror.fold.brace, CodeMirror.fold.indent)
      },
      extraKeys: extraKeys
    });

    state.editor.on('change', () => {
      renderTabs();
      updateFileBadge();
      syncDirtyState();
    });

    state.editor.on('cursorActivity', updateCursorPos);

    state.editor.on('focus', () => {
      closeAllDropdowns();
    });
  }

  function wireEvents() {
    // Tab bar
    dom.btnNewTab.addEventListener('click', openNewTab);

    // File menu
    document.getElementById('action-new').addEventListener('click', (e) => {
      e.preventDefault();
      openNewTab();
      closeAllDropdowns();
    });
    document.getElementById('action-open').addEventListener('click', (e) => {
      e.preventDefault();
      openFile('dialog');
      closeAllDropdowns();
    });
    document.getElementById('action-open-recent').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.parentElement.classList.toggle('show');
    });
    document.getElementById('action-save').addEventListener('click', (e) => {
      e.preventDefault();
      saveActiveTab(false);
      closeAllDropdowns();
    });
    document.getElementById('action-save-as').addEventListener('click', (e) => {
      e.preventDefault();
      saveActiveTab(true);
      closeAllDropdowns();
    });
    document.getElementById('action-close-tab').addEventListener('click', (e) => {
      e.preventDefault();
      const tab = getActiveTab();
      if (tab) closeTab(tab.id);
      closeAllDropdowns();
    });
    document.getElementById('action-print').addEventListener('click', (e) => {
      e.preventDefault();
      closeAllDropdowns();
      printEditor();
    });
    document.getElementById('action-exit').addEventListener('click', (e) => {
      e.preventDefault();
      closeAllDropdowns();
      exitEditor();
    });

    // Edit menu
    document.getElementById('action-undo-edit').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.getDoc().undo();
      state.editor.focus();
    });
    document.getElementById('action-redo-edit').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.getDoc().redo();
      state.editor.focus();
    });
    document.getElementById('action-find').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.execCommand('find');
    });
    document.getElementById('action-find-next').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.execCommand('findNext');
    });
    document.getElementById('action-find-prev').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.execCommand('findPrev');
    });
    document.getElementById('action-replace').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.execCommand('replace');
    });
    document.getElementById('action-replace-all').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.execCommand('replaceAll');
    });
    document.getElementById('action-clear-search').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.execCommand('clearSearch');
    });
    document.getElementById('action-jump-line').addEventListener('click', (e) => {
      e.preventDefault();
      state.editor.execCommand('jumpToLine');
    });
    document.getElementById('action-edit-default').addEventListener('click', (e) => {
      e.preventDefault();
      openFile('default');
    });

    // Run menu & buttons
    dom.actionRun.addEventListener('click', (e) => {
      e.preventDefault();
      runActiveCode();
    });
    document.getElementById('action-su-undo').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('undo');
    });
    document.getElementById('action-run-file').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('exec_load');
    });
    dom.btnRun.addEventListener('click', runActiveCode);
    dom.btnUndo.addEventListener('click', () => callSketchup('undo'));

    // Selection menu
    document.getElementById('action-sel-props').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('sel_explore');
    });
    document.getElementById('action-sel-attrs').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('att_explore');
    });
    document.getElementById('action-sel-ids').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('insert_ref');
    });

    // Tools menu
    document.getElementById('action-ruby-console').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('show_console');
    });
    document.getElementById('action-plugin-folder').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('plugin_folder');
    });
    document.getElementById('action-toggle-console').addEventListener('click', (e) => {
      e.preventDefault();
      setConsoleOpen(!state.consoleOpen);
    });
    document.getElementById('action-toggle-ai').addEventListener('click', (e) => {
      e.preventDefault();
      setAiOpen(!state.aiOpen);
    });

    // Help menu & Support buttons
    document.getElementById('action-help').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('help');
    });
    document.getElementById('action-api-docs').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('api_docs');
    });
    document.getElementById('action-support').addEventListener('click', (e) => {
      e.preventDefault();
      callSketchup('support');
    });
    document.getElementById('btn-about-support').addEventListener('click', () => {
      callSketchup('support');
    });

    // Console controls
    dom.btnToggleConsole.addEventListener('click', () => {
      const next = !state.consoleOpen;
      setConsoleOpen(next);
      saveSetting('show_console', next);
    });
    document.getElementById('btn-close-console').addEventListener('click', () => {
      setConsoleOpen(false);
      saveSetting('show_console', false);
    });
    document.getElementById('btn-clear-console').addEventListener('click', clearResults);

    // AI split pane controls
    dom.btnToggleAi.addEventListener('click', () => setAiOpen(!state.aiOpen));
    document.getElementById('btn-close-ai').addEventListener('click', () => setAiOpen(false));

    // Language selector (per-tab)
    dom.langSelect.addEventListener('change', () => {
      const tab = getActiveTab();
      if (!tab) return;
      tab.mode = dom.langSelect.value;
      state.editor.setOption('mode', tab.mode);
      updateRunButtonState();
      state.editor.refresh();
    });

    // Preferences bindings
    dom.prefUiTheme.addEventListener('change', () => {
      const mode = dom.prefUiTheme.value;
      applyUiTheme(mode);
      saveSetting('ui_theme', mode);
    });

    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (dom.prefUiTheme.value === 'auto') applyUiTheme('auto');
    });

    dom.prefEditorTheme.addEventListener('change', () => {
      const theme = dom.prefEditorTheme.value;
      applyEditorTheme(theme);
      saveSetting('editor_theme', theme);
    });

    dom.prefFontSize.addEventListener('change', () => {
      const val = Math.max(8, Math.min(24, parseInt(dom.prefFontSize.value, 10) || 9));
      dom.prefFontSize.value = val;
      state.editor.getWrapperElement().style.fontSize = val + 'pt';
      state.editor.refresh();
      saveSetting('font_size', val);
    });

    dom.prefIndentSize.addEventListener('change', () => {
      const val = parseInt(dom.prefIndentSize.value, 10) || 2;
      state.editor.setOption('indentUnit', val);
      state.editor.setOption('tabSize', val);
      saveSetting('indent_size', val);
    });

    dom.prefIndentTabs.addEventListener('change', () => {
      const val = dom.prefIndentTabs.checked;
      state.editor.setOption('indentWithTabs', val);
      saveSetting('indent_with_tabs', val);
    });

    dom.prefSmartIndent.addEventListener('change', () => {
      const val = dom.prefSmartIndent.checked;
      state.editor.setOption('smartIndent', val);
      saveSetting('smart_indent', val);
    });

    dom.prefLineNumbers.addEventListener('change', () => {
      const val = dom.prefLineNumbers.checked;
      state.editor.setOption('lineNumbers', val);
      state.editor.refresh();
      saveSetting('line_numbers', val);
    });

    dom.prefLineWrapping.addEventListener('change', () => {
      const val = dom.prefLineWrapping.checked;
      state.editor.setOption('lineWrapping', val);
      state.editor.refresh();
      saveSetting('line_wrapping', val);
    });

    dom.prefActiveLine.addEventListener('change', () => {
      const val = dom.prefActiveLine.checked;
      state.editor.setOption('styleActiveLine', val);
      saveSetting('active_line', val);
    });

    dom.prefMatchBrackets.addEventListener('change', () => {
      const val = dom.prefMatchBrackets.checked;
      state.editor.setOption('matchBrackets', val);
      saveSetting('match_brackets', val);
    });

    dom.prefAutoCloseBrackets.addEventListener('change', () => {
      const val = dom.prefAutoCloseBrackets.checked;
      state.editor.setOption('autoCloseBrackets', val);
      saveSetting('auto_close_brackets', val);
    });

    dom.prefCodeFolding.addEventListener('change', () => {
      const val = dom.prefCodeFolding.checked;
      updateFoldGutter(val);
      saveSetting('code_folding', val);
    });

    dom.prefHighlightMatches.addEventListener('change', () => {
      const val = dom.prefHighlightMatches.checked;
      state.editor.setOption(
        'highlightSelectionMatches',
        val ? { showToken: /\w/, annotateScrollbar: true } : false
      );
      saveSetting('highlight_matches', val);
    });

    dom.prefTrailingSpace.addEventListener('change', () => {
      const val = dom.prefTrailingSpace.checked;
      state.editor.setOption('showTrailingSpace', val);
      saveSetting('trailing_space', val);
    });

    dom.prefSaveBackup.addEventListener('change', () => {
      saveSetting('save_backup', dom.prefSaveBackup.checked);
    });

    dom.prefSingleUndo.addEventListener('change', () => {
      saveSetting('single_undo', dom.prefSingleUndo.checked);
    });

    dom.prefLoadPath1.addEventListener('change', () => {
      saveSetting('load_path_1', dom.prefLoadPath1.value.trim());
    });

    dom.prefLoadPath2.addEventListener('change', () => {
      saveSetting('load_path_2', dom.prefLoadPath2.value.trim());
    });

    document.getElementById('btn-reset-settings').addEventListener('click', () => {
      callSketchup('reset_settings');
    });

    // Resize CodeMirror smoothly on window resize
    window.addEventListener('resize', () => {
      if (state.editor) state.editor.refresh();
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    cacheDom();
    initCodeMirror();
    wireEvents();
    setupResizers();
    callSketchup('init');
  });
})();
