import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fullscreenControls, installMenu } from '../src/menu.mjs';

// Read the actual headings, shortcuts and commands so this also checks the
// wiring in index.html. Only the DOM methods used by the menu are needed.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function setup(t) {
  const events = {}, paused = [], commands = [], popups = {};
  const listen = (type, handler, capture) => {
    if (type === 'pointerdown') assert.ok(capture, 'intercept presses before canvas handlers');
    events[type] = handler;
  };
  globalThis.window = {addEventListener:listen};
  globalThis.document = {addEventListener:listen, getElementById:id => popups[id]};
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  function button(label) {
    return {
      offsetLeft:0, textContent:label.replace(/<[^>]+>/g, '').trim(),
      getAttribute(key) { return this[key]; },
      setAttribute(key, value) { this[key] = value; },
      querySelector() { return {textContent:label.match(/<u>(.)<\/u>/i)?.[1] ?? ''}; },
      click() { if (!this.disabled) this.onclick(); },
      focus() { document.activeElement = this; }
    };
  }
  const headings = [], items = [], canvas = button('');
  for (const [,id,label] of html.matchAll(/<button[^>]*aria-controls="([^"]+)"[^>]*>(.*?)<\/button>/gs)) {
    const heading = button(label);
    heading.setAttribute('aria-controls', id);
    headings.push(heading);
    const body = html.split('id="'+id+'"')[1].split('</div>')[0];
    const buttons = [...body.matchAll(/data-command="([^"]+)"[^>]*>(.*?)<\/button>/gs)]
      .map(([,command,text]) => ({...button(text), dataset:{command}}));
    items.push(...buttons);
    popups[id] = {hidden:true, style:{}, offsetWidth:160, buttons,
      querySelectorAll:() => buttons.filter(b => !b.disabled)};
  }
  const bar = {
    clientWidth:640, closest:() => null, contains:target => target !== canvas,
    querySelectorAll:sel => sel === '[aria-controls]' ? headings : items
  };
  installMenu(bar, canvas, id => id !== '91', id => commands.push(id), state => paused.push(state));
  const key = (key,altKey=false) => events.keydown({key,altKey,preventDefault(){}});
  return {events, paused, commands, popups, headings, canvas, key};
}

test('switching menus keeps the game paused and an outside press is consumed', t => {
  const {headings, events, paused, commands, canvas} = setup(t);
  headings[0].click();
  headings[1].onpointerenter({pointerType:'mouse'});
  assert.equal(headings[0].getAttribute('aria-expanded'), 'false');
  assert.equal(headings[1].getAttribute('aria-expanded'), 'true');
  assert.deepEqual(paused, [true]);
  let stopped = false, prevented = false;
  events.pointerdown({target:canvas, stopPropagation(){stopped=true;}, preventDefault(){prevented=true;}});
  assert.ok(stopped && prevented);
  assert.deepEqual(paused, [true,false]);
  assert.deepEqual(commands, []);
});

test('keyboard navigation skips disabled commands and Escape returns to the game', t => {
  const {key, commands, canvas, paused} = setup(t);
  key('f',true);
  assert.equal(document.activeElement.dataset.command, '96');
  key('ArrowDown');
  key('Enter');
  assert.deepEqual(commands, ['95']);
  key('F10');
  key('Escape');
  assert.equal(document.activeElement, canvas);
  assert.deepEqual(paused, [true,false,true,false]);
});

test('View has one fullscreen command and activating it closes the menu', t => {
  const {key, popups, paused, commands} = setup(t);
  key('v',true);
  const view = popups['view-menu'];
  assert.ok(view);
  assert.equal(view.hidden, false);
  assert.deepEqual(view.buttons.map(b => b.textContent), ['Enter Fullscreen']);
  view.buttons[0].click();
  assert.equal(view.hidden, true);
  assert.deepEqual(commands, ['fullscreen']);
  assert.deepEqual(paused, [true,false]);

  document.fullscreenElement = document;
  key('v',true);
  key('Escape');
  assert.equal(view.hidden, true);
  assert.deepEqual(commands, ['fullscreen']);
});

test('fullscreen hides the toolbar until Escape or a browser exit', t => {
  const {events} = setup(t);
  const bar = {hidden:false};
  const stage = {
    classList:{toggle(name, active) { stage[name]=active; }},
    requestFullscreen() { document.fullscreenElement=this; events.fullscreenchange(); }
  };
  document.exitFullscreen=()=>{ document.fullscreenElement=null; events.fullscreenchange(); };
  const controls=fullscreenControls(stage,bar,assert.fail);
  assert.ok(controls.supported);
  controls.enter();
  assert.ok(stage.fullscreen && bar.hidden);
  events.keydown({key:'Escape'});
  assert.ok(!stage.fullscreen && !bar.hidden);
  controls.enter();
  document.exitFullscreen();
  assert.equal(bar.hidden,false);
});
