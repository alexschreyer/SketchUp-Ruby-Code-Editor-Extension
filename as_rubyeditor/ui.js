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

  const AI_SYSTEM_PROMPT = [
    'You are an expert SketchUp Ruby API coding assistant integrated into the SketchUp Ruby Code Editor.',
    'Help the user generate, explain, debug, and refactor SketchUp Ruby scripts.',
    'Follow SketchUp Ruby API best practices:',
    '- Use Sketchup.active_model and model.active_entities unless root model.entities is specifically required.',
    '- Wrap model-mutating geometry operations in model.start_operation("...", true) and model.commit_operation.',
    '- Use Entities#add_* factory methods (e.g., add_face, add_edges, add_group) and populate empty groups via group.entities.',
    '- Never call exit or sleep; use UI.start_timer when delayed execution is needed.',
    '- Always format scripts and code snippets in fenced Markdown code blocks with a language tag (e.g., ```ruby).',
    '- Keep explanations clear, practical, and concise.'
  ].join('\n');

  const AI_CODE_MODES = {
    rb: 'ruby',
    ruby: 'ruby',
    js: 'javascript',
    javascript: 'javascript',
    json: 'javascript',
    html: 'htmlmixed',
    htm: 'htmlmixed',
    css: 'css',
    xml: 'xml',
    svg: 'xml',
    text: null,
    txt: null,
    plain: null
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
    aiWidth: 380,
    aiMessages: [],
    aiPendingUserContent: null,
    aiSnippetEditors: [],
    aiRequestCounter: 0,
    aiActiveRequestId: null,
    aiBusy: false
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
    updateAiContextLabel();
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
    updateAiContextLabel();
  }

  function updateCursorPos() {
    if (!state.editor) return;
    const cur = state.editor.getCursor();
    dom.cursorPos.textContent = 'Ln ' + (cur.line + 1) + ', Col ' + (cur.ch + 1);
    updateAiContextLabel();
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
  // Slide-in AI Helper Split Pane & BYOK Chat
  // =========================================================

  function setAiOpen(open) {
    state.aiOpen = Boolean(open);
    dom.aiSplitPane.classList.toggle('open', state.aiOpen);
    dom.aiSplitPane.style.width = state.aiOpen ? state.aiWidth + 'px' : '';
    dom.btnToggleAi.classList.toggle('active', state.aiOpen);
    window.setTimeout(() => {
      if (state.editor) state.editor.refresh();
      if (state.aiOpen) refreshAiSnippetEditors();
    }, 230);
  }

  function isValidHttpUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return false;
    try {
      const parsed = new URL(trimmed);
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
    } catch (_err) {
      return false;
    }
  }

  function getAiConfigStatus() {
    const url = String(state.settings.ai_api_url || '').trim();
    const key = String(state.settings.ai_api_key || '').trim();
    const model = String(state.settings.ai_model || '').trim();
    const missing = [];
    let invalidUrl = false;

    if (!url) {
      missing.push('API Endpoint URL');
    } else if (!isValidHttpUrl(url)) {
      invalidUrl = true;
      missing.push('Valid API Endpoint URL (must start with http:// or https://)');
    }
    if (!key) missing.push('API Key');
    if (!model) missing.push('Model Name');

    return {
      configured: missing.length === 0,
      missing: missing,
      invalidUrl: invalidUrl,
      url: url,
      key: key,
      model: model
    };
  }

  function updateAiContextLabel() {
    if (!dom.aiContextLabel) return;
    const tab = getActiveTab();
    if (!tab || !state.editor) {
      dom.aiContextLabel.textContent = 'Include active tab code';
      return;
    }

    if (state.editor.somethingSelected()) {
      const selLines = state.editor.getSelection().split(/\r?\n/).length;
      dom.aiContextLabel.textContent =
        'Include selection from ' + tab.name + ' (' + selLines + (selLines === 1 ? ' line)' : ' lines)');
    } else {
      dom.aiContextLabel.textContent = 'Include active tab (' + tab.name + ')';
    }
  }

  function updateAiConfigUi() {
    const cfg = getAiConfigStatus();

    // Update Preferences validation & badge
    if (dom.prefAiApiUrl) {
      dom.prefAiApiUrl.classList.toggle('is-invalid', cfg.invalidUrl);
    }
    if (dom.prefAiStatusBadge) {
      if (cfg.configured) {
        dom.prefAiStatusBadge.textContent = 'Configured';
        dom.prefAiStatusBadge.className = 'badge text-bg-success';
      } else if (cfg.invalidUrl) {
        dom.prefAiStatusBadge.textContent = 'Invalid URL';
        dom.prefAiStatusBadge.className = 'badge text-bg-danger';
      } else {
        dom.prefAiStatusBadge.textContent = 'Not configured';
        dom.prefAiStatusBadge.className = 'badge text-bg-warning';
      }
    }

    // Show/hide setup warning card in AI sidebar
    if (dom.aiConfigWarning) {
      dom.aiConfigWarning.classList.toggle('d-none', cfg.configured);
      if (!cfg.configured && dom.aiConfigMissingList) {
        dom.aiConfigMissingList.innerHTML = '';
        cfg.missing.forEach((item) => {
          const li = document.createElement('li');
          li.textContent = item;
          dom.aiConfigMissingList.appendChild(li);
        });
      }
    }

    const canInteract = cfg.configured && !state.aiBusy;
    if (dom.aiPromptInput) {
      dom.aiPromptInput.disabled = !cfg.configured || state.aiBusy;
      dom.aiPromptInput.placeholder = cfg.configured
        ? 'Ask for a SketchUp Ruby script or help with your code... (Enter to send, Shift+Enter for newline)'
        : 'Configure API Endpoint URL, API Key, and Model Name in Preferences to start...';
    }
    if (dom.btnAiSend) {
      dom.btnAiSend.disabled = !canInteract;
      dom.btnAiSend.title = cfg.configured
        ? 'Send prompt to AI (Enter)'
        : 'Configure AI settings in Preferences first';
    }
    if (dom.btnAiExplain) {
      dom.btnAiExplain.disabled = !canInteract;
    }
    if (dom.btnAiRefactor) {
      dom.btnAiRefactor.disabled = !canInteract;
    }
    if (dom.btnAiCancel) {
      dom.btnAiCancel.classList.toggle('d-none', !state.aiBusy);
    }

    if (dom.aiStatusText) {
      if (state.aiBusy) {
        dom.aiStatusText.textContent = 'Waiting for ' + cfg.model + '...';
      } else if (cfg.configured) {
        dom.aiStatusText.textContent = 'Model: ' + cfg.model;
        dom.aiStatusText.title = cfg.url + ' (' + cfg.model + ')';
      } else {
        dom.aiStatusText.textContent = 'Setup required in Preferences';
        dom.aiStatusText.title = 'Missing: ' + cfg.missing.join(', ');
      }
    }

    renderAiEmptyStateIfNeeded();
  }

  function renderAiEmptyStateIfNeeded() {
    if (!dom.aiMessages) return;
    const hasConversation = dom.aiMessages.querySelector('.ai-msg, .ai-thinking');
    const existingWelcome = dom.aiMessages.querySelector('.ai-welcome-card');
    const cfg = getAiConfigStatus();

    if (hasConversation) {
      if (existingWelcome) existingWelcome.remove();
      return;
    }

    if (!cfg.configured) {
      if (existingWelcome) existingWelcome.remove();
      return;
    }

    if (!existingWelcome) {
      const card = document.createElement('div');
      card.className = 'card border-secondary-subtle ai-welcome-card';
      card.innerHTML =
        '<div class="card-body p-3">' +
          '<h6 class="card-title mb-2">Ready to Assist</h6>' +
          '<p class="card-text small text-body-secondary mb-2">' +
            'Ask a question below or use the quick actions to work with your SketchUp Ruby code:' +
          '</p>' +
          '<ul class="small text-body-secondary mb-0 ps-3">' +
            '<li>Generate SketchUp Ruby scripts from prompts</li>' +
            '<li>Explain or refactor code in the active tab</li>' +
            '<li>Insert generated snippets directly at the cursor</li>' +
          '</ul>' +
        '</div>';
      dom.aiMessages.appendChild(card);
    }
  }

  function openAiSettings() {
    if (!dom.preferencesOffcanvas) return;
    const offcanvas = bootstrap.Offcanvas.getOrCreateInstance(dom.preferencesOffcanvas);
    offcanvas.show();

    window.setTimeout(() => {
      if (dom.prefAiSection) {
        dom.prefAiSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      if (dom.prefAiApiUrl && (!dom.prefAiApiUrl.value.trim() || !isValidHttpUrl(dom.prefAiApiUrl.value))) {
        dom.prefAiApiUrl.focus();
      } else if (dom.prefAiApiKey && !dom.prefAiApiKey.value.trim()) {
        dom.prefAiApiKey.focus();
      } else if (dom.prefAiModel && !dom.prefAiModel.value.trim()) {
        dom.prefAiModel.focus();
      }
    }, 220);
  }

  function refreshAiSnippetEditors() {
    state.aiSnippetEditors.forEach((cm) => {
      try {
        cm.refresh();
      } catch (_err) {
        // Ignore detached editor instances
      }
    });
  }

  function updateAiSnippetEditorsTheme(theme) {
    state.aiSnippetEditors.forEach((cm) => {
      try {
        cm.setOption('theme', theme);
      } catch (_err) {
        // Ignore detached editor instances
      }
    });
  }

  function updateAiSnippetEditorsFontSize(fontSize) {
    state.aiSnippetEditors.forEach((cm) => {
      try {
        cm.getWrapperElement().style.fontSize = fontSize + 'pt';
        cm.refresh();
      } catch (_err) {
        // Ignore detached editor instances
      }
    });
  }

  function scrollAiToBottom() {
    if (dom.aiPaneBody) {
      dom.aiPaneBody.scrollTop = dom.aiPaneBody.scrollHeight;
    }
  }

  function insertSnippetAtCursor(code) {
    if (!state.editor) return;
    state.editor.replaceSelection(code || '');
    state.editor.focus();
  }

  function replaceEditorWithSnippet(code) {
    if (!state.editor) return;
    const doc = state.editor.getDoc();
    if (state.editor.somethingSelected()) {
      doc.replaceSelection(code || '');
    } else {
      const lastLine = doc.lastLine();
      const lastCh = doc.getLine(lastLine).length;
      doc.replaceRange(code || '', { line: 0, ch: 0 }, { line: lastLine, ch: lastCh });
    }
    state.editor.focus();
  }

  function copyTextToClipboard(text, onSuccess) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(
        () => { if (onSuccess) onSuccess(); },
        () => fallbackCopyText(text, onSuccess)
      );
    } else {
      fallbackCopyText(text, onSuccess);
    }
  }

  function fallbackCopyText(text, onSuccess) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      if (onSuccess) onSuccess();
    } catch (_err) {
      // Clipboard unavailable
    } finally {
      document.body.removeChild(ta);
    }
  }

  function flashButtonLabel(btn, tempHtml) {
    const origHtml = btn.innerHTML;
    btn.innerHTML = tempHtml;
    btn.disabled = true;
    window.setTimeout(() => {
      btn.innerHTML = origHtml;
      btn.disabled = false;
    }, 1200);
  }

  function renderInlineMarkdown(text) {
    const frag = document.createDocumentFragment();
    const tokenRegex = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
    let lastIdx = 0;
    let match;

    while ((match = tokenRegex.exec(text)) !== null) {
      if (match.index > lastIdx) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
      }
      const token = match[0];
      if (token.startsWith('`') && token.endsWith('`')) {
        const codeEl = document.createElement('code');
        codeEl.textContent = token.slice(1, -1);
        frag.appendChild(codeEl);
      } else if (token.startsWith('**') && token.endsWith('**')) {
        const strongEl = document.createElement('strong');
        strongEl.textContent = token.slice(2, -2);
        frag.appendChild(strongEl);
      } else if (token.startsWith('*') && token.endsWith('*')) {
        const emEl = document.createElement('em');
        emEl.textContent = token.slice(1, -1);
        frag.appendChild(emEl);
      }
      lastIdx = tokenRegex.lastIndex;
    }

    if (lastIdx < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastIdx)));
    }
    return frag;
  }

  function renderMarkdownTextBlock(container, text) {
    const trimmed = text.trim();
    if (!trimmed) return;

    const wrapper = document.createElement('div');
    wrapper.className = 'ai-msg-text';

    const lines = trimmed.split(/\r?\n/);
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i += 1;
        continue;
      }

      // Headings (# .. ######)
      const headingMatch = line.match(/^#{1,6}\s+(.*)$/);
      if (headingMatch) {
        const h = document.createElement('h6');
        h.appendChild(renderInlineMarkdown(headingMatch[1].trim()));
        wrapper.appendChild(h);
        i += 1;
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const ul = document.createElement('ul');
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          const li = document.createElement('li');
          li.appendChild(renderInlineMarkdown(lines[i].replace(/^\s*[-*+]\s+/, '')));
          ul.appendChild(li);
          i += 1;
        }
        wrapper.appendChild(ul);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = document.createElement('ol');
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = document.createElement('li');
          li.appendChild(renderInlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, '')));
          ol.appendChild(li);
          i += 1;
        }
        wrapper.appendChild(ol);
        continue;
      }

      // Paragraph (accumulate consecutive plain lines)
      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^#{1,6}\s+/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }

      const p = document.createElement('p');
      paraLines.forEach((pLine, idx) => {
        if (idx > 0) p.appendChild(document.createElement('br'));
        p.appendChild(renderInlineMarkdown(pLine));
      });
      wrapper.appendChild(p);
    }

    container.appendChild(wrapper);
  }

  function createCodeMirrorSnippetCard(codeText, rawLang) {
    const langKey = String(rawLang || '').trim().toLowerCase();
    const displayLang = langKey || 'ruby';
    const cmMode = Object.prototype.hasOwnProperty.call(AI_CODE_MODES, langKey)
      ? AI_CODE_MODES[langKey]
      : (langKey ? null : 'ruby');
    const cleanCode = codeText.replace(/\n$/, '');

    const card = document.createElement('div');
    card.className = 'ai-code-card';

    const header = document.createElement('div');
    header.className = 'ai-code-card-header';

    const langSpan = document.createElement('span');
    langSpan.className = 'ai-code-lang';
    langSpan.textContent = displayLang;
    header.appendChild(langSpan);

    const actions = document.createElement('div');
    actions.className = 'ai-code-actions';

    const btnInsert = document.createElement('button');
    btnInsert.type = 'button';
    btnInsert.className = 'btn btn-primary btn-sm';
    btnInsert.title = 'Insert snippet at cursor in active tab';
    btnInsert.innerHTML = '<i class="bi bi-box-arrow-in-left me-1"></i>Insert';
    btnInsert.addEventListener('click', () => {
      insertSnippetAtCursor(cleanCode);
      flashButtonLabel(btnInsert, '<i class="bi bi-check-lg me-1"></i>Inserted');
    });
    actions.appendChild(btnInsert);

    const btnReplace = document.createElement('button');
    btnReplace.type = 'button';
    btnReplace.className = 'btn btn-outline-secondary btn-sm';
    btnReplace.title = 'Replace active tab (or current selection) with this snippet';
    btnReplace.innerHTML = '<i class="bi bi-arrow-repeat me-1"></i>Replace';
    btnReplace.addEventListener('click', () => {
      replaceEditorWithSnippet(cleanCode);
      flashButtonLabel(btnReplace, '<i class="bi bi-check-lg me-1"></i>Replaced');
    });
    actions.appendChild(btnReplace);

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.className = 'btn btn-outline-secondary btn-sm';
    btnCopy.title = 'Copy snippet to clipboard';
    btnCopy.innerHTML = '<i class="bi bi-clipboard"></i>';
    btnCopy.addEventListener('click', () => {
      copyTextToClipboard(cleanCode, () => {
        flashButtonLabel(btnCopy, '<i class="bi bi-check-lg"></i>');
      });
    });
    actions.appendChild(btnCopy);

    header.appendChild(actions);
    card.appendChild(header);

    const editorHost = document.createElement('div');
    editorHost.className = 'ai-code-editor';
    card.appendChild(editorHost);

    const currentTheme = state.settings.editor_theme || 'eclipse';
    const fontSize = parseInt(state.settings.font_size, 10) || 9;

    const cm = CodeMirror(editorHost, {
      value: cleanCode,
      mode: cmMode,
      theme: currentTheme,
      readOnly: true,
      lineNumbers: true,
      lineWrapping: true,
      viewportMargin: Infinity,
      scrollbarStyle: 'native'
    });
    cm.getWrapperElement().style.fontSize = fontSize + 'pt';
    state.aiSnippetEditors.push(cm);

    window.requestAnimationFrame(() => cm.refresh());

    return card;
  }

  function appendAiMessage(role, content) {
    const welcome = dom.aiMessages.querySelector('.ai-welcome-card');
    if (welcome) welcome.remove();

    const msgEl = document.createElement('div');
    msgEl.className = 'ai-msg ai-msg-' + role;

    const roleEl = document.createElement('div');
    roleEl.className = 'ai-msg-role';
    if (role === 'user') {
      roleEl.innerHTML = '<i class="bi bi-person-fill"></i><span>You</span>';
    } else if (role === 'assistant') {
      roleEl.innerHTML = '<i class="bi bi-stars text-primary"></i><span>AI Helper</span>';
    } else {
      roleEl.innerHTML = '<i class="bi bi-exclamation-circle-fill"></i><span>Error</span>';
    }
    msgEl.appendChild(roleEl);

    if (role === 'user') {
      const textEl = document.createElement('div');
      textEl.className = 'ai-msg-text';
      const p = document.createElement('p');
      p.style.whiteSpace = 'pre-wrap';
      p.textContent = content;
      textEl.appendChild(p);
      msgEl.appendChild(textEl);
    } else if (role === 'assistant') {
      const fenceRegex = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
      let lastIdx = 0;
      let match;

      while ((match = fenceRegex.exec(content)) !== null) {
        if (match.index > lastIdx) {
          renderMarkdownTextBlock(msgEl, content.slice(lastIdx, match.index));
        }
        msgEl.appendChild(createCodeMirrorSnippetCard(match[2], match[1]));
        lastIdx = fenceRegex.lastIndex;
      }

      if (lastIdx < content.length) {
        const tail = content.slice(lastIdx);
        // Handle unclosed trailing fence gracefully
        const unclosedMatch = tail.match(/^([\s\S]*?)```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]+)$/);
        if (unclosedMatch) {
          renderMarkdownTextBlock(msgEl, unclosedMatch[1]);
          msgEl.appendChild(createCodeMirrorSnippetCard(unclosedMatch[3], unclosedMatch[2]));
        } else {
          renderMarkdownTextBlock(msgEl, tail);
        }
      }
    } else {
      const errText = document.createElement('div');
      errText.className = 'small';
      errText.textContent = content;
      msgEl.appendChild(errText);
    }

    dom.aiMessages.appendChild(msgEl);
    scrollAiToBottom();
  }

  function showAiThinking() {
    removeAiThinking();
    const div = document.createElement('div');
    div.className = 'ai-thinking small';
    div.id = 'ai-thinking-indicator';
    div.innerHTML =
      '<span class="spinner-border spinner-border-sm text-primary" role="status" aria-hidden="true"></span>' +
      '<span>Thinking...</span>';
    dom.aiMessages.appendChild(div);
    scrollAiToBottom();
  }

  function removeAiThinking() {
    const existing = document.getElementById('ai-thinking-indicator');
    if (existing) existing.remove();
  }

  function clearAiChat() {
    if (state.aiBusy) cancelAiRequest();
    state.aiMessages = [];
    state.aiPendingUserContent = null;
    state.aiSnippetEditors = [];
    dom.aiMessages.innerHTML = '';
    renderAiEmptyStateIfNeeded();
  }

  function buildActiveTabContextBlock() {
    const tab = getActiveTab();
    if (!tab || !state.editor) return '';

    const hasSel = state.editor.somethingSelected();
    const code = hasSel ? state.editor.getSelection() : tab.doc.getValue();
    if (!code || !code.trim()) return '';

    const langTag = tab.mode === 'none' ? '' : (tab.mode === 'htmlmixed' ? 'html' : tab.mode);
    const label = hasSel
      ? 'Selected code from active tab (' + tab.name + '):'
      : 'Full code of active tab (' + tab.name + '):';

    return label + '\n```' + langTag + '\n' + code + '\n```';
  }

  function sendAiPrompt(displayPrompt, options) {
    const opts = options || {};
    const cfg = getAiConfigStatus();
    if (!cfg.configured) {
      updateAiConfigUi();
      return;
    }
    if (state.aiBusy) return;

    const cleanPrompt = String(displayPrompt || '').trim();
    if (!cleanPrompt) return;

    let apiContent = opts.apiPrompt || cleanPrompt;
    const includeCtx = opts.forceContext || (dom.aiIncludeContext && dom.aiIncludeContext.checked);
    if (includeCtx) {
      const ctxBlock = buildActiveTabContextBlock();
      if (ctxBlock) {
        apiContent = apiContent + '\n\n' + ctxBlock;
      }
    }

    appendAiMessage('user', cleanPrompt);
    showAiThinking();

    state.aiRequestCounter += 1;
    const requestId = 'ai-' + state.aiRequestCounter;
    state.aiActiveRequestId = requestId;
    state.aiPendingUserContent = apiContent;
    state.aiBusy = true;
    updateAiConfigUi();

    const recentHistory = state.aiMessages.slice(-16);
    const messagesPayload = [
      { role: 'system', content: AI_SYSTEM_PROMPT },
      ...recentHistory,
      { role: 'user', content: apiContent }
    ];

    // Ensure any freshly typed AI settings are persisted before Ruby reads them
    saveSetting('ai_api_url', cfg.url);
    saveSetting('ai_api_key', cfg.key);
    saveSetting('ai_model', cfg.model);

    callSketchup('ai_chat', requestId, JSON.stringify(messagesPayload));
  }

  function handleAiSendFromInput() {
    if (!dom.aiPromptInput) return;
    const text = dom.aiPromptInput.value.trim();
    if (!text) return;
    dom.aiPromptInput.value = '';
    sendAiPrompt(text);
  }

  function handleAiQuickAction(kind) {
    const cfg = getAiConfigStatus();
    if (!cfg.configured) {
      updateAiConfigUi();
      return;
    }

    const tab = getActiveTab();
    if (!tab || !state.editor) return;

    const hasSel = state.editor.somethingSelected();
    const code = hasSel ? state.editor.getSelection() : tab.doc.getValue();
    if (!code || !code.trim()) {
      appendAiMessage('error', 'The active tab is empty. Add or open some code before running this action.');
      return;
    }

    const scopeLabel = hasSel ? 'the selected code in ' + tab.name : tab.name;

    if (kind === 'explain') {
      sendAiPrompt('Explain ' + scopeLabel, {
        forceContext: true,
        apiPrompt:
          'Explain what this SketchUp Ruby code does step by step, including any SketchUp API details and potential issues or edge cases.'
      });
    } else if (kind === 'refactor') {
      sendAiPrompt('Refactor ' + scopeLabel, {
        forceContext: true,
        apiPrompt:
          'Refactor and improve this SketchUp Ruby code for clarity, safety, and SketchUp Ruby API best practices (such as proper undo operations and active_entities usage). Return the complete refactored code in a ```ruby code block and briefly summarize the improvements.'
      });
    }
  }

  function cancelAiRequest() {
    if (!state.aiBusy) return;
    state.aiActiveRequestId = null;
    state.aiPendingUserContent = null;
    state.aiBusy = false;
    removeAiThinking();
    callSketchup('ai_cancel');
    updateAiConfigUi();
    appendAiMessage('error', 'Request cancelled.');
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
    updateAiSnippetEditorsTheme(chosen);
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

    dom.prefAiApiUrl.value = settings.ai_api_url || '';
    dom.prefAiApiKey.value = settings.ai_api_key || '';
    dom.prefAiModel.value = settings.ai_model || '';

    setConsoleOpen(settings.show_console !== false);
    updateAiSnippetEditorsFontSize(fontSize);
    updateAiConfigUi();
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
        refreshAiSnippetEditors();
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

  window.rceAiResponse = function (payload) {
    if (!payload || payload.requestId !== state.aiActiveRequestId) return;

    const pendingUser = state.aiPendingUserContent;
    state.aiActiveRequestId = null;
    state.aiPendingUserContent = null;
    state.aiBusy = false;
    removeAiThinking();
    updateAiConfigUi();

    if (payload.ok && payload.content) {
      if (pendingUser) {
        state.aiMessages.push({ role: 'user', content: pendingUser });
      }
      state.aiMessages.push({ role: 'assistant', content: payload.content });
      appendAiMessage('assistant', payload.content);
    } else {
      appendAiMessage('error', payload.error || 'Unknown error from AI API.');
    }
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
    dom.aiPaneBody = document.getElementById('ai-pane-body');
    dom.aiConfigWarning = document.getElementById('ai-config-warning');
    dom.aiConfigMissingList = document.getElementById('ai-config-missing-list');
    dom.aiMessages = document.getElementById('ai-messages');
    dom.aiPromptInput = document.getElementById('ai-prompt-input');
    dom.aiIncludeContext = document.getElementById('ai-include-context');
    dom.aiContextLabel = document.getElementById('ai-context-label');
    dom.aiStatusText = document.getElementById('ai-status-text');
    dom.btnAiSend = document.getElementById('btn-ai-send');
    dom.btnAiCancel = document.getElementById('btn-ai-cancel');
    dom.btnAiExplain = document.getElementById('btn-ai-explain');
    dom.btnAiRefactor = document.getElementById('btn-ai-refactor');
    dom.btnAiClear = document.getElementById('btn-ai-clear');
    dom.btnAiSettings = document.getElementById('btn-ai-settings');
    dom.btnAiOpenSettings = document.getElementById('btn-ai-open-settings');
    dom.cmThemeLink = document.getElementById('cm-theme-link');
    dom.aboutVersion = document.getElementById('about-version');
    dom.aboutLicense = document.getElementById('about-license');

    // Preferences
    dom.preferencesOffcanvas = document.getElementById('preferences-offcanvas');
    dom.prefAiSection = document.getElementById('pref-ai-section');
    dom.prefAiStatusBadge = document.getElementById('pref-ai-status-badge');
    dom.prefAiApiUrl = document.getElementById('pref-ai-api-url');
    dom.prefAiApiKey = document.getElementById('pref-ai-api-key');
    dom.prefAiModel = document.getElementById('pref-ai-model');
    dom.btnToggleAiKey = document.getElementById('btn-toggle-ai-key');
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
      scrollbarStyle: 'native',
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
    dom.btnAiClear.addEventListener('click', clearAiChat);
    dom.btnAiSettings.addEventListener('click', openAiSettings);
    dom.btnAiOpenSettings.addEventListener('click', openAiSettings);
    dom.btnAiSend.addEventListener('click', handleAiSendFromInput);
    dom.btnAiCancel.addEventListener('click', cancelAiRequest);
    dom.btnAiExplain.addEventListener('click', () => handleAiQuickAction('explain'));
    dom.btnAiRefactor.addEventListener('click', () => handleAiQuickAction('refactor'));

    dom.aiPromptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleAiSendFromInput();
      }
    });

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
      updateAiSnippetEditorsFontSize(val);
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

    // AI BYOK settings bindings (update live on input & persist on change)
    function syncAiSettingField(key, inputEl) {
      const val = inputEl.value.trim();
      state.settings[key] = val;
      updateAiConfigUi();
      saveSetting(key, val);
    }

    dom.prefAiApiUrl.addEventListener('input', () => {
      state.settings.ai_api_url = dom.prefAiApiUrl.value.trim();
      updateAiConfigUi();
    });
    dom.prefAiApiUrl.addEventListener('change', () => {
      syncAiSettingField('ai_api_url', dom.prefAiApiUrl);
    });

    dom.prefAiApiKey.addEventListener('input', () => {
      state.settings.ai_api_key = dom.prefAiApiKey.value.trim();
      updateAiConfigUi();
    });
    dom.prefAiApiKey.addEventListener('change', () => {
      syncAiSettingField('ai_api_key', dom.prefAiApiKey);
    });

    dom.prefAiModel.addEventListener('input', () => {
      state.settings.ai_model = dom.prefAiModel.value.trim();
      updateAiConfigUi();
    });
    dom.prefAiModel.addEventListener('change', () => {
      syncAiSettingField('ai_model', dom.prefAiModel);
    });

    dom.btnToggleAiKey.addEventListener('click', () => {
      const isPassword = dom.prefAiApiKey.type === 'password';
      dom.prefAiApiKey.type = isPassword ? 'text' : 'password';
      dom.btnToggleAiKey.innerHTML = isPassword
        ? '<i class="bi bi-eye-slash"></i>'
        : '<i class="bi bi-eye"></i>';
    });

    document.getElementById('btn-reset-settings').addEventListener('click', () => {
      callSketchup('reset_settings');
    });

    // Resize CodeMirror smoothly on window resize
    window.addEventListener('resize', () => {
      if (state.editor) state.editor.refresh();
      if (state.aiOpen) refreshAiSnippetEditors();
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
