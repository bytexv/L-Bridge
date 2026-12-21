'use strict';
// This small file runs before the stylesheet. The server has already included
// the profile's choices on <html>, even for a new browser or a different port.
const appearance = (() => {
  const root = document.documentElement;
  const device = window.matchMedia('(prefers-color-scheme: dark)');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const choices = { system: 'System', light: 'Light', dark: 'Dark' };
  const sizes = { standard: 'Standard', large: 'Large', larger: 'Extra large' };
  const defaults = { theme: 'dark', text_size: 'standard', reduce_motion: false };
  let saved = {
    theme: root.dataset.appearance,
    text_size: root.dataset.textSize,
    reduce_motion: root.dataset.reduceMotion === 'true',
  };
  const pending = [];
  let revision = 0;
  let failed = false;
  const current = () => Object.assign({}, saved, ...pending);
  const resolved = (theme) => (theme === 'system' ? (device.matches ? 'dark' : 'light') : theme);
  const themeNote = ({ theme }) =>
    theme === 'system'
      ? `System follows your device. ${choices[resolved(theme)]} is active.`
      : `${choices[theme]} theme stays on regardless of your system setting.`;
  const motionNote = () =>
    motion.matches
      ? 'Enabled by your device’s motion preference.'
      : 'Turn off animated transitions in L-Bridge.';

  function apply() {
    const prefs = current();
    const theme = resolved(prefs.theme);
    root.dataset.appearance = prefs.theme;
    root.dataset.theme = theme;
    root.dataset.textSize = prefs.text_size;
    root.dataset.reduceMotion = String(prefs.reduce_motion || motion.matches);
    document.querySelector('meta[name="color-scheme"]').content = theme;
    for (const button of document.querySelectorAll('[data-theme-shortcut]'))
      button.setAttribute('aria-pressed', String(button.dataset.themeShortcut === prefs.theme));
    const panel = document.querySelector('#appearance');
    if (!panel) return;
    for (const item of panel.querySelectorAll('[name="theme"]'))
      item.checked = item.value === prefs.theme;
    panel.querySelector('#text-size').value = prefs.text_size;
    panel.querySelector('#reduce-motion').checked = prefs.reduce_motion || motion.matches;
    panel.querySelector('#reduce-motion').disabled = motion.matches;
    panel.querySelector('#motion-note').textContent = motionNote();
    panel.querySelector('#theme-note').textContent = themeNote(prefs);
    panel.querySelector('#display-status').toggleAttribute('data-error', failed);
    panel.querySelector('#display-status').textContent = failed
      ? 'Couldn’t save. Previous settings restored.'
      : pending.length
        ? 'Saving…'
        : 'Saved in this profile';
  }

  function shortcuts() {
    return `<div class="theme-quick" role="group" aria-label="Quick appearance">
      ${Object.entries(choices)
        .map(
          ([id, label]) =>
            `<button type="button" data-theme-shortcut="${id}" aria-label="${label} mode" aria-pressed="${current().theme === id}" title="${label} mode">${icon(id, 15)}<span>${label}</span></button>`,
        )
        .join('')}
    </div>`;
  }
  function panel() {
    const prefs = current();
    return `<section class="settings-block" id="appearance" aria-labelledby="appearance-title" data-preserve>
      <div class="appearance-heading">
        <h2 id="appearance-title">Appearance</h2>
        <button class="text-link" id="reset-appearance" type="button">Reset appearance</button>
      </div>
      <div class="appearance-grid">
        <fieldset aria-describedby="theme-note">
          <legend>Theme</legend>
          <div class="theme-choices">
            ${Object.entries(choices)
              .map(
                ([value, label]) => `
              <label class="theme-choice">
                <input type="radio" name="theme" value="${value}" ${prefs.theme === value ? 'checked' : ''}>
                <span class="theme-preview preview-${value}" aria-hidden="true"></span>
                <span class="theme-name">${label}</span>
              </label>`,
              )
              .join('')}
          </div>
          <small id="theme-note">${themeNote(prefs)}</small>
        </fieldset>
        <div class="reading-options">
          <div class="field">
            <label for="text-size">Text size</label>
            <select id="text-size" name="text_size">${Object.entries(sizes)
              .map(
                ([value, label]) =>
                  `<option value="${value}" ${prefs.text_size === value ? 'selected' : ''}>${label}</option>`,
              )
              .join('')}
            </select>
          </div>
          <label class="help-setting">
            <span><b>Reduce motion</b><small id="motion-note">${motionNote()}</small></span>
            <input id="reduce-motion" type="checkbox" name="reduce_motion" aria-label="Reduce motion" aria-describedby="motion-note" ${prefs.reduce_motion || motion.matches ? 'checked' : ''} ${motion.matches ? 'disabled' : ''}>
          </label>
        </div>
      </div>
      <small id="display-status" role="status" ${failed ? 'data-error' : ''}>${failed ? 'Couldn’t save. Previous settings restored.' : pending.length ? 'Saving…' : 'Saved in this profile'}</small>
    </section>`;
  }

  // Preview immediately. Save rapid key presses in order, without redrawing
  // the workspace or letting a stale poll undo the latest click.
  async function update(patch) {
    revision++;
    failed = false;
    pending.push(patch);
    apply();
    if (pending.length > 1) return;
    while (pending.length) {
      try {
        saved = await api('appearance', pending[0]);
        failed = false;
      } catch {
        failed = true;
      }
      pending.shift();
      revision++;
      apply();
    }
  }

  apply();
  device.addEventListener('change', apply);
  motion.addEventListener('change', apply);
  document.addEventListener('change', ({ target }) => {
    if (!target.closest('#appearance')) return;
    if (target.name === 'theme') update({ theme: target.value });
    if (target.name === 'text_size') update({ text_size: target.value });
    if (target.name === 'reduce_motion') update({ reduce_motion: target.checked });
  });
  document.addEventListener('click', ({ target }) => {
    const button = target.closest('[data-theme-shortcut]');
    if (button)
      update({ theme: button.dataset.themeShortcut }).then(() => {
        if (failed) toast('Theme could not be saved. Previous setting restored.');
      });
    if (target.closest('#reset-appearance')) update(defaults);
  });
  return {
    get failed() { return failed; },
    get revision() {
      return revision;
    },
    sync(prefs, beforePoll) {
      if (!prefs || pending.length || revision !== beforePoll) return;
      if (Object.keys(defaults).some((key) => saved[key] !== prefs[key])) {
        saved = prefs;
        failed = false;
        apply();
      }
    },
    update,
    shortcuts,
    panel,
  };
})();
