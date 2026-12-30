// The US 1.0 DLL writes 424 bytes from its game object for each manual
// slot. Keep a separate copy and the room we were in before opening Options.
const AUTO_KEY = 'beanstalk.autosave';
const RECORD_SIZE = 424;
const CLUE = 0x9a, ORDER = 0x9b, SOLVED = 0x185, KEY = 0x186;

// The cage and the other short interludes return to an exploration room.
export function isRoom(scene) {
  return (scene >= 3 && scene <= 9) || scene === 11;
}

export function validRecord(data) {
  if (!Array.isArray(data) || data.length !== RECORD_SIZE ||
      !data.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return false;
  const order = data.slice(ORDER, ORDER + 130);
  return data[CLUE] < 130 && new Set(order).size === 130 && order.every(n => n < 130) &&
    data[SOLVED] <= 3 && data[KEY] >= 1 && data[KEY] <= 3;
}

export function readAutosave(storage) {
  try {
    const save = JSON.parse(storage.getItem(AUTO_KEY));
    if (save?.version !== 1 || !Number.isInteger(save.room) || !isRoom(save.room)) return null;
    return validRecord(save.record) ? save : null;
  } catch {
    return null;
  }
}

export function hasManualSave(storage) {
  for (let i = 0; i < 12; i++) {
    try {
      if (validRecord(JSON.parse(storage.getItem('beanstalk.Game'+i)))) return true;
    } catch { /* Ignore damaged slots. */ }
  }
  return false;
}

export function syncClues(storage, record) {
  // Initialization advances the registry cursor. Both copies must agree
  // after a load or the next correct answer skips a clue.
  storage.setItem('beanstalk.CurIndex', String(record[CLUE]));
  storage.setItem('beanstalk.Indexes', JSON.stringify(record.slice(ORDER, ORDER + 130)));
}

export class Progress {
  constructor(storage) {
    this.storage = storage;
    this.previous = storage.getItem(AUTO_KEY);
  }

  write(value) {
    // A second tab may have progressed or finished since this tab started.
    if (value === this.previous || this.storage.getItem(AUTO_KEY) !== this.previous) return;
    if (value === null) this.storage.removeItem(AUTO_KEY);
    else this.storage.setItem(AUTO_KEY, value);
    this.previous = value;
  }

  checkpoint({m, scene}, entered = false) {
    if (!isRoom(scene)) return;
    const root = m.r32(0x10031070);
    const solved = m.r8(root + SOLVED);
    if (!entered && this.solved === solved) return;
    this.solved = solved;
    const record = Array.from(m.bytes.subarray(root, root + RECORD_SIZE));
    this.write(JSON.stringify({version:1, room:scene, record}));
  }

  restore(m) {
    const save = readAutosave(this.storage);
    if (!save) throw Error('No saved game to continue.');
    const {room, record} = save;
    const root = m.r32(0x10031070);
    m.bytes.set(record, root);
    syncClues(this.storage, record);
    // After the third answer the next playable event is the key sequence.
    // Let the DLL select it and update room history, even mid-celebration.
    return record[SOLVED] === 3 ? m.invoke(0x10002a40, root, room, 6) : room;
  }
}
