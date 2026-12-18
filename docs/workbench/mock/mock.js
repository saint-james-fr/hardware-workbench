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
    { label: 'Projects', sub: 'S0 · all hardware projects', href: 'projects.html', group: 'Navigate' },
    { label: 'Project home', sub: 'S1 · tape-echo', href: 'project-home.html', group: 'Navigate' },
    { label: 'Spec & decisions', sub: 'Scene 1', href: 'spec.html', group: 'Scene pages' },
    { label: 'BOM & orders', sub: 'Scene 2 · rev D', href: 'bom.html', group: 'Scene pages' },
    { label: 'Schematic & EDA', sub: 'Scene 3 · EasyEDA Pro MCP', href: 'schematic.html', group: 'Scene pages' },
    { label: 'Bredbord & verification', sub: 'Scene 4 · desk lens', href: 'bredbord.html', group: 'Scene pages' },
    { label: 'Bench & operate', sub: 'Scene 5 · checklist', href: 'bench.html', group: 'Scene pages' },
    { label: 'PCB & fabrication', sub: 'Scene 6 · JLC export', href: 'pcb.html', group: 'Scene pages' },
    { label: 'History', sub: 'Decisions, tools, bench, session', href: 'history.html', group: 'Cross-cutting' },
    { label: 'Artifacts & docs', sub: 'Files, datasheets, locks, reports', href: 'artifacts.html', group: 'Cross-cutting' },
    { label: 'New project', sub: 'Kickoff wizard', href: 'kickoff.html', group: 'Cross-cutting' },
    { label: 'Design directions', sub: 'A–E shell variants', href: 'directions.html', group: 'Design lab' },
    { label: 'Design brief', sub: 'IA, user stories, constraints', href: 'index.html', group: 'Design lab' },
  ];
  let palette = null;
  const closePalette = () => {
    palette?.remove();
    palette = null;
  };
  const openPalette = () => {
    if (palette) return;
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
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (palette) closePalette();
      else openPalette();
    }
    if (e.key === 'Escape') closePalette();
  });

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
})();
