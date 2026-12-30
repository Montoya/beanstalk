// Keep the menu outside the 640 × 480 playfield. Commands use the native
// Options screens and their slot selection, difficulty and help routines.
export function installMenu(bar, canvas, enabled, command, pause) {
  const headings = [...bar.querySelectorAll('[aria-controls]')];
  const items = [...bar.querySelectorAll('[data-command]')];
  let current, popup;

  function close() {
    if (!current) return;
    current.setAttribute('aria-expanded','false');
    popup.hidden = true;
    current = popup = null;
    pause(false);
  }
  function open(heading) {
    if (current) {
      current.setAttribute('aria-expanded','false');
      popup.hidden = true;
    } else pause(true);
    current = heading;
    current.setAttribute('aria-expanded','true');
    popup = document.getElementById(heading.getAttribute('aria-controls'));
    for (const item of items) item.disabled = !enabled(item.dataset.command);
    popup.hidden = false;
    popup.style.left = Math.max(0,Math.min(heading.offsetLeft,bar.clientWidth-popup.offsetWidth))+'px';
  }
  for (const heading of headings) {
    heading.onclick = () => current === heading ? close() : open(heading);
    heading.onpointerenter = e => {
      if (current && current !== heading && e.pointerType === 'mouse') open(heading);
    };
  }
  for (const item of items) {
    item.tabIndex = -1;
    item.onclick = () => {
      close();
      canvas.focus({preventScroll:true});
      command(item.dataset.command);
    };
  }
  document.addEventListener('pointerdown',e => {
    if (!current || bar.contains(e.target)) return;
    close();
    e.stopPropagation();
    e.preventDefault();
  },true);
  window.addEventListener('blur',close);

  const mnemonic = (buttons,key) => buttons.find(b => b.querySelector('u')?.textContent.toLowerCase() === key);
  document.addEventListener('keydown', e => {
    if (bar.closest('[hidden]')) return;
    const key = e.key.toLowerCase();
    const shortcut = e.altKey && mnemonic(headings,key);
    if (!current && !shortcut && key !== 'f10' &&
        !(key === 'arrowdown' && headings.includes(document.activeElement))) return;
    if (key === 'tab') { close(); return; }
    // Let the browser handle Escape in fullscreen even with a menu open.
    if (key === 'escape' && (document.fullscreenElement || document.webkitFullscreenElement)) {
      close();
      return;
    }
    e.preventDefault();
    const choices = () => [...popup.querySelectorAll('button:enabled')];
    if (key === 'escape' || key === 'alt') {
      close();
      canvas.focus({preventScroll:true});
    } else if (shortcut || key === 'f10' || !current || key === 'arrowright' || key === 'arrowleft') {
      const next = headings.indexOf(current) + (key === 'arrowleft' ? -1 : 1);
      open(shortcut || (!current && headings.includes(document.activeElement) ? document.activeElement :
        headings[(next + headings.length) % headings.length]));
      choices()[0]?.focus();
    } else {
      const buttons = choices(), at = buttons.indexOf(document.activeElement);
      if (key === 'arrowdown') buttons[(at+1)%buttons.length]?.focus();
      else if (key === 'arrowup') buttons[at <= 0 ? buttons.length-1 : at-1]?.focus();
      else if (key === 'enter' || key === ' ') buttons[Math.max(at,0)]?.click();
      else mnemonic(buttons,key)?.click();
    }
  });
}

// Fullscreen belongs to the game stage, so system exits (including Escape)
// and browser controls always restore the same menu and pointer mapping.
export function fullscreenControls(stage, bar, failed) {
  const enter = stage.requestFullscreen || stage.webkitRequestFullscreen;
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  const active = () => (document.fullscreenElement || document.webkitFullscreenElement) === stage;
  function changed() {
    bar.hidden = active();
    stage.classList.toggle('fullscreen',bar.hidden);
  }
  function leave() {
    if (active()) Promise.resolve(exit.call(document)).catch(failed);
  }
  document.addEventListener('fullscreenchange',changed);
  document.addEventListener('webkitfullscreenchange',changed);
  document.addEventListener('keydown',e => {
    if (e.key === 'Escape') leave();
  });
  return {
    supported: !!enter && !!exit && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? true),
    enter() { Promise.resolve(enter.call(stage)).catch(failed); },
    leave
  };
}
