// Shared mock interactions: tabs, command palette, feedback overlay, copy buttons, small toasts.
(function () {
  const page = location.pathname.split('/').pop() || 'index.html';
  const storageKey = 'hwb-mock-feedback-v1';
  let feedback = [];
  let direction = '';
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
    feedback = Array.isArray(saved.comments) ? saved.comments : [];
    direction = typeof saved.direction === 'string' ? saved.direction : '';
  } catch {}
  const persist = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ comments: feedback, direction }));
    } catch {}
  };
  const toast = (text) => {
    let t = document.querySelector('.toast');
    if (!t) {
      t = document.createElement('div');
      t.className = 'toast';
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 1600);
  };

  // ---- tabs ----
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (!tab) return;
    const group = tab.closest('[data-tabs]');
    if (!group) return;
    const name = tab.getAttribute('data-tab');
    group.querySelectorAll('[data-tab]').forEach((b) => {
      const on = b === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    const root = group.parentElement || document;
    root.querySelectorAll('[data-panel]').forEach((p) => {
      p.hidden = p.getAttribute('data-panel') !== name;
    });
  });

  // cross-tab links inside a page (e.g. inspector → bench operate)
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-goto-tab]');
    if (!go) return;
    const value = go.getAttribute('data-goto-tab');
    const group = go.closest('[data-tabs]') || document.querySelector('[data-tabs]');
    if (!group) return;
    const btn = group.querySelector(`[data-tab="${value}"]`);
    if (!btn) return;
    btn.click();
    group.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // ---- copy buttons ----
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    const text = btn.getAttribute('data-copy') || '';
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied to clipboard');
    } catch {
      toast('Copy blocked — select the text manually');
    }
  });

  // ---- mock action toast ----
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-toast]');
    if (!el) return;
    toast(el.getAttribute('data-toast'));
  });

  // ---- direction picker ----
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-direction]');
    if (!btn) return;
    const dir = btn.getAttribute('data-pick-direction');
    document.querySelectorAll('[data-pick-direction]').forEach((b) => b.classList.toggle('on', b === btn));
    document.getElementById('picked-direction')?.replaceChildren(document.createTextNode(dir));
    direction = dir;
    persist();
  });

  // ---- command palette ----
  const commands = [
    { label: 'Projects', sub: 'all hardware projects', href: 'projects.html', group: 'Navigate' },
    { label: 'Project home', sub: 'demo-pedal', href: 'project-home.html', group: 'Project' },
    { label: 'Spec & decisions', sub: 'specs · decisions · comments', href: 'spec.html', group: 'Project' },
    { label: 'BOM & orders', sub: 'rev D', href: 'bom.html', group: 'Project' },
    { label: 'Schematic / EDA', sub: 'EasyEDA Pro MCP handoff', href: 'schematic.html', group: 'Project' },
    { label: 'Bredbord & bench', sub: 'real 3D desk · verify / operate', href: 'bredbord.html', group: 'Project' },
    { label: 'PCB & fab', sub: 'JLC export', href: 'pcb.html', group: 'Project' },
    { label: 'History', sub: 'stage timeline · cold resume', href: 'history.html', group: 'Cross-cutting' },
    { label: 'Artifacts', sub: 'files · docs · datasheets', href: 'artifacts.html', group: 'Cross-cutting' },
    { label: 'New project', sub: 'directory + scaffold', href: 'kickoff.html', group: 'Cross-cutting' },
    { label: 'Design brief', sub: 'validated direction v2', href: 'index.html', group: 'Design lab' },
  ];
  let palette = null;
  const closePalette = () => {
    palette?.remove();
    palette = null;
  };
  const paletteEnabled = page !== 'projects.html' && !document.body.hasAttribute('data-no-palette');
  const openPalette = () => {
    if (!paletteEnabled || palette) return;
    palette = document.createElement('div');
    palette.className = 'palette-backdrop';
    palette.innerHTML =
      '<div class="palette" role="dialog" aria-label="Command palette">' +
      '<input type="search" placeholder="Jump to page or action…" aria-label="Search commands" />' +
      '<div class="palette-list"></div></div>';
    document.body.appendChild(palette);
    const input = palette.querySelector('input');
    const list = palette.querySelector('.palette-list');
    const render = () => {
      const q = input.value.trim().toLowerCase();
      const items = commands.filter((c) => !q || (c.label + ' ' + c.sub + ' ' + c.group).toLowerCase().includes(q));
      list.replaceChildren();
      if (!items.length) {
        const d = document.createElement('div');
        d.className = 'palette-item';
        d.textContent = 'No matching page';
        list.appendChild(d);
        return;
      }
      for (const c of items) {
        const a = document.createElement('a');
        a.className = 'palette-item';
        a.href = c.href;
        a.innerHTML = `<span>${c.label}</span><span class="p-sub">${c.group} · ${c.sub}</span>`;
        list.appendChild(a);
      }
    };
    render();
    input.addEventListener('input', render);
    input.focus();
    palette.addEventListener('click', (e) => {
      if (e.target === palette) closePalette();
    });
  };
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-palette]')) {
      e.preventDefault();
      openPalette();
    }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && paletteEnabled) {
      e.preventDefault();
      if (palette) closePalette();
      else openPalette();
    }
    if (e.key === 'Escape') closePalette();
  });

  // ---- docs collaboration prototype: editable + lock/unlock ----
  document.addEventListener('click', (e) => {
    const lock = e.target.closest('[data-doc-lock]');
    if (lock) {
      const wrap = lock.closest('[data-doc]');
      const body = wrap?.querySelector('[data-doc-body]');
      const state = wrap?.querySelector('[data-doc-state]');
      if (!body || !wrap) return;
      const nowLocked = body.getAttribute('contenteditable') !== 'false';
      body.setAttribute('contenteditable', nowLocked ? 'false' : 'true');
      lock.textContent = nowLocked ? 'Unfreeze to edit' : 'Freeze for agents';
      lock.setAttribute('aria-pressed', String(nowLocked));
      wrap.classList.toggle('is-locked', nowLocked);
      if (state) {
        state.className = `doc-state ${nowLocked ? 'frozen' : 'edited'}`;
        state.textContent = nowLocked ? 'Frozen' : 'Edited';
      }
      toast(nowLocked ? 'Document frozen — agents read it as frozen until unfrozen' : 'Document unfrozen — edits mark it Edited');
    }
    const add = e.target.closest('[data-comment-add]');
    if (add) {
      const wrap = add.closest('[data-doc]');
      const input = wrap?.querySelector('[data-comment-input]');
      const list = wrap?.querySelector('[data-comment-list]');
      if (!input || !list) return;
      const text = input.value.trim();
      if (!text) return;
      const item = document.createElement('div');
      item.className = 'comment';
      item.innerHTML = '<span class="c-avatar">H</span><div><div class="c-head"><strong>Human</strong><span>just now</span><span class="mut small">edited</span></div><div class="c-body"></div></div>';
      item.querySelector('.c-body').textContent = text;
      list.appendChild(item);
      input.value = '';
      toast('Comment added — visible to agents on next read');
    }
  });
  document.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-variant-select]');
    if (sel) toast(`Global variant scope → ${sel.value} (applies to every page)`);
  });


  // ---- artifacts: search / stage filter / sort ----
  const artifactList = document.querySelector('[data-artifact-list]');
  if (artifactList) {
    const rows = [...artifactList.querySelectorAll('.file-item')];
    const search = document.querySelector('[data-artifact-search]');
    const filter = document.querySelector('[data-artifact-filter]');
    const sort = document.querySelector('[data-artifact-sort]');
    const count = document.querySelector('[data-artifact-count]');
    const empty = artifactList.querySelector('[data-artifact-empty]');
    const apply = () => {
      const q = (search?.value || '').trim().toLowerCase();
      const stage = filter?.value || 'all';
      const mode = sort?.value || 'updated';
      const visible = rows.filter((row) => {
        const hay = `${row.dataset.name || ''} ${row.dataset.meta || ''} ${row.dataset.kind || ''} ${row.dataset.stage || ''} ${row.textContent || ''}`.toLowerCase();
        const matchQ = !q || hay.includes(q);
        const matchS = stage === 'all' || row.dataset.stage === stage;
        return matchQ && matchS;
      });
      visible.sort((a, b) => {
        if (mode === 'name') return (a.dataset.name || '').localeCompare(b.dataset.name || '');
        if (mode === 'kind') return (a.dataset.kind || '').localeCompare(b.dataset.kind || '') || (a.dataset.name || '').localeCompare(b.dataset.name || '');
        return (b.dataset.updated || '').localeCompare(a.dataset.updated || '');
      });
      const keep = new Set(visible);
      for (const row of rows) row.hidden = !keep.has(row);
      for (const row of visible) artifactList.insertBefore(row, empty || null);
      if (count) count.textContent = visible.length === rows.length ? `${rows.length} files` : `${visible.length} of ${rows.length} files`;
      if (empty) empty.hidden = visible.length !== 0;
    };
    search?.addEventListener('input', apply);
    filter?.addEventListener('change', apply);
    sort?.addEventListener('change', apply);
    apply();
  }

  // ---- Bredbord v3 guided desk prototype ----
  const guide = document.querySelector('[data-guide]');
  if (guide) {
    const frame = document.querySelector('.real-desk-frame');
    const cleanEmbed = () => {
      try {
        const d = frame?.contentDocument;
        if (!d || !d.head || d.getElementById('mock-embed-clean')) return;
        const st = d.createElement('style');
        st.id = 'mock-embed-clean';
        st.textContent = '#home,#proj-ctx,#docs-drawer,#bench-panel,[data-workspaces],[data-circuit-library]{display:none!important}';
        d.head.appendChild(st);
      } catch {}
    };
    if (frame) {
      frame.addEventListener('load', cleanEmbed);
      if (frame.contentDocument?.readyState === 'complete') cleanEmbed();
      setTimeout(cleanEmbed, 700);
      setTimeout(cleanEmbed, 1600);
    }

    const SPOT_COORDS = {
      U2: { x: 40, y: 62, label: 'U2 · PT2399' },
      U1: { x: 19, y: 62, label: 'U1 · input buffer' },
      U4: { x: 48, y: 62, label: 'U4 · right output buffer' },
      U5: { x: 27, y: 67, label: 'U5 · 5V regulator' },
      RV1: { x: 28, y: 73, label: 'RV1 · delay pot' },
      RV2: { x: 38, y: 72, label: 'RV2 · feedback pot' },
      J1: { x: 20, y: 43, label: 'J1 · input jack' },
      J2: { x: 54, y: 37, label: 'J2 · right output jack' },
      J3: { x: 44, y: 37, label: 'J3 · left output jack' },
      GND: { x: 12, y: 77, label: 'GND · ground rail' },
    };
    const spotA = guide.parentElement.querySelector('[data-desk-spot="a"]');
    const spotB = guide.parentElement.querySelector('[data-desk-spot="b"]');
    const hudText = guide.parentElement.querySelector('[data-desk-target-text]');
    const applySpots = (items) => {
      const setSpot = (el, item) => {
        if (!el) return;
        const coord = item ? SPOT_COORDS[item.key] : null;
        if (!coord) { el.hidden = true; return; }
        el.hidden = false;
        el.className = `desk-spot ${item.cls || 'solo'}`;
        el.style.left = `${coord.x}%`;
        el.style.top = `${coord.y}%`;
        el.querySelector('.spot-label').textContent = item.label || coord.label;
      };
      setSpot(spotA, items[0] || null);
      setSpot(spotB, items[1] || null);
      if (hudText) hudText.textContent = items.length ? (items[0].hud || items.map((i) => i.label || SPOT_COORDS[i.key]?.label).join(' ↔ ')) : 'No desk focus';
    };

    const COMPONENTS = {
      U2: { title: 'U2 · PT2399', chip: 'PT2399', model: 'dip', modelName: 'PT2399 · DIP-16', state: 'draft lock', stateClass: 'needs', role: 'Echo processor that creates the repeat. Its clock sets the delay time; its output is mixed back with the dry signal.', place: 'Center · DIP-16 socket', nets: 'VCO, CLK_O, DELAY_RAW, PWR_5V', dsHref: '/api/projects/demo-pedal/content?path=datasheets%2FPT2399.pdf', dsText: 'PT2399 p.3 · pinout ↗' },
      U1: { title: 'U1 · TL072CP', chip: 'TL072CP', model: 'dip', modelName: 'TL072CP · DIP-8', state: 'locked', stateClass: 'locked', role: 'Input buffer: a high-impedance op-amp stage that keeps the guitar signal strong and clean before the delay.', place: 'Left · DIP-8 socket', nets: 'IN_PLUS, BUFFER_OUT, PWR_9V, GND', dsHref: 'https://www.ti.com/lit/ds/symlink/tl072.pdf', dsText: 'TL072CP datasheet ↗' },
      U4: { title: 'U4 · TL072CP', chip: 'TL072CP', model: 'dip', modelName: 'TL072CP · DIP-8', state: 'locked', stateClass: 'locked', role: 'Right output buffer: drives the right output jack J2 from the mixed delay signal.', place: 'Right-center · DIP-8 socket', nets: 'MIX_OUT, AUDIO_R, PWR_9V, GND', dsHref: 'https://www.ti.com/lit/ds/symlink/tl072.pdf', dsText: 'TL072CP datasheet ↗' },
      U5: { title: 'U5 · LM78L05', chip: 'LM78L05', model: 'dip', modelName: 'LM78L05 · TO-92', state: 'locked', stateClass: 'locked', role: '5 V regulator: drops the 9 V supply to the 5 V the PT2399 expects, keeping the delay stable.', place: 'Left-bottom · TO-92', nets: 'PWR_9V, PWR_5V, GND', dsHref: 'https://www.ti.com/lit/ds/symlink/lm78l05.pdf', dsText: 'LM78L05 datasheet ↗' },
      RV1: { title: 'RV1 · Delay pot', chip: '50 kB', model: 'pot', modelName: '50 kB potentiometer', state: 'panel control', stateClass: '', role: 'Delay time control: changes the PT2399 clock current so repeats arrive sooner or later.', place: 'Panel · delay knob', nets: 'VCO, GND', dsHref: '/api/projects/demo-pedal/content?path=datasheets%2FPT2399.pdf', dsText: 'PT2399 VCO notes ↗' },
      RV2: { title: 'RV2 · Feedback pot', chip: '50 kB', model: 'pot', modelName: '50 kB potentiometer', state: 'panel control', stateClass: '', role: 'Feedback control: sets how much of the delayed signal returns to the input, creating more repeats.', place: 'Panel · repeats knob', nets: 'FEEDBACK, DELAY_WET', dsHref: '/api/projects/demo-pedal/content?path=datasheets%2FPT2399.pdf', dsText: 'PT2399 application ↗' },
      J1: { title: 'J1 · Input jack', chip: 'JACK', model: 'jack', modelName: '1/4 in TRS jack', state: 'panel', stateClass: '', role: 'Guitar input: brings the instrument signal into the input buffer stage.', place: 'Panel · input', nets: 'AUDIO_IN, GND', dsHref: 'https://www.switchcraft.com/112bx/', dsText: 'Switchcraft 112BX ↗' },
      J2: { title: 'J2 · Right output jack', chip: 'JACK', model: 'jack', modelName: '1/4 in TS jack', state: 'panel', stateClass: '', role: 'Right channel output: carries the mixed delay signal from U4 pin 3 to the next device.', place: 'Panel · right output', nets: 'AUDIO_R, GND', dsHref: 'https://www.switchcraft.com/112bx/', dsText: 'Switchcraft 112BX ↗' },
      J3: { title: 'J3 · Left output jack', chip: 'JACK', model: 'jack', modelName: '1/4 in TS jack', state: 'panel', stateClass: '', role: 'Left channel output: carries the mixed delay signal from U3 pin 3 to the next device.', place: 'Panel · left output', nets: 'AUDIO_L, GND', dsHref: 'https://www.switchcraft.com/112bx/', dsText: 'Switchcraft 112BX ↗' },
    };
    const DEBUG_STEPS = {
      1: { num: 'Step 1 of 5', statusText: '✓ passed', statusClass: 'done sm', when: 'Last tried 2026-12-18 00:38:51', title: 'Check U4 output-amp bias', why: 'Before chasing a missing right output, confirm the right output op-amp U4 has its mid-rail DC bias. Without it, the stage cannot pass audio cleanly.', red: 'U4 pin 3', black: 'GND', expect: '~4.5 V DC', last: '4.52 V — PASS', input: '4.52 V', spots: [{ key: 'U4', cls: 'probe-a', label: 'red → U4 pin 3', hud: 'Step 1 · U4 pin 3 ↔ GND' }, { key: 'GND', cls: 'probe-b', label: 'black → GND' }] },
      2: { num: 'Step 2 of 5', statusText: '! open', statusClass: 'needs sm', when: 'Last tried 2026-12-18 00:40:11', title: 'Check J2 tip continuity', why: 'A missing right output can be as simple as an open jack tip. This check confirms the signal reaches U4 pin 3 through J2 before looking at the chips.', red: 'J2 tip', black: 'GND', expect: 'Beep / continuity · < 50 Ω', last: 'OL — open', input: 'OL', spots: [{ key: 'J2', cls: 'probe-a', label: 'red → J2 tip', hud: 'Step 2 · J2 tip ↔ GND' }, { key: 'GND', cls: 'probe-b', label: 'black → GND' }] },
      3: { num: 'Step 3 of 5', statusText: '○ not run', statusClass: 'sm', when: 'Not tried yet', title: 'Check J2 sleeve ground', why: 'A floating jack sleeve can make the output noisy or silent. Confirm the sleeve really reaches the board ground rail.', red: 'J2 sleeve', black: 'GND', expect: 'Less than 1 Ω', last: 'No reading yet', input: '', spots: [{ key: 'J2', cls: 'probe-a', label: 'red → J2 sleeve', hud: 'Step 3 · J2 sleeve ↔ GND' }, { key: 'GND', cls: 'probe-b', label: 'black → GND' }] },
      4: { num: 'Step 4 of 5', statusText: '○ not run', statusClass: 'sm', when: 'After step 3 fails', title: 'Reflow J2 sleeve joint', why: 'The logged failure points to an open sleeve joint. Reflow the pad, then repeat step 3 to confirm continuity.', red: 'Soldering iron', black: '—', expect: 'Sleeve seated and reflowed', last: 'No fix logged yet', input: '', spots: [{ key: 'J2', cls: 'probe-a', label: 'fix J2 sleeve', hud: 'Step 4 · reflow J2 sleeve' }] },
      5: { num: 'Step 5 of 5', statusText: '○ not run', statusClass: 'sm', when: 'After all continuity checks pass', title: 'Listen for left + right repeats', why: 'Final functional check: plug in, power up, and confirm both outputs produce clean repeats without crackle.', red: 'Audio source', black: '—', expect: 'Both outputs echo clearly', last: 'No listening test yet', input: '', spots: [{ key: 'J2', cls: 'solo', label: 'J2 right out', hud: 'Step 5 · listen at J2 and J3' }, { key: 'J3', cls: 'solo', label: 'J3 left out' }] },
    };
    const TAB_CONFIG = {
      explore: { title: 'Explore · demo-pedal prototype-v1', state: 'guided tour', stateClass: '', sub: 'Pick a part; the desk and component-only 3D follow your choice.', spots: () => [{ key: currentComponent }] },
      debug: { title: 'Debug scenario · right output missing', state: '! step 2 open', stateClass: 'needs', sub: 'Agent-prepared from bench logs · follow one step at a time; the desk highlights where to look.', spots: () => DEBUG_STEPS[currentStep].spots },
      validate: { title: 'Validate · U2 PT2399 pinout', state: '! needs you', stateClass: 'needs', sub: 'Guided human check before power or bench work; confirm the pinout against the datasheet.', spots: () => [{ key: 'U2', label: 'U2 · PT2399' }] },
    };
    let currentComponent = 'U2';
    let currentStep = 2;
    let currentTab = 'debug';
    const q = (sel) => guide.querySelector(sel);
    const guideTitle = q('[data-guide-title]');
    const guideState = q('[data-guide-state]');
    const guideSub = q('[data-guide-sub]');
    const cfTitle = q('[data-cf-title]');
    const cfState = q('[data-cf-state]');
    const cfRole = q('[data-cf-role]');
    const cfPlace = q('[data-cf-place]');
    const cfNets = q('[data-cf-nets]');
    const cfModelName = q('[data-cf-model-name]');
    const cfDatasheet = q('[data-cf-datasheet]');
    const setComponent = (ref) => {
      const c = COMPONENTS[ref] || COMPONENTS.U2;
      currentComponent = ref;
      guide.querySelectorAll('[data-component]').forEach((b) => b.classList.toggle('on', b.dataset.component === ref));
      if (cfTitle) cfTitle.textContent = c.title;
      if (cfState) { cfState.textContent = c.state; cfState.className = `status-chip ${c.stateClass}`.trim(); }
      if (cfRole) cfRole.textContent = c.role;
      if (cfPlace) cfPlace.textContent = c.place;
      if (cfNets) cfNets.textContent = c.nets;
      if (cfModelName) cfModelName.textContent = c.modelName;
      if (cfDatasheet) { cfDatasheet.href = c.dsHref; cfDatasheet.textContent = c.dsText; }
      const container = q('[data-component-3d]');
      container?.querySelectorAll('.part-model').forEach((m) => m.classList.toggle('model-on', m.dataset.model === c.model));
      container?.querySelectorAll('[data-cf-chip-label]').forEach((t) => { t.textContent = c.chip; });
      if (currentTab === 'explore') applySpots([{ key: ref }]);
    };
    const setStep = (n) => {
      const st = DEBUG_STEPS[n] || DEBUG_STEPS[2];
      currentStep = n;
      guide.querySelectorAll('[data-debug-step]').forEach((b) => {
        const active = Number(b.dataset.debugStep) === n;
        b.classList.toggle('on', active);
      });
      const field = (sel, value) => { const el = q(sel); if (el) el.textContent = value; };
      field('[data-ds-num]', st.num);
      field('[data-ds-title]', st.title);
      field('[data-ds-why]', st.why);
      field('[data-ds-red]', st.red);
      field('[data-ds-black]', st.black);
      field('[data-ds-expect]', st.expect);
      field('[data-ds-last]', `Last reading: ${st.last}`);
      field('[data-ds-when]', st.when);
      const status = q('[data-ds-status]');
      if (status) { status.textContent = st.statusText; status.className = `status-chip ${st.statusClass}`.trim(); }
      const input = q('[data-ds-input]');
      if (input) input.value = st.input;
      if (currentTab === 'debug') applySpots(st.spots);
    };
    const applyTab = (tabName) => {
      currentTab = tabName || currentTab;
      const cfg = TAB_CONFIG[currentTab] || TAB_CONFIG.debug;
      if (guideTitle) guideTitle.textContent = cfg.title;
      if (guideState) { guideState.textContent = cfg.state; guideState.className = `status-chip ${cfg.stateClass}`.trim(); }
      if (guideSub) guideSub.textContent = cfg.sub;
      applySpots(cfg.spots());
    };
    guide.querySelectorAll('.guide-tab').forEach((btn) => btn.addEventListener('click', () => applyTab(btn.dataset.tab)));
    guide.querySelectorAll('[data-component]').forEach((btn) => btn.addEventListener('click', () => setComponent(btn.dataset.component)));
    guide.querySelectorAll('[data-debug-step]').forEach((btn) => btn.addEventListener('click', () => setStep(Number(btn.dataset.debugStep))));
    guide.querySelectorAll('[data-show-desk]').forEach((btn) => btn.addEventListener('click', () => {
      if (btn.dataset.showDesk === 'component') {
        applySpots([{ key: currentComponent }]);
        toast(`Desk focus → ${COMPONENTS[currentComponent]?.title || currentComponent}`);
      } else {
        applySpots(DEBUG_STEPS[currentStep].spots);
        toast(`Desk focus → step ${currentStep}: ${DEBUG_STEPS[currentStep].title}`);
      }
    }));
    const tabFromHash = () => {
      const h = location.hash.replace('#', '');
      if (!['explore', 'debug', 'validate'].includes(h)) return;
      const btn = guide.querySelector(`[data-tab="${h}"]`);
      if (btn) btn.click();
    };
    setComponent('U2');
    setStep(2);
    applyTab('debug');
    tabFromHash();
  }

  // ---- feedback overlay ----
  let annotating = false;
  let selected = null;
  let hovered = null;
  let composerOpen = false;
  const fab = document.createElement('div');
  fab.className = 'fb-fab';
  fab.innerHTML =
    '<button type="button" data-fb-toggle aria-label="Leave feedback">✎ Feedback</button>';
  document.body.appendChild(fab);
  const panel = document.createElement('aside');
  panel.className = 'fb-panel';
  panel.hidden = true;
  panel.innerHTML =
    '<div class="fb-head"><strong>Design feedback</strong><button type="button" class="btn sm" data-fb-close>Close</button></div>' +
    '<div class="fb-body"><div class="fb-list" data-fb-list></div>' +
    '<div class="field"><label for="fb-dir">Overall direction / notes</label><textarea id="fb-dir" placeholder="Which direction? What should change?"></textarea></div>' +
    '<div class="row"><button type="button" class="btn sm" data-fb-copy>Copy feedback markdown</button><button type="button" class="btn sm ghost" data-fb-clear>Clear</button></div>' +
    '</div>' +
    '<div class="fb-composer" data-fb-composer hidden>' +
    '<div class="fb-sel" data-fb-sel></div>' +
    '<textarea data-fb-text placeholder="What should change about this element?"></textarea>' +
    '<div class="row"><button type="button" class="btn primary sm" data-fb-save>Save comment</button><button type="button" class="btn sm ghost" data-fb-cancel>Cancel</button></div>' +
    '</div>';
  document.body.appendChild(panel);
  const fbList = panel.querySelector('[data-fb-list]');
  const fbDir = panel.querySelector('#fb-dir');
  const fbComposer = panel.querySelector('[data-fb-composer]');
  const fbSel = panel.querySelector('[data-fb-sel]');
  const fbText = panel.querySelector('[data-fb-text]');
  fbDir.value = direction;

  const selectorFor = (el) => {
    if (!el) return '';
    if (el.id) return '#' + el.id;
    const cls = [...el.classList].filter((c) => !c.startsWith('annotating')).slice(0, 2).join('.');
    const tag = el.tagName.toLowerCase();
    return cls ? `${tag}.${cls}` : tag;
  };
  const labelFor = (el) => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const renderFeedback = () => {
    fbList.replaceChildren();
    const items = feedback.filter((c) => c.page === page);
    if (!items.length) {
      const p = document.createElement('div');
      p.className = 'fb-item mut';
      p.textContent = 'No comments on this page yet. Turn on annotate and click any element.';
      fbList.appendChild(p);
      return;
    }
    items.forEach((c, i) => {
      const d = document.createElement('div');
      d.className = 'fb-item';
      d.innerHTML = `<div class="fb-sel">${c.selector} — ${c.label}</div><div>${c.comment.replace(/</g, '&lt;')}</div>`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn sm ghost';
      del.textContent = 'Remove';
      del.addEventListener('click', () => {
        const idx = feedback.indexOf(c);
        if (idx >= 0) feedback.splice(idx, 1);
        persist();
        renderFeedback();
      });
      d.appendChild(del);
      fbList.appendChild(d);
    });
  };
  const setAnnotating = (on) => {
    annotating = on;
    document.body.classList.toggle('annotating', on);
    fab.querySelector('button').classList.toggle('active', on);
    fab.querySelector('button').textContent = on ? '✎ Annotating — click an element' : '✎ Feedback';
    if (!on) clearHover();
  };
  const clearHover = () => {
    if (hovered) hovered.classList.remove('annotating-hover');
    hovered = null;
  };
  document.addEventListener('mouseover', (e) => {
    if (!annotating) return;
    const el = e.target.closest('[data-annotatable]');
    if (el === hovered) return;
    clearHover();
    if (el && !el.closest('.fb-panel,.fb-fab')) {
      hovered = el;
      el.classList.add('annotating-hover');
    }
  });
  document.addEventListener(
    'click',
    (e) => {
      if (!annotating) return;
      if (e.target.closest('.fb-panel,.fb-fab')) return;
      const el = e.target.closest('[data-annotatable]');
      e.preventDefault();
      e.stopPropagation();
      if (!el) return;
      selected = { page, selector: selectorFor(el), label: labelFor(el) };
      fbSel.textContent = `${selected.selector} — ${selected.label}`;
      fbComposer.hidden = false;
      panel.hidden = false;
      fbText.value = '';
      fbText.focus();
      composerOpen = true;
    },
    true,
  );
  panel.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-fb-save]')) {
      if (!selected || !fbText.value.trim()) {
        toast('Add a comment first');
        return;
      }
      feedback.push({ ...selected, comment: fbText.value.trim(), ts: new Date().toISOString() });
      persist();
      selected = null;
      fbComposer.hidden = true;
      renderFeedback();
      toast('Comment saved');
    } else if (t.closest('[data-fb-cancel]')) {
      selected = null;
      fbComposer.hidden = true;
    } else if (t.closest('[data-fb-copy]')) {
      const lines = ['## Design feedback', '', `Page: ${page}`, ''];
      const items = feedback.filter((c) => c.page === page);
      items.forEach((c, i) => lines.push(`${i + 1}. **${c.label}** (\`${c.selector}\`)\n   "${c.comment}"\n`));
      if (fbDir.value.trim()) lines.push('### Overall direction', fbDir.value.trim());
      const text = lines.join('\n');
      navigator.clipboard?.writeText(text).then(
        () => toast('Feedback markdown copied'),
        () => toast('Copy blocked — copy the panel text manually'),
      );
    } else if (t.closest('[data-fb-clear]')) {
      feedback = feedback.filter((c) => c.page !== page);
      persist();
      renderFeedback();
    } else if (t.closest('[data-fb-close]')) {
      panel.hidden = true;
      setAnnotating(false);
    }
  });
  fbDir.addEventListener('input', () => {
    direction = fbDir.value;
    persist();
  });
  fab.querySelector('button').addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) renderFeedback();
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-fb-toggle]')) {
      const on = !annotating;
      setAnnotating(on);
      if (on) panel.hidden = false;
      renderFeedback();
    } else if (e.target.closest('[data-fb-close]')) {
      panel.hidden = true;
      setAnnotating(false);
    }
  });
  renderFeedback();

  // deep link to guided bredbord modes (legacy #operate maps to debug)
  const hash = location.hash.replace('#', '');
  const guideTabName = hash === 'operate' ? 'debug' : hash;
  if (['explore', 'debug', 'validate'].includes(guideTabName)) {
    const guide = document.querySelector('[data-guide]');
    const btn = guide?.querySelector(`[data-tab="${guideTabName}"]`);
    if (btn) btn.click();
  }
})();
