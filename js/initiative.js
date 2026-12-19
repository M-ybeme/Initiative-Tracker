// ---------- Status palette ----------
const statusEffects = [
  { name:'Blinded', icon:'👁️' }, { name:'Exhaustion', icon:'💤' }, { name:'Incapacitated', icon:'😴' },
  { name:'Petrified', icon:'🪨' }, { name:'Restrained', icon:'🪢' }, { name:'Charmed', icon:'🔮' },
  { name:'Frightened', icon:'😱' }, { name:'Invisible', icon:'🔎' }, { name:'Poisoned', icon:'☠️' },
  { name:'Unconscious', icon:'😪' }, { name:'Deafened', icon:'🔈' }, { name:'Grappled', icon:'🤼‍♂️' },
  { name:'Paralyzed', icon:'🔐' }, { name:'Prone', icon:'🛌' }
];

(() => {
    const $ = id => document.getElementById(id);

  // --- NEW: unique ID generator for characters ---
  let _charIdCounter = 0;
  function createCharId() {
    if (window.crypto?.randomUUID) return crypto.randomUUID();
    _charIdCounter++;
    return `char-${Date.now()}-${_charIdCounter}`;
  }
  
  let statusModal = null;
  let notesModal = null;
  let sortableInstance = null;
  const concQueue = [];
  let concToast = null;
  let concPromptActive = false;
  let concActivePrompt = null; // the prompt on screen; cleared when Pass, Fail or X takes it off screen
  let playerView = false;
  function initModals() {
    const statusEl = document.getElementById('statusModal');
    if (statusEl) statusModal = bootstrap.Modal.getOrCreateInstance(statusEl);
    const notesEl = document.getElementById('notesModal');
    if (notesEl) notesModal = bootstrap.Modal.getOrCreateInstance(notesEl);
  }
  const concToastEl = document.getElementById('concToast');
  if (concToastEl) concToast = bootstrap.Toast.getOrCreateInstance(concToastEl, { autohide: false });
  // If DOM already ready, init immediately; else wait
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initModals);
  } else {
    initModals();
  }

  // ---------- Battle Map Auto-Import ----------
  // Current HP of the combatant being imported: the add form only has Max HP, so its submit handler
  // reads this. Null outside an import.
  let importedCurrentHP = null;
  function checkBattleMapImport() {
    console.log('Checking for battle map import, hash:', window.location.hash);

    // Check for pending data in localStorage
    const pendingData = localStorage.getItem('dmtools.pendingInitiativeImport');
    console.log('Pending data found:', pendingData);

    // Auto-import if there's pending data (regardless of hash)
    if (pendingData) {
      // If hash is #autoimport, clear it; otherwise leave hash as-is
      if (window.location.hash === '#autoimport') {
        window.location.hash = '';
      }

      try {
        const data = JSON.parse(pendingData);
        console.log('Parsed data:', data);
        localStorage.removeItem('dmtools.pendingInitiativeImport');

          // Auto-populate form
          $('character-name').value = data.name || '';
          $('character-health').value = data.maxHp || 0;
          $('character-ac').value = data.ac || 10;

          // Handle initiative - if useActualInitiative flag is set, use the value directly
          // Otherwise treat it as a bonus and roll
          // The form's submit applies the whole-number rule; a bonus sent as text ("3") must not be
          // string-concatenated onto the roll (15 + "3" is "153").
          if (data.useActualInitiative) {
            $('initiative-roll').value = data.initiative ?? 0;
          } else {
            const d20Roll = DiceEngine.rollDie(20);
            const initBonus = toWholeNumber(data.initiative, 0);
            $('initiative-roll').value = d20Roll + initBonus;
          }

          // Match the type to the form's options whatever its case; anything unknown is an NPC
          const typeOptions = Array.from($('character-type').options, o => o.value);
          const wantedType = String(data.type || '').toLowerCase();
          $('character-type').value = typeOptions.find(t => t.toLowerCase() === wantedType) || 'NPC';

          // Auto-submit the form after a brief delay
          setTimeout(() => {
            const form = document.getElementById('initiative-form');
            if (form) {
              console.log('Auto-submitting form with character:', data.name);
              importedCurrentHP = parseWholeNumber(data.currentHp);
              form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
              importedCurrentHP = null;

              // Show a toast notification
              const source = data.source || 'Battle Map';
              const toastMsg = `✨ Added "${data.name}" from ${source}!`;
              const toastEl = document.getElementById('rollToast');
              if (toastEl) {
                const toastBody = toastEl.querySelector('.toast-body');
                if (toastBody) {
                  toastBody.textContent = toastMsg;
                  const toast = new bootstrap.Toast(toastEl, { autohide: true, delay: 2000 });
                  toast.show();
                }
              }
            }
          }, 100);

      } catch (e) {
        console.error('Failed to import from Battle Map:', e);
      }
    }
  }

  // Check for auto-import on page load
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkBattleMapImport);
  } else {
    checkBattleMapImport();
  }

  // ---------- Session notes ----------
  const notesKey = 'sessionNotes';
  function loadNotes(){ const s = localStorage.getItem(notesKey); if(s) $('session-notes').value = s; }
  function saveNotes(){ localStorage.setItem(notesKey, $('session-notes').value); }
  document.addEventListener('DOMContentLoaded', loadNotes);
  $('session-notes').addEventListener('input', saveNotes);
  $('save-notes').addEventListener('click', ()=>{ saveNotes(); alert('Notes saved.'); });
  $('export-notes').addEventListener('click', ()=>{
    const blob = new Blob([$('session-notes').value], {type:'text/plain'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href=url; a.download=`session_notes_${new Date().toISOString().slice(0,10)}.txt`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  });
  $('import-notes').addEventListener('click', ()=> $('import-notes-file').click());
  $('import-notes-file').addEventListener('change', function(){
    const f=this.files[0]; if(!f) return;
    const r = new FileReader(); r.onload = e => { $('session-notes').value = e.target.result; saveNotes(); alert('Notes imported.'); };
    r.readAsText(f); this.value='';
  });
  // ---------- State ----------
  let characters = [];
  let currentTurn = 0;
  let combatRound = 1;
  let autoSaveEnabled = true;
  let diceHistory = [];
  let modalCharacterId = null;

  // ---------- Stable character identity ----------
  // Every interaction that targets a combatant resolves it by its stable `.id`, never by DOM or
  // array position: a rendered row's position can drift from the backing array (reorder, undo,
  // prompts queued before a re-sort), an id can't. Lookups fail safe (null / -1) and callers bail
  // out; they must not fall back to positional access.
  function getCharacterById(id) {
    if (!id) return null;
    return characters.find(c => c.id === id) || null;
  }
  function getCharacterIndexById(id) {
    if (!id) return -1;
    return characters.findIndex(c => c.id === id);
  }
  // Escapes a data-derived value for a template literal. Correct in element text and in a quoted
  // attribute value (the templates use double quotes; `'` is escaped too so a single-quoted or
  // future template stays safe). `&` goes first so an entity-looking name like "&amp;" is kept
  // literally, and values are escaped once, at render, from the raw model value.
  function escHtml(v) {
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  const undoStack = [];             
  const UNDO_LIMIT = 50;          
  const COMBAT_LOG_LIMIT = 100;
  let combatLog = [];
  // ----- Cross-page handoff (append or replace) -----
  function tryRehydrateFromBuilder(){
    try {
      const raw = localStorage.getItem('dmtools.pendingImport');
      if (!raw) return;

      const data = JSON.parse(raw);
      localStorage.removeItem('dmtools.pendingImport');

      if (!data || !Array.isArray(data.characters)) return;

      // Values are passed through as sent: normalizeChar applies the whole-number rule (a Number()
      // here would first turn "1e3" into 1000 and let it through).
      const normalizeFromBuilder = (c) => normalizeChar({
        id: c.id,  
        name: c.name ?? 'Unknown',
        type: c.type ?? 'Enemy',
        initiative: c.initiative ?? 0,
        currentHP: c.currentHP ?? c.maxHP ?? 1,
        maxHP:     c.maxHP     ?? c.currentHP ?? 1,
        tempHP:    c.tempHP ?? 0,
        ac: (c.ac ?? null),
        notes: c.notes ?? '',
        concentration: !!c.concentration,
        deathSaves: c.deathSaves ?? { s:0, f:0, stable:false },
        status: Array.isArray(c.status) ? c.status : [],
        concDamagePending: 0
      });

      // Append must not reuse ids already in the tracker; replace discards them, so nothing is taken.
      const taken = data.mode === 'replace' ? undefined : new Set(characters.map(c => c.id));
      const importedChars = normalizeCharList(objectEntries(data.characters).map(normalizeFromBuilder), taken);

      if (data.mode === 'replace') {
        // Explicit full replace (only when the sender really wants that)
        characters   = importedChars;
        setTurnState(data.currentTurn, data.combatRound);
        diceHistory  = objectEntries(data.diceHistory);
        console.info(`Session replaced from external page (${importedChars.length} characters).`);
      } else {
        // DEFAULT: append into whatever is already in the tracker
        const hadNone = characters.length === 0;

        characters.push(...importedChars);

        // If the tracker was empty, allow sender's turn/round to seed it.
        if (hadNone) {
          setTurnState(data.currentTurn ?? currentTurn, data.combatRound ?? combatRound);
          if (Array.isArray(data.diceHistory) && !diceHistory.length) {
            diceHistory = objectEntries(data.diceHistory);
          }
        }

        console.info(`Appended ${importedChars.length} characters from external page (mode: ${data.mode || 'append-default'}).`);
      }
    } catch (e) {
      console.error('Auto-import from builder failed:', e);
    }
  }
  // ---------- Persistence ----------
  function elevateMaxHp(c){
    if (Number.isFinite(c.currentHP) && c.currentHP > (c.maxHP || 0)) {
      c.maxHP = c.currentHP;      
    }
  }
  // Characters arrive from storage, other tabs, imported files and other pages, so every field is
  // untrusted: numbers go through toWholeNumber (the editors' whole-number rule), text is made a string.
  function normalizeChar(c){
    const cur = toWholeNumber(c.currentHP, 0);
    const max = toWholeNumber(c.maxHP, 0);
    const fixedMax = Math.max(max, cur);
    const ds = c.deathSaves && typeof c.deathSaves === 'object' ? c.deathSaves : {};
    const la = c.legendaryActions && typeof c.legendaryActions === 'object' ? c.legendaryActions : {};
    const laMax = Math.max(0, toWholeNumber(la.max, 0));
    const clampSaves = v => Math.min(3, Math.max(0, toWholeNumber(v, 0)));

    return {
      // Every character has a stable id (legacy/imported data without one gets one here;
      // coerced to a string so it round-trips through DOM attributes).
      id: c.id ? String(c.id) : createCharId(),

      name: String(c.name ?? ''),
      type: String(c.type || 'PC'),
      initiative: toWholeNumber(c.initiative, 0),
      currentHP: cur,
      maxHP: fixedMax,
      tempHP: Math.max(0, toWholeNumber(c.tempHP, 0)),
      ac: (c.ac ?? null),
      notes: String(c.notes || ''),
      concentration: !!c.concentration,
      deathSaves: {
        s: clampSaves(ds.s),
        f: clampSaves(ds.f),
        stable: !!ds.stable
      },
      status: (Array.isArray(c.status) ? c.status : []).filter(s => typeof s === 'string' || (s && typeof s === 'object')).map(s =>
        typeof s === 'string'
          ? { name: s, icon: (statusEffects.find(e => e.name === s)?.icon || '❓') }
          : {
              name: String(s.name ?? ''),
              icon: String(s.icon || (statusEffects.find(e => e.name === s.name)?.icon || '❓')),
              remaining: (typeof s.remaining === 'number' ? toWholeNumber(s.remaining, undefined) : undefined)
            }
      ),
      // keep any existing concDamagePending if present
      concDamagePending: Math.max(0, toWholeNumber(c.concDamagePending, 0)),
      reactionUsed: !!c.reactionUsed,
      legendaryActions: {
        max: laMax,
        remaining: Math.max(0, toWholeNumber(la.remaining, laMax))
      }
    };
  }
  // normalizeChar over a whole list, additionally giving a fresh id to any entry whose id repeats
  // (within the list, or in `taken`) — identity lookups need ids to be unique. Entries that are not
  // objects (null, a string) are dropped rather than crashing the whole load.
  function normalizeCharList(list, taken = new Set()) {
    const seen = new Set(taken);
    return (Array.isArray(list) ? list : []).filter(c => c && typeof c === 'object').map(normalizeChar).map(c => {
      if (seen.has(c.id)) c.id = createCharId();
      seen.add(c.id);
      return c;
    });
  }
  function saveState(manual=false){
    const key = manual ? `initiativeTrackerData_${new Date().toISOString()}` : 'initiativeTrackerData';
    const payload = { characters, currentTurn, combatRound, diceHistory, combatLog };
    localStorage.setItem(key, JSON.stringify(payload));
    if (manual) updateSaveHistory();
    else localDirty = false; // the shared autosave now holds this tab's changes
  }
  // True while this tab has changed the session and not yet written it to the shared autosave key
  // (Auto-Save off, or nothing saved yet). State loaded from storage is not a local change: it is
  // never written back, so it cannot overwrite a newer save from another tab.
  let localDirty = false;
  // Every local change goes through here: it is this tab's to persist.
  function persistLocal() {
    localDirty = true;
    if (autoSaveEnabled) saveState();
  }
  // Turn pointer and round from saved/imported data: a whole-number turn inside the list (else the
  // first combatant) and a whole-number round of at least 1. Call after `characters` is set.
  function setTurnState(turn, round) {
    const t = toWholeNumber(turn, 0);
    currentTurn = t >= 0 && t < characters.length ? t : 0;
    const r = toWholeNumber(round, 1);
    combatRound = r >= 1 ? r : 1;
  }
  const objectEntries = list => (Array.isArray(list) ? list : []).filter(e => e && typeof e === 'object');
  // A whole saved session (autosave, a manual save, an imported file). Throws only on a non-object,
  // so callers keep their own error handling.
  function applySessionData(data) {
    if (!data || typeof data !== 'object') throw new TypeError('Session data is not an object');
    characters = normalizeCharList(data.characters);
    setTurnState(data.currentTurn, data.combatRound);
    diceHistory = objectEntries(data.diceHistory);
    combatLog = objectEntries(data.combatLog).slice(-COMBAT_LOG_LIMIT);
  }
  function loadState(){
    const raw = localStorage.getItem('initiativeTrackerData');
    if(!raw) return;
    try{
      applySessionData(JSON.parse(raw));
      localDirty = false; // the model is what storage holds
    }catch(e){ console.warn('Load failed', e); }
  }
  // ---------- Undo ----------
  function snapshot() {
    // Deep copy core game state
    return JSON.parse(JSON.stringify({ characters, currentTurn, combatRound, combatLog }));
  }
  function pushHistory(label='') {
    undoStack.push({ state: snapshot(), label, ts: Date.now() });
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  }
  function undoLast() {
    const last = undoStack.pop();
    if (!last) return;
    const { state } = last;
    characters = normalizeCharList(state.characters);
    setTurnState(state.currentTurn, state.combatRound);
    combatLog = objectEntries(state.combatLog);
    buildTable();
  }
  
  // ---------- Saved character templates ----------
  const TKEY='savedCharacters';
  const MAX_SAVED = 200;
  const _lbl1 = document.getElementById('savedMaxLabel');
    if (_lbl1) _lbl1.textContent = MAX_SAVED;
  // optional safety check
  (function ensureMaxLabelSync(){
    const el = document.getElementById('savedMaxLabel');
    if (el && el.textContent !== String(MAX_SAVED)) el.textContent = MAX_SAVED;
  })();  
  function getSaved(){ try{ return JSON.parse(localStorage.getItem(TKEY)||'[]'); }catch{ return []; } }
  function setSaved(list){ localStorage.setItem(TKEY, JSON.stringify(list)); }
  function addSavedTemplate(t){
    const list = getSaved();
    if (list.length >= MAX_SAVED) { 
      alert(`Max ${MAX_SAVED} saved characters.`);
      return false; 
    }
    const idx = list.findIndex(x=>x.name.toLowerCase()===t.name.toLowerCase());
    if (idx>=0) list[idx]=t; else list.push(t);
    setSaved(list);
    buildSavedUI();
    return true;
  }
  function removeSavedByName(name){
    const list = getSaved().filter(x=>x.name!==name);
    setSaved(list); buildSavedUI();
  }
  function clearSavedAll(){ localStorage.removeItem(TKEY); buildSavedUI(); }
  function buildSavedUI(){
    // dropdown
    const select = $('loadCharacterSelect');
    select.innerHTML = '<option disabled selected>Load Saved Character</option>';
    const list = getSaved();
    list.forEach(c=>{
      const opt = document.createElement('option');
      opt.value = c.name; opt.textContent = `${c.name} (${c.type})`;
      select.appendChild(opt);
    });
    // searchable list
    const ul = $('saved-characters-list'); ul.innerHTML='';
    const q = $('saved-search').value.trim().toLowerCase();
    const typeFilter = $('saved-type-filter').value;
    list
      .filter(c => (!q || c.name.toLowerCase().includes(q)) && (!typeFilter || c.type===typeFilter))
      .forEach(c=>{
        const li = document.createElement('li');
        li.className = 'list-group-item d-flex justify-content-between align-items-center bg-dark text-light border-light';
        // Saved templates are keyed by name, so the name is stored on each button as a DOM property
        // (never spliced into markup) and the template is looked up from it at click time.
        li.innerHTML = `
          <span><strong data-slot="name"></strong> — <em data-slot="type"></em> • AC: ${escHtml(c.ac)} • HP: ${escHtml(c.maxHP)}</span>
          <div class="d-flex gap-2">
            <button class="btn btn-sm btn-outline-light" data-act="load">Load</button>
            <button class="btn btn-sm btn-outline-success" data-act="add">Add</button>
            <button class="btn btn-sm btn-outline-danger" data-act="del">Delete</button>
          </div>`;
        li.querySelector('[data-slot="name"]').textContent = c.name;
        li.querySelector('[data-slot="type"]').textContent = c.type;
        li.querySelectorAll('button[data-act]').forEach(b => { b.dataset.name = c.name; });
        ul.appendChild(li);
      });
    ul.querySelectorAll('button[data-act]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const name = btn.dataset.name;
        const c = getSaved().find(x=>x.name===name);
        if (!c) return;
        if (btn.dataset.act==='load'){
          $('character-name').value = c.name;
          $('initiative-roll').value = c.initiative||0;
          $('character-health').value = c.maxHP||0;
          $('character-ac').value = c.ac||0;
          $('character-type').value = c.type||'PC';
        } else if (btn.dataset.act==='add'){
          const nc = normalizeChar({...c, id: createCharId(), currentHP:c.maxHP});
          characters.push(nc);
          maybeSortByInitiative();
          buildTable();
        } else if (btn.dataset.act==='del'){
          removeSavedByName(name);
        }
      });
    });
  }
  // Saved template form
  $('save-character-btn').addEventListener('click', ()=>{
    const name = $('save-name').value.trim();
    const maxHP = parseWholeNumber($('save-health').value);
    const ac = parseWholeNumber($('save-ac').value);
    const type = $('save-type').value;
    if (!name || maxHP === null || ac === null || maxHP < 0 || ac < 0) { alert('Please enter valid Name, Max HP, and AC.'); return; }
    addSavedTemplate({ name, maxHP, ac, type, initiative:0 });
    $('save-name').value=''; $('save-health').value=''; $('save-ac').value='';
  });
  $('saved-search').addEventListener('input', buildSavedUI);
  $('saved-type-filter').addEventListener('change', buildSavedUI);
  $('clear-saved-btn').addEventListener('click', ()=>{
    if(confirm('Delete ALL saved character templates?')) clearSavedAll();
  });
  $('loadCharacterSelect').addEventListener('change', function(){
    const c = getSaved().find(x=>x.name===this.value); if(!c) return;
    $('character-name').value = c.name;
    $('initiative-roll').value = c.initiative||0;
    $('character-health').value = c.maxHP||0;
    $('character-ac').value = c.ac||0;
    $('character-type').value = c.type||'PC';
  });
  $('load-to-form-btn').addEventListener('click', ()=>{
    const sel = $('loadCharacterSelect'); if (!sel.value || sel.selectedIndex===0) return alert('Pick a saved character first.');
    const c = getSaved().find(x=>x.name===sel.value); if(!c) return;
    $('character-name').value = c.name;
    $('initiative-roll').value = c.initiative||0;
    $('character-health').value = c.maxHP||0;
    $('character-ac').value = c.ac||0;
    $('character-type').value = c.type||'PC';
  });
    $('add-to-tracker-btn').addEventListener('click', ()=>{
    const sel = $('loadCharacterSelect');
    if (!sel.value || sel.selectedIndex === 0) return alert('Pick a saved character first.');
    const c = getSaved().find(x => x.name === sel.value);
    if (!c) return;

    const raw = {
      ...c,
      id: createCharId(),   
      currentHP: c.maxHP,
      concDamagePending: 0
    };

    characters.push(normalizeChar(raw));
    maybeSortByInitiative();
    buildTable();
  });
// ---------- Dice ----------
function addToHistory(text){
  diceHistory.unshift({ text, timestamp: new Date().toLocaleTimeString() });
  buildDiceHistory();
  persistLocal();
}
function buildDiceHistory(){
  const wrap = $('dice-history-log'); wrap.innerHTML='';
  diceHistory.forEach(entry=>{
    const div = document.createElement('div');
    div.className = 'border-bottom pb-1 mb-1';
    const stamp = document.createElement('strong');
    stamp.textContent = entry.timestamp;
    div.append(stamp, `: ${entry.text}`); // text nodes: history is persisted and can be imported
    wrap.appendChild(div);
  });
}
// Dice rules (parsing, keep-high/low, multi-term expressions) live in the shared engine,
// js/modules/dice-engine.js, which initiative.html loads before this script. This file only turns
// the engine's plain results into the text and history entries shown here.
function formatParts(parts){
  return parts.map(p=>{
    if (p.type==='mod') return `${p.n>=0?'+':''}${p.n}`;
    const head = `${p.sign<0?'-':''}${p.count}d${p.sides}${p.keepN?`k${p.keepDir}${p.keepN}`:''}`;
    return `${head} [${p.rolls.join(', ')}]${p.keepN?` → kept [${p.kept.join(', ')}]`:''}`;
  }).join(' ');
}
function showRoll(total, detailText){
  const el = document.querySelector('#rollToast .toast-body');
  // detailText can echo the user's typed dice expression: text only.
  const detail = document.createElement('div');
  detail.className = 'small opacity-75 mt-1';
  detail.textContent = detailText || '';
  el.replaceChildren(`🎲 ${total}`, detail);
  const toastEl = document.getElementById('rollToast');
  // Ensure autohide + short delay every time
  const t = new bootstrap.Toast(toastEl, { autohide: true, delay: 900 });
  t.show();
}
// Quick buttons now use the expression roller too
document.querySelectorAll('.dice-btn').forEach(btn=>{
  btn.addEventListener('click', function(){
    const sides = parseInt(this.dataset.dice,10);
    const r = DiceEngine.rollDiceExpression(`1d${sides}`);
    const line = `Rolled 1d${sides}: [${r.parts[0].rolls.join(', ')}] = ${r.total}`;
    $('dice-result').textContent = `🎲 ${line}`;
    showRoll(r.total, `1d${sides}`);
    addToHistory(line);
  });
});
// Advantage / Disadvantage (assume plain d20)
$('roll-adv').addEventListener('click', ()=>{
  const r = DiceEngine.rollDiceExpression('2d20kh1');
  const p = r.parts[0];
  const line = `Advantage (2d20kh1): [${p.rolls.join(', ')}] → kept [${p.kept.join(', ')}] = ${r.total}`;
  $('dice-result').textContent = `🎲 ${line}`;
  showRoll(r.total, 'Advantage');
  addToHistory(line);
});
$('roll-dis').addEventListener('click', ()=>{
  const r = DiceEngine.rollDiceExpression('2d20kl1');
  const p = r.parts[0];
  const line = `Disadvantage (2d20kl1): [${p.rolls.join(', ')}] → kept [${p.kept.join(', ')}] = ${r.total}`;
  $('dice-result').textContent = `🎲 ${line}`;
  showRoll(r.total, 'Disadvantage');
  addToHistory(line);
});
// Custom input supports multi-terms & kh/kl
$('roll-custom-dice').addEventListener('click', function(){
  const input = $('custom-dice-input').value.trim();
  if (!input) return;
  // little sugar: allow "adv" / "dis" as shortcuts
  let expr = input.toLowerCase();
  if (expr === 'adv') expr = '2d20kh1';
  if (expr === 'dis') expr = '2d20kl1';
  try{
    const r = DiceEngine.rollDiceExpression(expr);
    if (!r) throw new Error("Invalid dice expression."); // shown as the format help below
    const details = formatParts(r.parts);
    const line = `Rolled ${expr}: ${details} = ${r.total}`;
    $('dice-result').textContent = `🎲 ${line}`;
    showRoll(r.total, expr);
    addToHistory(line);
  }catch(e){
    // A limit (too many dice, too many sides, numbers too large) is named; unreadable text gets the examples.
    const problem = DiceEngine.describeDiceProblem(expr);
    alert(problem && problem.code !== 'malformed' && problem.code !== 'empty'
      ? problem.message
      : "Invalid format.\nExamples:\n  2d6+3\n  2d6+1d4+3\n  4d6kh3 (keep highest 3)\n  2d20kl1 (disadvantage)");
  }
});
$('clear-dice-history').addEventListener('click', ()=>{
  if (confirm("Clear all dice history?")) { diceHistory = []; buildDiceHistory(); persistLocal(); }
});
  // ---------- Helpers ----------
  function hpClass(percent){
    if (percent <= 0) return 'bg-secondary text-light'; 
    if (percent <= 25) return 'bg-danger text-light';
    if (percent <= 50) return 'bg-warning text-dark';
    if (percent <= 75) return 'bg-orange text-dark';
    return 'bg-success text-light';
  }
  function maybeSortByInitiative() {
    // Same comparator as sortByInitiative() in js/modules/initiative-calculations.js
    // (that one returns a new array; this sorts in place). See queueConcentrationCheck()
    // above for why that module isn't imported directly into this classic script.
    if ($('lockOrderToggle')?.checked) return;
    const active = characters[currentTurn] || null;  // remember who is active
    characters.sort((a, b) => b.initiative - a.initiative);
    if (active) {
      const idx = characters.indexOf(active);
      currentTurn = (idx === -1) ? 0 : idx;
    }
  }
  
  function statusTooltipText(c){
    const parts = [];
    if (c.concentration) parts.push('Concentration: ON');
    if (c.status.length){
      parts.push('Effects:');
      c.status.forEach(s=> parts.push(`- ${s.name}${typeof s.remaining==='number' ? ` (${s.remaining})` : ''}`));
    }else{
      parts.push('Effects: none');
    }
    return parts.join('\n');
  }
  // Prompts are answered later (after further edits, re-sorts, deletes, undo), so the queue holds
  // the combatant's stable id, never an array position.
  function enqueueConcentrationPrompt(id, dmg, dc) {
    concQueue.push({ id, dmg, dc });
    if (!concPromptActive) drainConcentrationQueue();
  }
  function drainConcentrationQueue() {
    if (!concQueue.length) { concPromptActive = false; concActivePrompt = null; return; }
    concPromptActive = true;

    const item = concQueue.shift();
    const c = getCharacterById(item.id);
    if (!c) return drainConcentrationQueue(); // character deleted
    concActivePrompt = item;

    // Fill toast contents
    document.getElementById('concToastName').textContent = c.name;
    const strong = v => { const s = document.createElement('strong'); s.textContent = String(v); return s; };
    document.getElementById('concToastMsg').replaceChildren(
      'Took ', strong(item.dmg), ' damage this turn. DC = ', strong(item.dc), ' (max(10, ⌊damage/2⌋)).'
    );

    // Stash the character id on buttons for handlers
    const passBtn = document.getElementById('concPassBtn');
    const failBtn = document.getElementById('concFailBtn');
    passBtn.dataset.characterId = item.id;
    failBtn.dataset.characterId = item.id;
    passBtn.dataset.dmg = String(item.dmg);
    passBtn.dataset.dc = String(item.dc);
    failBtn.dataset.dmg = String(item.dmg);
    failBtn.dataset.dc = String(item.dc);
    passBtn.disabled = false;
    failBtn.disabled = false;
    const closeBtn = document.getElementById('concCloseBtn');
    if (closeBtn) closeBtn.disabled = false;
  
    // Show toast
    concToast.show();
  }
  // Button handlers (bind once). A prompt leaves the screen exactly once: the first Pass, Fail or X takes it
  // off concActivePrompt and disables the controls, so a double click (or Pass then Fail, or repeated X)
  // finds nothing to resolve and hides the toast only once. Bootstrap would otherwise start one hide
  // transition per click, and each completion would dismiss whatever prompt is showing by then.
  // `passed` is true (Pass), false (Fail) or null (dismissed with X: no result is logged, and the check is
  // not asked again, because its pending damage was already taken off the combatant when it was queued).
  function resolveConcentrationPrompt(passed) {
    const item = concActivePrompt;
    if (!item) return;
    concActivePrompt = null;
    ['concPassBtn', 'concFailBtn', 'concCloseBtn'].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = true;
    });
    const c = getCharacterById(item.id);
    if (c && passed !== null) {
      c.concDamagePending = 0;
      if (!passed) c.concentration = false; // auto-break
      logEvent({
        type: 'concentration',
        summary: passed ? 'Concentration Check Passed' : 'Concentration Check Failed',
        targetId: c.id,
        targetName: c.name,
        source: 'concentration-check',
        details: `Damage ${item.dmg} • DC ${item.dc}`,
        concentration: passed ? 'Maintained concentration' : 'Concentration lost'
      });
    }
    if (passed === false) buildTable();     // reflect star-off immediately
    concToast.hide();
    // The next prompt is drained by the toast's hidden handler below, once this one has finished fading
    // out (a show() that lands mid-fade is undone by the hide's completion). If the toast was not
    // showing there will be no hidden event, so drain now.
    if (!concToastEl?.classList.contains('show')) drainConcentrationQueue();
  }
  concToastEl?.addEventListener('hidden.bs.toast', () => drainConcentrationQueue());
  document.getElementById('concPassBtn')?.addEventListener('click', () => resolveConcentrationPrompt(true));
  document.getElementById('concFailBtn')?.addEventListener('click', () => resolveConcentrationPrompt(false));
  document.getElementById('concCloseBtn')?.addEventListener('click', () => resolveConcentrationPrompt(null));
  function safeHpPercent(c){
    // MaxHP can be 0 (e.g., lair actions, traps, narrative tokens)
    if (!Number.isFinite(c.maxHP) || c.maxHP <= 0) return 0;
    const p = Math.round((c.currentHP / c.maxHP) * 100);
    return Number.isFinite(p) ? Math.max(0, Math.min(100, p)) : 0;
  }
  function escapeRegExp(str){ return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function baseNameOf(name){
    // strip " (copy)" and a trailing integer like " 2"
    return name.replace(/\s*\(copy\)$/i,'').replace(/\s+\d+$/,'').trim();
  }
  function nextNumberedName(base){
    // Find the max used numeric suffix for this base; next will be max+1 (or 2 if only the base exists)
    let maxNum = 1; // base alone counts as "1"
    const re = new RegExp('^' + escapeRegExp(base) + '\\s+(\\d+)$', 'i');
  
    characters.forEach(c => {
      const nm = (c.name || '').trim();
      if (nm.toLowerCase() === base.toLowerCase()) {
        maxNum = Math.max(maxNum, 1);
        return;
      }
      const m = nm.match(re);
      if (m) {
        const n = parseInt(m[1], 10);
        if (!Number.isNaN(n)) maxNum = Math.max(maxNum, n);
      }
    });
  
    return `${base} ${maxNum + 1}`;
  }
  function renderStatusHtml(c) {
    const concChip = c.concentration
      ? `<span class="status-chip conc-chip" title="Concentration">
           <i class="bi bi-star-fill"></i>
         </span>`
      : '';
       
    const effectChips = c.status.map(s => {
      const rem = (typeof s.remaining === 'number')
        ? ` data-remaining="${escHtml(s.remaining)}"`
        : '';
      return `<span class="status-chip"${rem} title="${escHtml(s.name)}">${escHtml(s.icon)}</span>`;
    }).join('');
  
    if (!concChip && !effectChips) {
      return '<span class="text-secondary" style="opacity:.6;">—</span>';
    }
  
    return concChip + effectChips;
  }
    // ---------- Combat log utilities ----------
    function getTurnContext() {
      const acting = characters[currentTurn];
      return {
        round: combatRound,
        turnIndex: characters.length ? currentTurn : null,
        turnName: acting?.name || null,
        turnId: acting?.id || null,
        actorName: acting?.name || null
      };
    }

    function formatSourceLabel(src) {
      const map = {
        'quick-adjust': 'Quick Adjust',
        'manual-input': 'Manual Edit',
        'bulk-hp': 'Bulk HP',
        'temp-hp': 'Temp HP',
        'status-modal': 'Status Modal',
        'status-auto': 'Auto Tick',
        'death-save': 'Death Save',
        'concentration': 'Concentration',
        'concentration-check': 'Conc. Check',
        'reaction': 'Reaction',
        'legendary-action': 'Legendary Action'
      };
      return map[src] || (src ? src.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Manual');
    }

    function logEvent(detail = {}) {
      const ctx = getTurnContext();
      const entry = {
        id: window.crypto?.randomUUID ? crypto.randomUUID() : `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        ...ctx,
        type: detail.type || 'info',
        summary: detail.summary || detail.type || 'Event',
        targetId: detail.targetId || null,
        targetName: detail.targetName || null,
        actorName: detail.actorName || ctx.actorName || null,
        hpBefore: detail.hpBefore ?? null,
        hpAfter: detail.hpAfter ?? null,
        thpBefore: detail.thpBefore ?? null,
        thpAfter: detail.thpAfter ?? null,
        hpDelta: detail.hpDelta ?? ((detail.hpBefore != null && detail.hpAfter != null) ? detail.hpAfter - detail.hpBefore : null),
        thpDelta: detail.thpDelta ?? ((detail.thpBefore != null && detail.thpAfter != null) ? detail.thpAfter - detail.thpBefore : null),
        details: detail.details || '',
        deathSaves: detail.deathSaves || null,
        statusPayload: detail.statusPayload || null,
        concentration: detail.concentration ?? null,
        sources: Array.isArray(detail.sources)
          ? detail.sources.filter(Boolean)
          : [detail.source || 'manual'].filter(Boolean)
      };

      combatLog.push(entry);
      if (combatLog.length > COMBAT_LOG_LIMIT) combatLog.shift();
      buildCombatLog();
      persistLocal();
    }

    function logHpChange(target, payload = {}) {
      if (!target) return;
      logEvent({
        type: payload.type || (payload.hpAfter < payload.hpBefore ? 'damage' : 'heal'),
        summary: payload.summary || (payload.type === 'temp' ? 'Temp HP Adjust' : (payload.hpAfter < payload.hpBefore ? 'Damage' : 'Heal')),
        targetId: target.id,
        targetName: target.name,
        hpBefore: payload.hpBefore,
        hpAfter: payload.hpAfter,
        thpBefore: payload.thpBefore,
        thpAfter: payload.thpAfter,
        source: payload.source,
        details: payload.details,
        deathSaves: payload.deathSaves,
        concentration: payload.concentration
      });
    }

    function applyHpDelta(id, delta, options = {}) {
      if (!Number.isFinite(delta) || delta === 0) return;
      const c = getCharacterById(id);
      if (!c) return;

      if (!options.skipHistory) {
        const histLabel = options.history || `HP ${delta >= 0 ? '+' : ''}${delta} for ${c.name}`;
        pushHistory(histLabel);
      }

      const beforeHP = c.currentHP;
      const beforeTHP = c.tempHP || 0;
      let usedThp = 0;

      if (delta < 0) {
        let dmg = -delta;
        usedThp = Math.min(c.tempHP || 0, dmg);
        c.tempHP = (c.tempHP || 0) - usedThp;
        dmg -= usedThp;
        if (dmg > 0) {
          const prev = c.currentHP;
          c.currentHP = Math.max(0, Math.min(c.maxHP, c.currentHP - dmg));
          const taken = Math.max(0, prev - c.currentHP);
          if (taken > 0 && c.concentration) c.concDamagePending = (c.concDamagePending || 0) + taken;
        }
      } else {
        c.currentHP = Math.max(0, c.currentHP + delta);
        if (c.currentHP > 0) c.deathSaves = { s: 0, f: 0, stable: false };
        elevateMaxHp(c);
      }

      const afterHP = c.currentHP;
      const afterTHP = c.tempHP || 0;
      if (beforeHP === afterHP && beforeTHP === afterTHP) {
        buildTable();
        return;
      }

      const hpLoss = Math.max(0, beforeHP - afterHP);
      const hpGain = Math.max(0, afterHP - beforeHP);
      const detailBits = [];
      if (usedThp) detailBits.push(`${usedThp} absorbed by THP`);
      if (beforeHP > 0 && afterHP <= 0) detailBits.push('Dropped to 0 HP');
      if (beforeHP <= 0 && afterHP > 0) detailBits.push('Back above 0 HP (death saves reset)');
      if (options.extraDetails) detailBits.push(options.extraDetails);

      const summary = options.summary || (delta < 0
        ? `Damage ${hpLoss + usedThp}`
        : `Heal ${hpGain}`);

      logHpChange(c, {
        type: delta < 0 ? 'damage' : 'heal',
        summary,
        hpBefore: beforeHP,
        hpAfter: afterHP,
        thpBefore: beforeTHP,
        thpAfter: afterTHP,
        source: options.source || 'quick-adjust',
        details: detailBits.length ? detailBits.join(' • ') : undefined,
        deathSaves: (beforeHP <= 0 && afterHP > 0) ? { ...c.deathSaves } : undefined
      });

      buildTable();
    }

    function buildCombatLog() {
      const accordion = $('combat-log-accordion');
      const emptyState = $('combat-log-empty');
      const countEl = $('combat-log-count');
      if (countEl) countEl.textContent = combatLog.length;
      if (!accordion || !emptyState) return;

      if (!combatLog.length) {
        accordion.innerHTML = '';
        emptyState.classList.remove('d-none');
        return;
      }

      emptyState.classList.add('d-none');

      // Log entries are persisted, imported and synced from other tabs, so every field is untrusted:
      // group by the round's string form (a non-numeric round must not break the lookup), keep element
      // ids index-based, and put entry values into the DOM as text only.
      const grouped = combatLog.reduce((acc, entry) => {
        const key = String(entry.round ?? '—');
        if (!acc.has(key)) acc.set(key, []);
        acc.get(key).push(entry);
        return acc;
      }, new Map());

      const rounds = [...grouped.keys()].sort((a, b) => {
        const na = Number(a), nb = Number(b);
        const fa = a !== '—' && Number.isFinite(na), fb = b !== '—' && Number.isFinite(nb);
        if (fa && fb) return nb - na;
        return fa ? -1 : fb ? 1 : 0; // numbered rounds first, newest first
      });

      accordion.innerHTML = '';

      rounds.forEach((roundKey, idx) => {
        const entries = grouped.get(roundKey).slice().sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
        const collapseId = `combat-log-round-${idx}`;
        const wrapper = document.createElement('div');
        wrapper.className = 'accordion-item bg-dark border-secondary';
        wrapper.innerHTML = `
          <h2 class="accordion-header" id="${collapseId}-header">
            <button class="accordion-button ${idx === 0 ? '' : 'collapsed'} bg-dark text-light" type="button" data-bs-toggle="collapse" data-bs-target="#${collapseId}" aria-expanded="${idx === 0}">
              <span data-slot="round"></span> <span class="badge bg-secondary ms-2">${entries.length} entries</span>
            </button>
          </h2>
          <div id="${collapseId}" class="accordion-collapse collapse ${idx === 0 ? 'show' : ''}" data-bs-parent="#combat-log-accordion">
            <div class="accordion-body p-0">
              <div class="table-responsive">
                <table class="table table-sm table-dark table-striped mb-0">
                  <thead>
                    <tr>
                      <th style="min-width: 120px;">Turn</th>
                      <th style="min-width: 140px;">Action Owner</th>
                      <th style="min-width: 140px;">Target</th>
                      <th style="min-width: 160px;">Action</th>
                      <th style="min-width: 110px;">HP</th>
                      <th style="min-width: 110px;">THP</th>
                      <th style="min-width: 200px;">Details</th>
                      <th style="min-width: 120px;">Source</th>
                      <th style="min-width: 110px;">Logged</th>
                    </tr>
                  </thead>
                  <tbody></tbody>
                </table>
              </div>
            </div>
          </div>`;
        wrapper.querySelector('[data-slot="round"]').textContent = `Round ${roundKey}`;

        const tbody = wrapper.querySelector('tbody');
        entries.forEach(entry => {
          const turnLabel = (entry.turnName ?? '—') + (Number.isFinite(entry.turnIndex) ? ` (#${(entry.turnIndex ?? 0) + 1})` : '');
          const hpText = (entry.hpBefore != null && entry.hpAfter != null)
            ? `${entry.hpBefore} → ${entry.hpAfter}${entry.hpDelta != null && entry.hpDelta !== 0 ? ` (${entry.hpDelta > 0 ? '+' : ''}${entry.hpDelta})` : ''}`
            : '—';
          const thpText = (entry.thpBefore != null && entry.thpAfter != null)
            ? `${entry.thpBefore} → ${entry.thpAfter}${entry.thpDelta != null && entry.thpDelta !== 0 ? ` (${entry.thpDelta > 0 ? '+' : ''}${entry.thpDelta})` : ''}`
            : '—';
          const detailText = [entry.details, entry.statusPayload, entry.deathSaves ? `Death Saves — S:${entry.deathSaves.s} F:${entry.deathSaves.f}${entry.deathSaves.stable ? ' (Stable)' : ''}` : '', entry.concentration ?? '']
            .filter(Boolean)
            .join(' • ');
          const sources = Array.isArray(entry.sources) ? entry.sources : [];
          let loggedTime = '—';
          if (entry.timestamp) {
            const entryDate = new Date(entry.timestamp);
            const today = new Date();
            const sameDay = entryDate.toDateString() === today.toDateString();
            const timePart = entryDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            if (sameDay) {
              loggedTime = timePart;
            } else {
              const datePart = entryDate.toLocaleDateString([], { month: 'short', day: 'numeric' });
              loggedTime = `${datePart} ${timePart}`;
            }
          }

          const row = document.createElement('tr');
          const cell = text => {
            const td = document.createElement('td');
            td.textContent = String(text);
            return td;
          };
          const sourceCell = document.createElement('td');
          sources.forEach(flag => {
            const badge = document.createElement('span');
            badge.className = 'badge bg-secondary me-1';
            badge.textContent = formatSourceLabel(String(flag));
            sourceCell.appendChild(badge);
          });
          if (!sources.length) sourceCell.textContent = '—';
          row.append(
            cell(turnLabel),
            cell(entry.actorName || entry.turnName || '—'),
            cell(entry.targetName || '—'),
            cell(entry.summary ?? ''),
            cell(hpText),
            cell(thpText),
            cell(detailText || '—'),
            sourceCell,
            cell(loggedTime)
          );
          tbody.appendChild(row);
        });

        accordion.appendChild(wrapper);
      });
    }
  // ---------- Combatant list interactions (delegated) ----------
  // buildTable() replaces the desktop table body and the mobile card list wholesale, so their
  // controls are not wired one by one. Each of the two stable containers gets one listener per
  // event type, attached once at boot (wireCombatantListEvents): buttons route by data-action,
  // inline editors by data-field, and the combatant is always resolved at event time from
  // data-character-id via getCharacterById(), never from position or a render-time closure.
  // Integer value of numeric text, or null when the text is not a plain integer. Accepted: optional
  // surrounding whitespace, an optional sign, digits ("020" is 20). Everything else is rejected rather
  // than reinterpreted: empty, "20abc", "20.7" and exponent forms such as "1e3" (parseInt would cut
  // those to 20, 20 and 1). Null means a rejected edit, not 0: the caller restores the model value.
  function parseWholeNumber(text) {
    const t = String(text ?? '').trim();
    if (!/^[+-]?\d+$/.test(t)) return null;
    const n = parseInt(t, 10);
    return Number.isSafeInteger(n) ? n : null; // 30 digits would come back as 1e+29
  }
  // A stored or imported value, which can be a JSON number or text. Text follows the editors' strict
  // rule (parseWholeNumber: "12.5", "1e3", "0x10" are refused). A number is already a number, not
  // something a person typed, so a finite one is truncated (45.5 -> 45) rather than thrown away: other
  // pages hand over whatever their own fields held, and an older save can hold a fraction. NaN,
  // Infinity, integers too large to store exactly, booleans and everything else give `fallback`.
  function toWholeNumber(value, fallback) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return fallback;
      const n = Math.trunc(value) || 0; // (-0.5 truncates to -0; store 0)
      return Number.isSafeInteger(n) ? n : fallback;
    }
    if (typeof value === 'string') return parseWholeNumber(value) ?? fallback;
    return fallback;
  }
  function updateDeathState(c) {
    // cap and derive "stable" at 3 successes, no auto-death to keep it GM-controlled
    c.deathSaves.s = Math.min(3, Math.max(0, c.deathSaves.s|0));
    c.deathSaves.f = Math.min(3, Math.max(0, c.deathSaves.f|0));
    if (c.deathSaves.s >= 3) { c.deathSaves.stable = true; }
  }
  function readPrecisionAmount(triggerEl) {
    const wrap = triggerEl.closest('.precision-control');
    const input = wrap ? wrap.querySelector('.precision-amount') : null;
    if (!input) return { amount: 0, input: null };
    // A positive whole number, or 0 (refused by the caller). A negative entry is refused, not flipped:
    // "-5" in the damage box must not quietly deal 5.
    const raw = parseWholeNumber(input.value);
    return { amount: raw !== null && raw > 0 ? raw : 0, input };
  }
  function applyPrecisionAdjust(c, el, sign) {
    const { amount, input } = readPrecisionAmount(el);
    if (!amount) { alert('Enter a positive amount to apply.'); return; }
    const name = c.name || 'Target';
    if (input) input.value = '';
    applyHpDelta(c.id, sign * amount, {
      source: 'precision-adjust',
      history: `${sign < 0 ? 'Damage' : 'Heal'} ${amount} for ${name}`,
      extraDetails: sign < 0 ? 'Precision damage' : 'Precision heal'
    });
  }

  // Each action receives the combatant resolved from the clicked control's data-character-id
  // (already known to exist) and the control itself.
  const combatantActions = {
    hit(c, el) {
      applyHpDelta(c.id, +el.dataset.delta, { source: 'quick-adjust' });
    },
    'precision-damage'(c, el) { applyPrecisionAdjust(c, el, -1); },
    'precision-heal'(c, el) { applyPrecisionAdjust(c, el, 1); },
    'temp-hp'(c, el) {
      const d = +el.dataset.delta;
      const beforeTHP = c.tempHP || 0;
      pushHistory(`TempHP ${d>=0?'+':''}${d} for ${c.name}`);
      c.tempHP = Math.max(0, (c.tempHP||0) + d);
      const afterTHP = c.tempHP || 0;
      if (beforeTHP !== afterTHP) {
        logHpChange(c, {
          type: 'temp',
          summary: `Temp HP ${afterTHP - beforeTHP >= 0 ? '+' : ''}${afterTHP - beforeTHP}`,
          hpBefore: c.currentHP,
          hpAfter: c.currentHP,
          thpBefore: beforeTHP,
          thpAfter: afterTHP,
          source: 'temp-hp'
        });
      }
      buildTable();
    },
    'death-save'(c, el) {
      const kind = el.dataset.kind; // 's' or 'f'
      const isDowned = (c.maxHP > 0 && c.currentHP <= 0);
      if (!isDowned) return; // only when actually downed
      const prevDS = { ...c.deathSaves };
      pushHistory(`Death Save +${kind.toUpperCase()} for ${c.name}`);
      if (kind === 's') c.deathSaves.s = Math.min(3, (c.deathSaves.s||0) + 1);
      else c.deathSaves.f = Math.min(3, (c.deathSaves.f||0) + 1);
      updateDeathState(c);
      logEvent({
        type: 'death-save',
        summary: kind === 's' ? '+ Success' : '+ Failure',
        targetId: c.id,
        targetName: c.name,
        source: 'death-save',
        details: `S:${c.deathSaves.s} • F:${c.deathSaves.f}${c.deathSaves.stable ? ' • Stable' : ''}`,
        deathSaves: { ...c.deathSaves }
      });
      if (!prevDS.stable && c.deathSaves.stable) {
        logEvent({
          type: 'death-save',
          summary: 'Stabilized',
          targetId: c.id,
          targetName: c.name,
          source: 'death-save',
          details: 'Reached 3 successes (Stable)',
          deathSaves: { ...c.deathSaves }
        });
      }
      buildTable();
    },
    'death-save-reset'(c) {
      pushHistory(`Death Saves reset for ${c.name}`);
      c.deathSaves = { s:0, f:0, stable:false };
      logEvent({
        type: 'death-save',
        summary: 'Death Saves Reset',
        targetId: c.id,
        targetName: c.name,
        source: 'death-save',
        details: 'Cleared successes and failures',
        deathSaves: { ...c.deathSaves }
      });
      buildTable();
    },
    notes(c) {
      modalCharacterId = c.id;
      $('notesModalLabel').textContent = `Notes — ${c.name}`;
      $('notes-text').value = c.notes || '';
      if (notesModal) {
        notesModal.show();
      } else {
        const modalEl = document.getElementById('notesModal');
        const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
        modal.show();
      }
    },
    concentration(c) {
      pushHistory(`Toggle Concentration for ${c.name}`);
      c.concentration = !c.concentration;
      // Damage taken before this concentration started (or after it ended) should never
      // carry over into a check for a different spell.
      c.concDamagePending = 0;
      logEvent({
        type: 'concentration',
        summary: c.concentration ? 'Concentration On' : 'Concentration Off',
        targetId: c.id,
        targetName: c.name,
        source: 'concentration',
        concentration: c.concentration ? 'Maintaining concentration' : 'Concentration dropped'
      });
      buildTable();
    },
    reaction(c) {
      pushHistory(`Toggle Reaction for ${c.name}`);
      c.reactionUsed = !c.reactionUsed;
      logEvent({
        type: 'action',
        summary: c.reactionUsed ? 'Reaction Used' : 'Reaction Restored',
        targetId: c.id,
        targetName: c.name,
        source: 'reaction',
        details: c.reactionUsed ? 'Reaction marked as used' : 'Reaction manually restored'
      });
      buildTable();
    },
    'legendary-use'(c) {
      if (c.legendaryActions.remaining <= 0) return;
      pushHistory(`Use Legendary Action for ${c.name}`);
      c.legendaryActions.remaining = Math.max(0, c.legendaryActions.remaining - 1);
      logEvent({
        type: 'action',
        summary: `Legendary Action Used`,
        targetId: c.id,
        targetName: c.name,
        source: 'legendary-action',
        details: `${c.legendaryActions.remaining}/${c.legendaryActions.max} remaining`
      });
      buildTable();
    },
    'legendary-reset'(c) {
      pushHistory(`Reset Legendary Actions for ${c.name}`);
      c.legendaryActions.remaining = c.legendaryActions.max;
      logEvent({
        type: 'action',
        summary: `Legendary Actions Reset`,
        targetId: c.id,
        targetName: c.name,
        source: 'legendary-action',
        details: `Restored to ${c.legendaryActions.max}/${c.legendaryActions.max}`
      });
      buildTable();
    },
    'legendary-disable'(c) {
      pushHistory(`Disable Legendary Actions for ${c.name}`);
      c.legendaryActions = { max: 0, remaining: 0 };
      logEvent({
        type: 'action',
        summary: `Legendary Actions Disabled`,
        targetId: c.id,
        targetName: c.name,
        source: 'legendary-action'
      });
      buildTable();
    },
    'legendary-enable'(c) {
      const raw = prompt(`Legendary Actions for ${c.name}\nEnter max (default: 3):`, '3');
      if (raw === null) return; // cancelled
      // Blank takes the default; anything else must be a whole number of at least 1 ("1e3", "0" and
      // "-2" used to become 3, 3 and 1 without a word).
      const val = raw.trim() === '' ? 3 : parseWholeNumber(raw);
      if (val === null || val < 1) { alert('Legendary Actions must be a whole number of at least 1.'); return; }
      pushHistory(`Enable Legendary Actions for ${c.name}`);
      c.legendaryActions = { max: val, remaining: val };
      logEvent({
        type: 'action',
        summary: `Legendary Actions Enabled`,
        targetId: c.id,
        targetName: c.name,
        source: 'legendary-action',
        details: `Set to ${val} legendary actions`
      });
      buildTable();
    },
    status(c) {
      openStatusModal(c.id);
    },
    duplicate(src) {
      const idx = getCharacterIndexById(src.id);

      pushHistory(`Duplicate ${src.name}`);
      const activeBefore = characters[currentTurn] || null;

      // Deep clone to avoid shared nested objects
      const copy = JSON.parse(JSON.stringify(src));

      // NEW: give the duplicate a *new* ID so it is never confused with the original
      copy.id = createCharId();

      // NEW: give it a clean name like "Goblin 2", "Goblin 3", etc.
      const base = baseNameOf(src.name || 'Unnamed');
      copy.name = nextNumberedName(base);

      // Optional but sensible: reset per-creature transient stuff
      copy.concDamagePending = 0;
      copy.deathSaves = { s: 0, f: 0, stable: false };
      copy.reactionUsed = false;
      if (copy.legendaryActions?.max > 0) {
        copy.legendaryActions = { max: copy.legendaryActions.max, remaining: copy.legendaryActions.max };
      }

      characters.splice(idx + 1, 0, normalizeChar(copy));
      // The insert can shift the active combatant's position; keep the turn on the same creature.
      if (activeBefore) currentTurn = Math.max(0, characters.indexOf(activeBefore));
      buildTable();
    },
    delete(target) {
      const idx = getCharacterIndexById(target.id);
      pushHistory(`Delete ${target.name}`);

      const deletingActive = (idx === currentTurn);

      characters.splice(idx, 1);

      if (!characters.length) {
        currentTurn = 0;
        combatRound = 1;
      } else if (deletingActive) {
        // keep pointer on "next" creature, or wrap
        if (currentTurn >= characters.length) currentTurn = 0;
      } else if (idx < currentTurn) {
        // list shrank before the active index
        currentTurn = Math.max(0, currentTurn - 1);
      }

      buildTable();
    },
    'move-up'(c) {
      const i = getCharacterIndexById(c.id);
      if (i <= 0) return;

      pushHistory('Reorder (up)');

      [characters[i - 1], characters[i]] = [characters[i], characters[i - 1]];

      // Adjust active index
      if (currentTurn === i) {
        currentTurn = i - 1;
      } else if (currentTurn === i - 1) {
        currentTurn = i;
      }

      buildTable();
    },
    'move-down'(c) {
      const i = getCharacterIndexById(c.id);
      if (i < 0 || i >= characters.length - 1) return;

      pushHistory('Reorder (down)');

      [characters[i + 1], characters[i]] = [characters[i], characters[i + 1]];

      // Adjust active index
      if (currentTurn === i) {
        currentTurn = i + 1;
      } else if (currentTurn === i + 1) {
        currentTurn = i;
      }

      buildTable();
    }
  };

  function handleCombatantClick(e) {
    // Every combatant action is a <button>; a data-action on anything else (an input, a span) is
    // never routed. Nested icons/spans inside a button still resolve to it through closest().
    const el = e.target.closest?.('button[data-action]');
    if (!el || !e.currentTarget.contains(el) || el.disabled) return;
    if (!Object.prototype.hasOwnProperty.call(combatantActions, el.dataset.action)) return;
    const c = getCharacterById(el.dataset.characterId);
    if (!c) return; // unknown/removed id: do nothing, never fall back to a position
    combatantActions[el.dataset.action](c, el);
  }

  // Inline editors commit when they lose focus; name and initiative also commit on Enter and
  // revert on Escape. The value shown when a field gained focus is kept on the input
  // (data-original) because a delegated handler has no per-input closure to hold it, and a field
  // only commits if its value differs from that. Leaving a field you did not change must never
  // write its rendered text back over newer state: another tab can save and re-render this list
  // while a field is focused, and Chromium then fires focusout on the input being removed.
  function isEdited(inp) {
    return inp.value !== (inp.dataset.original ?? inp.defaultValue);
  }
  function commitName(inp) {
    const c = getCharacterById(inp.dataset.characterId);
    if (!c) return false; // the combatant is gone: see commitInlineField
    const v = (inp.value || '').trim();
    if (v && v !== c.name) {
      pushHistory(`Rename ${c.name} → ${v}`);
      c.name = v;
      buildTable();
    } else {
      inp.value = c.name;
    }
  }
  function commitHp(inp) {
    const c = getCharacterById(inp.dataset.characterId);
    if (!c) return false; // the combatant is gone: see commitInlineField
    const oldHP = c.currentHP;
    const typed = parseWholeNumber(inp.value);
    if (typed === null) { inp.value = String(oldHP); return; } // rejected: keep the model value
    const newHP = Math.max(0, typed);
    if (newHP === oldHP) { inp.value = String(oldHP); return; } // nothing to write or re-render
    const beforeTHP = c.tempHP || 0;
    pushHistory(`HP set for ${c.name}`);
    if (newHP < oldHP) {
      if (c.concentration) {
        c.concDamagePending = (c.concDamagePending || 0) + (oldHP - newHP);
      }
    } else if (newHP > 0) {
      // Healing resets DS
      c.deathSaves = { s:0, f:0, stable:false };
    }
    c.currentHP = newHP;
    elevateMaxHp(c);
    const details = [];
    if (oldHP > 0 && newHP <= 0) details.push('Dropped to 0 HP');
    if (oldHP <= 0 && newHP > 0) details.push('Back above 0 HP (death saves reset)');
    logHpChange(c, {
      type: newHP < oldHP ? 'damage' : 'heal',
      summary: newHP < oldHP ? `Damage ${oldHP - newHP}` : `Heal ${newHP - oldHP}`,
      hpBefore: oldHP,
      hpAfter: newHP,
      thpBefore: beforeTHP,
      thpAfter: beforeTHP,
      source: 'manual-input',
      details: details.join(' • ') || undefined,
      deathSaves: (oldHP <= 0 && newHP > 0) ? { ...c.deathSaves } : undefined
    });
    buildTable();
  }
  function commitInitiative(inp) {
    const char = getCharacterById(inp.dataset.characterId);
    if (!char) return false; // the combatant is gone: see commitInlineField
    const newVal = parseWholeNumber(inp.value);
    if (newVal === null || newVal === char.initiative) {
      inp.value = String(char.initiative); // rejected or normalized ("020", "20.7"): show what is stored
      return;
    }
    pushHistory(`Set initiative for ${char.name}`);
    char.initiative = newVal;
    maybeSortByInitiative();
    buildTable();
  }
  const inlineFieldCommits = { name: commitName, hp: commitHp, initiative: commitInitiative };
  // Fields that also handle Enter/Escape. HP has no key handling on purpose: leaving it commits.
  const keyboardFields = ['name', 'initiative'];

  function inlineFieldOf(target) {
    if (target?.tagName !== 'INPUT') return null; // only real inputs are editors, whatever attributes another element carries
    const field = target.dataset.field;
    return field && Object.prototype.hasOwnProperty.call(inlineFieldCommits, field) ? field : null;
  }
  function commitInlineField(inp) {
    const field = inlineFieldOf(inp);
    if (!field || !isEdited(inp)) return;
    const before = inp.dataset.original ?? inp.defaultValue;
    // Pre-set the baseline: a commit that re-renders removes this input, and the focusout that
    // removal fires would otherwise see it as still edited and commit the same edit twice.
    inp.dataset.original = inp.value;
    if (inlineFieldCommits[field](inp) === false) {
      // The combatant this editor belongs to no longer exists (deleted, undone, or removed by another
      // tab before the edit was committed). Nothing is written and nobody else is touched; the typed
      // text must not stay on screen looking saved, so the field goes back to what it showed before
      // the edit and the list is redrawn from the model, which drops the orphaned row. (A running
      // render is already redrawing from the model.)
      // (The baseline goes back too, or the focusout that removing this editor fires would see the
      // restored text as an edit and run this again.)
      inp.value = before;
      inp.dataset.original = before;
      if (inp.isConnected && !rendering) buildTable({ save: false }); // nothing changed here: nothing to save
    }
    // If the input survived (rejected, normalized or no-op commit), the baseline is what it now shows.
    if (inp.isConnected) inp.dataset.original = inp.value;
  }
  function handleCombatantFocusIn(e) {
    // Captured once: focus can return to a field before its edit was committed, and re-reading the
    // value then would make the edit look like the original. Every commit path rewrites it after.
    if (inlineFieldOf(e.target)) e.target.dataset.original ??= e.target.value;
  }
  function handleCombatantFocusOut(e) {
    // Focus is moving to another control in a list (Tab, Shift+Tab, a click or a tap): let the move
    // finish before this commit's re-render replaces that control. The redraw runs in the next task,
    // with the control focused by then, so buildTable() moves focus to its re-rendered twin.
    if (listRootOf(e.relatedTarget) && !renderHold.focusMove) {
      renderHold.focusMove = true;
      setTimeout(() => { renderHold.focusMove = false; releaseRenderHold(); }, 0);
    }
    commitInlineField(e.target);
    releaseRenderHold(); // the edit is resolved (committed, rejected or unchanged): a held redraw may run
  }
  function handleCombatantKeydown(e) {
    const field = inlineFieldOf(e.target);
    if (!field || !keyboardFields.includes(field)) return;
    if (e.key === 'Enter') { e.preventDefault(); commitInlineField(e.target); releaseRenderHold(); }
    // Escape restores what the field showed when it gained focus; the blur that follows then finds it unedited.
    if (e.key === 'Escape') { e.target.value = e.target.dataset.original ?? e.target.defaultValue; e.target.blur(); }
  }
  // An editor put back to the value it had when focused (typed over and back, or cleared by a revert)
  // is no longer holding a redraw.
  function handleCombatantInput(e) {
    if (inlineFieldOf(e.target) && !isEdited(e.target)) releaseRenderHold();
  }

  // Attached once at boot to the two containers that survive every re-render (never from
  // buildTable), so repeated renders cannot stack handlers.
  function wireCombatantListEvents() {
    LIST_ROOT_IDS.forEach(id => {
      const root = $(id);
      if (!root) return;
      root.addEventListener('click', handleCombatantClick);
      root.addEventListener('keydown', handleCombatantKeydown);
      root.addEventListener('focusin', handleCombatantFocusIn);
      root.addEventListener('focusout', handleCombatantFocusOut);
      root.addEventListener('input', handleCombatantInput);
      root.addEventListener('pointerdown', e => { if (e.isPrimary && e.button === 0) renderHold.press = true; });
    });
    // A press ends with its click. The window listener runs after the list's own click handler (it is
    // the last stop of the bubble), so the action has already been applied to the model when the held
    // redraw runs. A press that produces no click ends on pointercancel (a touch scroll, or the browser
    // taking over for a native drag; a Sortable drag has its own hold, see renderHold.drag), and
    // pointerup's next-task check catches any other press without a click (a mouse click is dispatched
    // in the same task as its pointerup, so it runs first).
    const endPress = () => {
      if (!renderHold.press) return;
      renderHold.press = false;
      releaseRenderHold();
    };
    window.addEventListener('click', endPress);
    window.addEventListener('pointercancel', endPress);
    window.addEventListener('pointerup', () => { if (renderHold.press) setTimeout(endPress, 0); });
    // The notes modal's Save button is static too; bind it once instead of on every render.
    $('notes-save-btn')?.addEventListener('click', () => {
      const noteTarget = getCharacterById(modalCharacterId);
      modalCharacterId = null;
      if (!noteTarget) return;
      noteTarget.notes = $('notes-text').value;
      if (notesModal) {
        notesModal.hide();
      } else {
        const modalEl = document.getElementById('notesModal');
        const modal = bootstrap.Modal.getInstance(modalEl);
        modal?.hide();
      }
      persistLocal();
    });
  }
  // ---------- Build UI ----------
  // A render can be requested while one is already running: removing a focused editor fires focusout,
  // whose commit calls buildTable() again mid-render. Two interleaved renders both append their rows
  // (6 rows for 3 combatants), so a request that arrives mid-render only records that another is
  // needed; the running render finishes, then one fresh render runs from the current model.
  let rendering = false;
  let rerenderRequested = false;
  // A render replaces every row. Running one while focus is moving to another list control, or while a
  // press (mouse button or finger down) on a list is in progress, destroys the control the user is going
  // to: focus falls to <body>, and a click whose mousedown target was replaced is never delivered (edit
  // a field, then click -5 on another row: the -5 was lost). A render requested then (typically the
  // commit of the editor being left, or another tab's update) saves the model at once and redraws the
  // list when the move or press is over. Nothing else waits: the model is already current, and every
  // handler resolves its combatant by id, so a click on a not-yet-redrawn row still hits the right one.
  //
  // Two more reasons hold a redraw. A Sortable drag (`drag`): redrawing removes the row being dragged
  // and the drop is lost. And a focused list editor holding text the user has not committed: redrawing
  // removes it, and Chromium's focusout on the removed field would commit the half-typed value (a "1"
  // on the way to "15" becoming 1 HP). External state still loads into the model at once; the list
  // shows it when the edit is committed, cancelled or put back, and the commit then applies to the
  // newest model, changing only the edited field.
  const renderHold = { focusMove: false, press: false, drag: false, pending: false };
  function dirtyEditorFocused() {
    const el = document.activeElement;
    return !!(inlineFieldOf(el) && listRootOf(el) && isEdited(el));
  }
  function renderHeld() {
    return renderHold.focusMove || renderHold.press || renderHold.drag || dirtyEditorFocused();
  }
  function releaseRenderHold() {
    if (!renderHold.pending || renderHeld()) return;
    renderHold.pending = false;
    buildTable({ save: false }); // whatever changed was saved when the render was held
  }
  // `save: false` is for a render of state that came from storage (another tab's save): writing it
  // straight back is an echo that can only lose data, because between this tab reading the snapshot and
  // writing it the other tab may already have saved a newer one, which the echo would overwrite. A
  // request made during that render (an editor committing as it is removed) is a local change, so the
  // pass it triggers saves.
  function buildTable({ save = true } = {}){
    if (rendering) { rerenderRequested = true; return; }
    if (renderHeld()) {
      renderHold.pending = true;
      if (save) persistLocal();
      return;
    }
    renderHold.pending = false;
    const focusKey = listFocusKey(document.activeElement);
    rendering = true;
    try {
      let saveThisPass = save;
      do {
        rerenderRequested = false;
        renderCombatantList();
        if (saveThisPass) persistLocal();
        saveThisPass = true;
      } while (rerenderRequested);
    } finally {
      rendering = false; // a throwing render must not block every later one
      rerenderRequested = false;
    }
    restoreListFocus(focusKey);
  }
  // ---------- Focus across re-renders ----------
  // A render replaces the focused control with a new element. Focus is carried over by what the
  // control is (its list, combatant id, and kind), never by position, which a re-sort or another tab's
  // change can shift. If that combatant or control no longer exists, focus is left where it fell.
  const LIST_ROOT_IDS = ['initiative-order', 'mobile-initiative-order'];
  function listRootOf(el) {
    if (!el || el.nodeType !== 1) return null;
    return LIST_ROOT_IDS.map(id => $(id)).find(root => root && root !== el && root.contains(el)) || null;
  }
  function controlSignature(el) {
    return [el.tagName, el.dataset.field, el.dataset.action, el.dataset.delta, el.dataset.kind,
      el.classList.contains('precision-amount')].join('|');
  }
  function listFocusKey(el) {
    const root = listRootOf(el);
    if (!root || !el.dataset.characterId) return null;
    let selection = null; // caret/selection of a text field, kept if its text is unchanged
    try {
      if (typeof el.selectionStart === 'number') selection = [el.selectionStart, el.selectionEnd, el.value];
    } catch { /* a control without a text selection */ }
    return { root: root.id, id: el.dataset.characterId, sig: controlSignature(el), selection };
  }
  function restoreListFocus(key) {
    if (!key) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return; // focus is somewhere real: never take it
    const target = [...($(key.root)?.querySelectorAll('[data-character-id]') || [])]
      .find(el => el.dataset.characterId === key.id && controlSignature(el) === key.sig);
    if (!target) return;
    target.focus({ preventScroll: true });
    if (key.selection && target.value === key.selection[2]) {
      try { target.setSelectionRange(key.selection[0], key.selection[1]); } catch { /* not a text field */ }
    }
  }
  function renderCombatantList(){
    $('combat-round').textContent = combatRound;
    const tableBody = $('initiative-order');
    const mobileBody = $('mobile-initiative-order');
    tableBody.innerHTML = '';
    mobileBody.innerHTML = '';
    characters.forEach((c,i)=>{
      // const pct = Math.max(0, Math.round((c.currentHP / c.maxHP) * 100));
      const pct = safeHpPercent(c);
      const isDowned = (c.maxHP > 0 && c.currentHP <= 0);
      const isDead = isDowned && (c.deathSaves?.f || 0) >= 3;
      const isOnDeck = characters.length > 1 && i === (currentTurn + 1) % characters.length;
      const laMax = c.legendaryActions?.max ?? 0;
      const laRem = c.legendaryActions?.remaining ?? 0;
      // `i` below is display position only (active turn / on-deck); handlers target `cid`.
      const cid = escHtml(c.id);
      // Desktop row
      const tr = document.createElement('tr');
      tr.dataset.characterId = c.id;
      tr.dataset.type = c.type;
      if (i === currentTurn) tr.classList.add('active-turn');
      if (isOnDeck) tr.classList.add('on-deck');
      if (isDead) tr.classList.add('defeated-row');
      tr.innerHTML = `
        <td class="drag-handle col-drag"><i class="bi bi-grip-vertical"></i></td>
        <td class="col-turn">
          ${i===currentTurn ? '<i class="bi bi-caret-right-fill text-success"></i>' : ''}
          ${isOnDeck ? '<i class="bi bi-caret-right text-secondary on-deck-caret" title="On Deck"></i>' : ''}
        </td>
        <td class="${isDowned ? 'text-decoration-line-through' : ''}">
          <input type="text" class="form-control form-control-sm name-input" data-field="name"
                 value="${escHtml(c.name)}" data-character-id="${cid}" />
        </td>
        <td>${escHtml(c.type)}</td>
        <td><input type="number"class="form-control form-control-sm init-input" data-field="initiative"value="${escHtml(c.initiative)}"data-character-id="${cid}"></td>
        <td class="col-ac">${escHtml(c.ac ?? '-')}</td>
        <td class="col-health">
          <div class="d-flex align-items-center">
            <input type="number" class="form-control form-control-sm health-input ${hpClass(pct)}" data-field="hp" value="${escHtml(c.currentHP)}" data-character-id="${cid}" style="max-width:6rem">
            <div class="btn-group btn-group-sm ms-1 hp-controls" role="group">
              <button class="btn btn-outline-light hit-btn" data-action="hit" data-delta="-5" data-character-id="${cid}">-5</button>
              <button class="btn btn-outline-light hit-btn" data-action="hit" data-delta="-1" data-character-id="${cid}">-1</button>
              <button class="btn btn-outline-light hit-btn" data-action="hit" data-delta="1" data-character-id="${cid}">+1</button>
              <button class="btn btn-outline-light hit-btn" data-action="hit" data-delta="5" data-character-id="${cid}">+5</button>
            </div>
            <div class="input-group input-group-sm ms-2 precision-control" style="max-width:11rem;">
              <input type="number" min="1" class="form-control precision-amount" data-character-id="${cid}" placeholder="Amount">
              <button class="btn btn-outline-danger precision-damage" data-action="precision-damage" data-character-id="${cid}" title="Apply damage"><i class="bi bi-dash-circle"></i></button>
              <button class="btn btn-outline-success precision-heal" data-action="precision-heal" data-character-id="${cid}" title="Apply healing"><i class="bi bi-plus-circle"></i></button>
            </div>
            <div class="tempHP ms-2 temphp-wrap">
              <span class="temphp-badge">THP: <span class="temphp-val">${escHtml(c.tempHP||0)}</span></span>
              <div class="btn-group btn-group-sm temp-btns" role="group">
                <button class="btn btn-outline-info temphp-btn" data-action="temp-hp" data-character-id="${cid}" data-delta="-1">-1</button>
                <button class="btn btn-outline-info temphp-btn" data-action="temp-hp" data-character-id="${cid}" data-delta="1">+1</button>
              </div>
            </div>
          </div>
        </td>
        <td>
          <div class="d-flex align-items-center justify-content-between w-100">
            <div class="d-flex align-items-center gap-2">
              <div class="status-icon-row" data-bs-toggle="tooltip" data-bs-placement="top" title="${escHtml(statusTooltipText(c))}">
                ${renderStatusHtml(c)}
              </div>
              ${isDowned ? `
              <div class="death-saves" title="Death Saves">
                ${isDead ? `
                  <span class="ds-dead" title="Failed 3 death saves">&#x1F480; Dead</span>
                  <button class="btn btn-outline-secondary ds-reset" data-action="death-save-reset" data-character-id="${cid}" title="Reset Death Saves">↺</button>
                ` : c.deathSaves.stable ? `<span class="ds-stable">Stable</span>` : `
                  <span class="ds-pill success">S: ${escHtml(c.deathSaves.s)}</span>
                  <span class="ds-pill fail">F: ${escHtml(c.deathSaves.f)}</span>
                  <div class="btn-group btn-group-sm ds-btns" role="group">
                    <button class="btn btn-outline-success ds-add" data-action="death-save" data-character-id="${cid}" data-kind="s">+S</button>
                    <button class="btn btn-outline-danger ds-add" data-action="death-save" data-character-id="${cid}" data-kind="f">+F</button>
                    <button class="btn btn-outline-secondary ds-reset" data-action="death-save-reset" data-character-id="${cid}" title="Reset">↺</button>
                  </div>
                `}
              </div>` : ``}
            </div>
            <div class="notes-actions">
              <div class="action-row">
                <button class="btn btn-sm btn-outline-light notes-btn" data-action="notes" data-character-id="${cid}" title="Notes"><i class="bi bi-journal-text"></i></button>
                <button class="btn btn-sm conc-btn ${c.concentration?'conc-on':''}" data-action="concentration" title="Toggle Concentration" data-character-id="${cid}">
                  <i class="bi ${c.concentration?'bi-star-fill':'bi-star'}"></i>
                </button>
                <button class="btn btn-sm btn-outline-info status-btn" data-action="status" data-character-id="${cid}" title="Edit Status"><i class="bi bi-emoji-smile"></i></button>
                <button class="btn btn-sm react-btn ${c.reactionUsed?'react-used':''}" data-action="reaction" data-character-id="${cid}"
                        title="${c.reactionUsed?'Reaction Used — click to restore':'Reaction Available — click to mark used'}">
                  <i class="bi bi-lightning${c.reactionUsed?'-fill':''}"></i>
                </button>
              </div>
              ${laMax > 0 ? `
              <div class="la-row">
                <span class="badge ${laRem>0?'bg-warning text-dark':'bg-secondary'}" title="Legendary Actions remaining">&#x1F451; ${escHtml(laRem)}/${escHtml(laMax)}</span>
                <button class="btn btn-sm btn-outline-warning la-use-btn" data-action="legendary-use" data-character-id="${cid}" title="Use 1 Legendary Action"${laRem<=0?' disabled':''}>&#x2212;</button>
                <button class="btn btn-sm btn-outline-secondary la-reset-btn" data-action="legendary-reset" data-character-id="${cid}" title="Reset Legendary Actions">&#x21BA;</button>
                <button class="btn btn-sm btn-outline-danger la-disable-btn" data-action="legendary-disable" data-character-id="${cid}" title="Disable Legendary Actions">&#x2715;</button>
              </div>` : ''}
            </div>
          </div>
        </td>
        <td class="col-actions">
          <div class="d-flex gap-1 flex-wrap align-items-start">
            <button class="btn btn-sm btn-outline-success duplicate-btn" data-action="duplicate" data-character-id="${cid}" title="Duplicate"><i class="bi bi-files"></i></button>
            <button class="btn btn-sm btn-outline-danger delete-btn" data-action="delete" data-character-id="${cid}" title="Delete"><i class="bi bi-trash"></i></button>
            ${laMax === 0 ? `<button class="btn btn-sm la-enable-btn" data-action="legendary-enable" data-character-id="${cid}" title="Enable Legendary Actions">&#x1F451;</button>` : ''}
          </div>
        </td>
      `;
      tableBody.appendChild(tr);
      // Mobile card
      const card = document.createElement('div');
      card.dataset.characterId = c.id;
      card.className = 'card mb-2 text-start '+(i===currentTurn?'border-success':'')+(isDead?' defeated-row':'');
      card.innerHTML = `
        <div class="card-body">
          <h5 class="card-title mb-1 d-flex align-items-center gap-2 flex-wrap">
            <input type="text" class="form-control form-control-sm name-input" data-field="name"
                   style="max-width: 240px" value="${escHtml(c.name)}" data-character-id="${cid}">
            <small class="text-muted">
              (<span class="meta-type-init">${escHtml(c.type)} • Init ${escHtml(c.initiative)}</span>
               <span class="meta-ac"> • AC ${escHtml(c.ac ?? '-')}</span>)
            </small>
            ${c.concentration ? '<span class="ms-1 text-warning" title="Concentration"><i class="bi bi-star-fill"></i></span>' : ''}
            ${isDead ? '<span class="ds-dead ms-1" title="Failed 3 death saves">&#x1F480; Dead</span>' : ''}
          </h5>
          <div class="mb-1">HP:
            <input type="number" class="form-control form-control-sm health-input ${hpClass(pct)} d-inline-block" data-field="hp" style="max-width:6rem" value="${escHtml(c.currentHP)}" data-character-id="${cid}">
            <div class="btn-group btn-group-sm ms-1 hp-controls">
              <button class="btn btn-outline-light hit-btn" data-action="hit" data-delta="-5" data-character-id="${cid}">-5</button>
              <button class="btn btn-outline-light hit-btn" data-action="hit" data-delta="-1" data-character-id="${cid}">-1</button>
              <button class="btn btn-outline-light hit-btn" data-action="hit" data-delta="1" data-character-id="${cid}">+1</button>
              <button class="btn btn-outline-light hit-btn" data-action="hit" data-delta="5" data-character-id="${cid}">+5</button>
            </div>
            <div class="input-group input-group-sm mt-1 precision-control">
              <input type="number" min="1" class="form-control precision-amount" data-character-id="${cid}" placeholder="Amount">
              <button class="btn btn-outline-danger precision-damage" data-action="precision-damage" data-character-id="${cid}" title="Apply damage"><i class="bi bi-dash-circle"></i></button>
              <button class="btn btn-outline-success precision-heal" data-action="precision-heal" data-character-id="${cid}" title="Apply healing"><i class="bi bi-plus-circle"></i></button>
            </div>
          </div>
          <div class="d-flex align-items-center justify-content-between">
            <div class="status-icon-row" data-bs-toggle="tooltip" title="${escHtml(statusTooltipText(c))}">
              ${c.status.map(s=>{
                const rem = (typeof s.remaining==='number') ? ` data-remaining="${escHtml(s.remaining)}"` : '';
                return `<span class="status-chip"${rem} title="${escHtml(s.name)}">${escHtml(s.icon)}</span>`;
              }).join('') || '<span class="text-secondary" style="opacity:.6;">—</span>'}
            </div>
            <div class="notes-actions">
              <div class="action-row">
                <button class="btn btn-sm btn-outline-light notes-btn" data-action="notes" data-character-id="${cid}" title="Notes"><i class="bi bi-journal-text"></i></button>
                <button class="btn btn-sm conc-btn ${c.concentration?'conc-on':''}" data-action="concentration" title="Toggle Concentration" data-character-id="${cid}">
                  <i class="bi ${c.concentration?'bi-star-fill':'bi-star'}"></i>
                </button>
                <button class="btn btn-sm btn-outline-info status-btn" data-action="status" data-character-id="${cid}" title="Edit Status"><i class="bi bi-emoji-smile"></i></button>
                <button class="btn btn-sm react-btn ${c.reactionUsed?'react-used':''}" data-action="reaction" data-character-id="${cid}"
                        title="${c.reactionUsed?'Reaction Used — click to restore':'Reaction Available — click to mark used'}">
                  <i class="bi bi-lightning${c.reactionUsed?'-fill':''}"></i>
                </button>
              </div>
              ${laMax > 0 ? `
              <div class="la-row mt-1">
                <span class="badge ${laRem>0?'bg-warning text-dark':'bg-secondary'}" title="Legendary Actions remaining">&#x1F451; ${escHtml(laRem)}/${escHtml(laMax)}</span>
                <button class="btn btn-sm btn-outline-warning la-use-btn" data-action="legendary-use" data-character-id="${cid}" title="Use 1 Legendary Action"${laRem<=0?' disabled':''}>&#x2212;</button>
                <button class="btn btn-sm btn-outline-secondary la-reset-btn" data-action="legendary-reset" data-character-id="${cid}" title="Reset Legendary Actions">&#x21BA;</button>
                <button class="btn btn-sm btn-outline-danger la-disable-btn" data-action="legendary-disable" data-character-id="${cid}" title="Disable Legendary Actions">&#x2715;</button>
              </div>` : ''}
            </div>
          </div>
          <div class="d-flex justify-content-end mt-2 gap-1">
            <button class="btn btn-sm btn-outline-light move-up" data-action="move-up" data-character-id="${cid}"><i class="bi bi-arrow-up"></i></button>
            <button class="btn btn-sm btn-outline-light move-down" data-action="move-down" data-character-id="${cid}"><i class="bi bi-arrow-down"></i></button>
            <button class="btn btn-sm btn-outline-success duplicate-btn" data-action="duplicate" data-character-id="${cid}"><i class="bi bi-files"></i></button>
            <button class="btn btn-sm btn-outline-danger delete-btn" data-action="delete" data-character-id="${cid}"><i class="bi bi-trash"></i></button>
            ${laMax === 0 ? `<button class="btn btn-sm la-enable-btn" data-action="legendary-enable" data-character-id="${cid}" title="Enable Legendary Actions">&#x1F451;</button>` : ''}
          </div>
        </div>
      `;
      mobileBody.appendChild(card);
    });
    // Tooltips
    document.querySelectorAll('[data-bs-toggle="tooltip"]').forEach(el => {
    bootstrap.Tooltip.getOrCreateInstance(el, { trigger: 'hover', html: false });
    });
    // Sortable (desktop) — init once, reuse
    if (!sortableInstance) {
      const tbodyEl = $('initiative-order');
      if (tbodyEl) {
        // The drag hold starts at `choose` (pointerdown on the handle), not `start`: Sortable fires
        // `start` a task after the browser's dragstart, and the pointercancel that comes with
        // dragstart has already ended the press hold by then. Every chosen press ends in _onDrop with
        // `unchoose` then (when Sortable is active) `end`, in one synchronous call; the microtask from
        // `unchoose` runs after both, so it only releases a press that `end` did not.
        sortableInstance = new Sortable(tbodyEl, {
          handle: '.drag-handle',
          animation: 150,
          onChoose: function () { renderHold.drag = true; },
          onUnchoose: function () {
            window.queueMicrotask(() => {
              if (!renderHold.drag) return;
              renderHold.drag = false;
              releaseRenderHold();
            });
          },
          onEnd: function (evt) {
            renderHold.drag = false; // this handler's buildTable() redraws, including anything held
            // Identify the dragged combatant by id (a row's DOM position is not identity), and the
            // drop slot by the combatant whose row now follows it.
            const movedIdx = getCharacterIndexById(evt.item?.dataset.characterId);
            if (movedIdx === -1) { buildTable(); return; }

            pushHistory('Reorder (drag)');
            const activeBefore = characters[currentTurn] || null;
            const nextId = evt.item.nextElementSibling?.dataset.characterId;

            const [moved] = characters.splice(movedIdx, 1);
            const beforeIdx = nextId ? getCharacterIndexById(nextId) : -1;
            characters.splice(beforeIdx === -1 ? characters.length : beforeIdx, 0, moved);

            // Keep the turn on the same creature
            if (activeBefore) currentTurn = Math.max(0, characters.indexOf(activeBefore));

            buildTable();
          }
        });
      }
    } else {
      // keep disabled state in sync with "Lock Order"
      sortableInstance.option('disabled', $('lockOrderToggle')?.checked === true);
    }
    buildDiceHistory();
    buildCombatLog();
  }
  // First-visit helper: show the Help panel once
  if (!localStorage.getItem('initiativeHelpSeen')) {
    const el = $('helpCanvas');
    if (el) bootstrap.Offcanvas.getOrCreateInstance(el).show();
    localStorage.setItem('initiativeHelpSeen', '1');
  }
  // ---------- Status Modal logic ----------
  // The combatant whose status modal is open, so a cross-tab state reload can redraw it in place.
  // State of the open status modal session (not stored on the combatant or in localStorage): which combatant
  // it is for, and the effect picked in the dropdown but not yet added. It outlives a single render, so a
  // redraw (Add, Remove, a storage event from another tab) keeps a valid pick; it is reset when the modal
  // opens or closes. The duration box is static markup, so its text already survives a redraw.
  const statusModalSession = { id: null, pendingEffect: null };
  // The duration box is static markup (not part of statusModalSession), so clearing it is a DOM write,
  // factored out here since both a session reset and a mid-render invalidation need to do it.
  function clearStatusDuration() {
    const dur = $('status-duration');
    if (dur) dur.value = '';
  }
  function resetStatusModalSession(id = null) {
    statusModalSession.id = id;
    statusModalSession.pendingEffect = null;
    clearStatusDuration();
  }
  // The dropdown item that has keyboard focus, if any, so a redraw can restore it.
  function focusedStatusDropdownItem() {
    const active = document.activeElement;
    const list = $('status-dropdown-list');
    return active && list && list.contains(active) ? active.dataset.eff || null : null;
  }
  // Draws the modal's badges and dropdown for one combatant (no show). False when it no longer exists.
  function renderStatusModal(id){
    const c = getCharacterById(id);
    if (!c) return false;
    // Badges. Built from DOM nodes: status names and icons can come from imported data.
    const badges = $('status-badges'); badges.innerHTML = '';
    c.status.forEach(s=>{
      const rem = (typeof s.remaining==='number' && s.remaining>=0) ? ` (${s.remaining})` : '';
      const span = document.createElement('span');
      span.className = 'badge bg-secondary px-2 py-1';
      span.append(`${s.icon} ${s.name}${rem} `);
      const x = document.createElement('i');
      x.className = 'bi bi-x ms-1 remove-status';
      x.dataset.eff = s.name;
      x.setAttribute('role', 'button');
      x.title = 'Remove';
      span.append(x);
      badges.appendChild(span);
    });
    badges.querySelectorAll('.remove-status').forEach(x=>{
    x.addEventListener('click', function(){
      // `characters` can be replaced while the modal is open (e.g. a storage event from another
      // tab), so mutate the combatant as it is now, resolved by id, never the object captured at open.
      const target = getCharacterById(id);
      if (!target) return;
      const eff = this.dataset.eff;
      pushHistory(`Remove ${eff} from ${target.name}`);
      target.status = target.status.filter(ss => ss.name !== eff);
      logEvent({
        type: 'status-remove',
        summary: `Removed ${eff}`,
        targetId: target.id,
        targetName: target.name,
        source: 'status-modal',
        statusPayload: `Removed ${eff}`
      });
      buildTable();
      renderStatusModal(id);
    });
  });
    // Dropdown
    const focusedEff = focusedStatusDropdownItem();
    const list = $('status-dropdown-list'); list.innerHTML = '';
    statusEffects.forEach(effect=>{
      const has = c.status.some(s=> s.name === effect.name);
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.className = `dropdown-item ${has?'disabled text-muted':''}`;
      a.href = '#';
      a.dataset.eff = effect.name;
      a.textContent = `${effect.icon} ${effect.name}`;
      li.appendChild(a);
      list.appendChild(li);
    });
    // A pick that is no longer valid (the effect was added to this combatant meanwhile) is dropped, never added,
    // and its typed duration goes with it: the two are one uncommitted action, and a stale duration must not
    // carry over to whatever the user picks next. A redraw where the pick is still valid (or there was none to
    // begin with) leaves the duration box alone.
    const hadPending = statusModalSession.pendingEffect !== null;
    const stillPickable = hadPending && [...list.querySelectorAll('a[data-eff]')]
      .some(a => a.dataset.eff === statusModalSession.pendingEffect && !a.classList.contains('disabled'));
    if (hadPending && !stillPickable) {
      statusModalSession.pendingEffect = null;
      clearStatusDuration();
    }
    const markPending = () => list.querySelectorAll('a[data-eff]').forEach(a => {
      a.classList.toggle('active', a.dataset.eff === statusModalSession.pendingEffect);
    });
    markPending();
    list.querySelectorAll('a[data-eff]').forEach(a=>{
      a.addEventListener('click', function(e){
        e.preventDefault();
        if (this.classList.contains('disabled')) return;
        statusModalSession.pendingEffect = this.dataset.eff;
        markPending();
      });
    });
    // The menu was rebuilt under the user's keyboard focus: put focus back on the same item.
    if (focusedEff) [...list.querySelectorAll('a[data-eff]')].find(a => a.dataset.eff === focusedEff)?.focus();
    $('add-status-btn').onclick = function(){
      const pendingEffect = statusModalSession.pendingEffect;
      if (!pendingEffect) { alert('Choose an effect first.'); return; }
      const target = getCharacterById(id); // see remove handler: never the object captured at open
      if (!target) return;
      // Blank means no duration; anything else must be a whole number of rounds, 0 or more ("1e3" or
      // "-2" used to be dropped silently, adding the effect with no duration at all).
      const durText = $('status-duration').value;
      const durVal = parseWholeNumber(durText);
      if (durText.trim() !== '' && (durVal === null || durVal < 0)) {
        alert('Duration must be a whole number of rounds, or blank for no duration.');
        return;
      }
      const base = statusEffects.find(x=>x.name===pendingEffect) || {icon:'❓'};
      const eff = { name: pendingEffect, icon: base.icon };
      if (durVal !== null && durVal >= 0) eff.remaining = durVal;
      pushHistory(`Add ${pendingEffect} to ${target.name}`);
      target.status.push(eff);
      statusModalSession.pendingEffect = null; // committed: the pick is spent
      logEvent({
        type: 'status-add',
        summary: `Added ${pendingEffect}`,
        targetId: target.id,
        targetName: target.name,
        source: 'status-modal',
        statusPayload: `Added ${pendingEffect}${typeof eff.remaining === 'number' ? ` (${eff.remaining} rnds)` : ''}`
      });
      $('status-duration').value = '';
      buildTable();
      renderStatusModal(id); // the modal stays open: redraw its badges and dropdown with the new effect
    };
    return true;
  }
  function openStatusModal(id){
    if (!getCharacterById(id)) return;
    const modalEl = document.getElementById('statusModal');
    if (!modalEl) {
      console.error('Status modal element missing');
      return;
    }
    resetStatusModalSession(id); // every open starts with nothing picked
    renderStatusModal(id);
    if (!modalEl.dataset.statusCloseWired) {
      modalEl.dataset.statusCloseWired = '1';
      modalEl.addEventListener('hidden.bs.modal', () => { resetStatusModalSession(); });
    }
    statusModal = bootstrap.Modal.getOrCreateInstance(modalEl);
    statusModal.show();
  }
  // ---------- Round & durations ----------
  function tickStatusDurationsOnNewRound(){
    characters.forEach(c=>{
      const nextStatuses = [];
      (c.status || []).forEach(s => {
        if (typeof s.remaining === 'number') {
          const nextRemaining = s.remaining - 1;
          if (nextRemaining <= 0) {
            logEvent({
              type: 'status-expire',
              summary: `${s.name} expired`,
              targetId: c.id,
              targetName: c.name,
              source: 'status-auto',
              statusPayload: `${s.name} expired`
            });
          } else {
            nextStatuses.push({ ...s, remaining: nextRemaining });
          }
        } else {
          nextStatuses.push(s);
        }
      });
      c.status = nextStatuses;
    });
  }
  function queueConcentrationCheck(id){
    const c = getCharacterById(id);
    if (!c) return;
    const dmg = c.concDamagePending || 0;
    if (!c.concentration || dmg <= 0) return;
    // Kept manually in sync with getConcentrationDC() in js/modules/initiative-calculations.js.
    // Not imported directly: this file is a classic <script> (non-module) so it keeps working
    // when opened via file://, and initiative-calculations.js uses ES `export` syntax that
    // can't be parsed outside a module context. If this formula ever changes, update both.
    const dc = Math.max(10, Math.floor(dmg / 2));
    enqueueConcentrationPrompt(c.id, dmg, dc);
    c.concDamagePending = 0;
  }

  function handleEndOfTurnConcentration(primaryId = characters[currentTurn]?.id) {
    const seen = new Set();
    const tryQueue = id => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      queueConcentrationCheck(id);
    };
    tryQueue(primaryId);
    characters.forEach(c => tryQueue(c.id));
  }
  // ---------- Controls ----------
    $('initiative-form').addEventListener('submit', e=>{
    e.preventDefault();
    const name  = $('character-name').value.trim();
    // Blank means 0. Anything else must be a plain integer: "12.5" or "1e2" is refused with a message,
    // never turned into 0 or a reinterpreted prefix.
    // Initiative may be negative (a low roll with a DEX penalty); HP and AC may not.
    const fields = [$('initiative-roll'), $('character-health'), $('character-ac')];
    if (fields.some(f => f.value.trim() !== '' && parseWholeNumber(f.value) === null)
        || fields.slice(1).some(f => (parseWholeNumber(f.value) ?? 0) < 0)) {
      alert('Initiative, HP and AC must be whole numbers (HP and AC cannot be negative).');
      return;
    }
    const safeNum = v => parseWholeNumber(v) ?? 0;
  
    const init  = safeNum($('initiative-roll').value);
    const maxHP = safeNum($('character-health').value);
    const ac    = safeNum($('character-ac').value);
    const type  = $('character-type').value;
  
    if (!name) return;
  
    const rawChar = {
      id: createCharId(), 
      name,
      type,
      initiative: init,
      currentHP: Math.max(0, importedCurrentHP ?? maxHP),
      maxHP,
      tempHP: 0,
      notes: '',
      ac,
      status: [],
      concentration: false,
      deathSaves: { s:0, f:0, stable:false },
      concDamagePending: 0
    };
  
    characters.push(normalizeChar(rawChar));
    elevateMaxHp(characters[characters.length - 1]);
  
    maybeSortByInitiative();
    e.target.reset();
    buildTable();
  });
  $('next-turn').addEventListener('click', ()=>{
    if (!characters.length) return;
    const len = characters.length;
    handleEndOfTurnConcentration(characters[currentTurn]?.id);
    let attempts = 0;
    do{
      currentTurn = (currentTurn + 1) % len;
      if (currentTurn === 0) {
        combatRound++;
        tickStatusDurationsOnNewRound();
      }
      attempts++;
    } while ((characters[currentTurn].maxHP > 0 && characters[currentTurn].currentHP <= 0) && attempts < len);

    // Reset per-turn transients for the creature whose turn is starting
    const incoming = characters[currentTurn];
    incoming.reactionUsed = false;
    if (incoming.legendaryActions?.max > 0) {
      incoming.legendaryActions.remaining = incoming.legendaryActions.max;
    }

    buildTable();
  });
  $('reset-turns').addEventListener('click', ()=>{ currentTurn=0; combatRound=1; buildTable(); });
  $('clear-all').addEventListener('click', ()=>{ characters=[]; currentTurn=0; combatRound=1; combatLog = []; buildTable(); });
  $('clear-storage').addEventListener('click', () => {
    if (!confirm('Clear ALL saved data for the Initiative Tracker (sessions, templates, notes)?')) return;
    // Main auto-save state
    localStorage.removeItem('initiativeTrackerData');
    // Session notes
    localStorage.removeItem('sessionNotes');
    // Saved character templates
    localStorage.removeItem(TKEY); // TKEY === 'savedCharacters'
    // Manual session snapshots
    Object.keys(localStorage)
      .filter(k => k.startsWith('initiativeTrackerData_'))
      .forEach(k => localStorage.removeItem(k));
    // Optional: clear any pending Encounter Builder handoffs
    localStorage.removeItem('dmtools.pendingImport');
    characters = [];
    currentTurn = 0;
    combatRound = 1;
    combatLog = [];
    buildSavedUI();
    buildTable();
    alert('All Initiative Tracker data cleared.');
  });
  $('undo-btn').addEventListener('click', undoLast);

  // ---------- Bulk HP Adjustment ----------
  let bulkHPModal = null;
  const bulkHPModalEl = document.getElementById('bulkHPModal');
  if (bulkHPModalEl) bulkHPModal = bootstrap.Modal.getOrCreateInstance(bulkHPModalEl);

  $('bulk-hp-btn').addEventListener('click', ()=>{
    if (!bulkHPModal) return;

    // Update counts
    const pcCount = characters.filter(c => c.type === 'PC').length;
    const enemyCount = characters.filter(c => c.type === 'Enemy').length;
    const allCount = characters.length;

    $('bulkPCCount').textContent = `(${pcCount})`;
    $('bulkEnemyCount').textContent = `(${enemyCount})`;
    $('bulkAllCount').textContent = `(${allCount})`;

    bulkHPModal.show();
  });

  // Toggle amount input visibility based on action
  document.querySelectorAll('input[name="bulkAction"]').forEach(radio => {
    radio.addEventListener('change', ()=>{
      const amountSection = $('bulkAmountSection');
      const action = document.querySelector('input[name="bulkAction"]:checked').value;
      amountSection.style.display = (action === 'fullheal') ? 'none' : 'block';
    });
  });

  $('bulkHPApply').addEventListener('click', ()=>{
    const targetType = document.querySelector('input[name="bulkTarget"]:checked').value;
    const action = document.querySelector('input[name="bulkAction"]:checked').value;
    const amount = parseWholeNumber($('bulkAmount').value) || 0;

    if (action !== 'fullheal' && amount <= 0) {
      alert('Please enter a valid HP amount.');
      return;
    }

    // Filter targets
    let targets = [];
    if (targetType === 'PC') {
      targets = characters.filter(c => c.type === 'PC');
    } else if (targetType === 'Enemy') {
      targets = characters.filter(c => c.type === 'Enemy');
    } else {
      targets = characters;
    }

    if (targets.length === 0) {
      alert('No characters match the selected filter.');
      return;
    }

    // Create single undo point
    const targetNames = targets.map(c => c.name).join(', ');
    const actionDesc = action === 'fullheal' ? 'Full Heal' : action === 'heal' ? `Heal +${amount}` : `Damage -${amount}`;
    pushHistory(`Bulk ${actionDesc} → ${targetNames}`);

    // Apply to all targets
    targets.forEach(c => {
      const beforeHP = c.currentHP;
      const beforeTHP = c.tempHP || 0;
      if (action === 'fullheal') {
        c.currentHP = c.maxHP;
        if (c.currentHP > 0) c.deathSaves = { s:0, f:0, stable:false };
      } else if (action === 'heal') {
        const _oldHP = c.currentHP;
        c.currentHP = Math.min(c.maxHP, c.currentHP + amount);
        if (c.currentHP > 0) c.deathSaves = { s:0, f:0, stable:false };
      } else if (action === 'damage') {
        // Damage: consume temp HP first
        let dmg = amount;
        const usedThp = Math.min(c.tempHP || 0, dmg);
        c.tempHP = (c.tempHP || 0) - usedThp;
        dmg -= usedThp;
        if (dmg > 0) {
          const oldHP = c.currentHP;
          c.currentHP = Math.max(0, c.currentHP - dmg);
          const taken = oldHP - c.currentHP;
          if (c.concentration) c.concDamagePending = (c.concDamagePending || 0) + taken;
        }
      }

      const afterHP = c.currentHP;
      const afterTHP = c.tempHP || 0;
      if (beforeHP !== afterHP || beforeTHP !== afterTHP) {
        const summary = action === 'fullheal'
          ? 'Bulk Full Heal'
          : action === 'heal'
            ? `Bulk Heal +${amount}`
            : `Bulk Damage ${amount}`;
        const detailBits = [`Target filter: ${targetType}`];
        if (beforeHP > 0 && afterHP <= 0) detailBits.push('Dropped to 0 HP');
        if (beforeHP <= 0 && afterHP > 0) detailBits.push('Back above 0 HP (death saves reset)');
        logHpChange(c, {
          type: action === 'damage' ? 'damage' : 'heal',
          summary,
          hpBefore: beforeHP,
          hpAfter: afterHP,
          thpBefore: beforeTHP,
          thpAfter: afterTHP,
          source: 'bulk-hp',
          details: detailBits.join(' • '),
          deathSaves: (beforeHP <= 0 && afterHP > 0) ? { ...c.deathSaves } : undefined
        });
      }
    });

    buildTable();
    bulkHPModal.hide();
  });

  $('manualSaveBtn').addEventListener('click', ()=>{ saveState(true); alert('Manual save complete.'); });
  $('autoSaveToggle').addEventListener('change', e=>{ autoSaveEnabled = e.target.checked; });
  $('lockOrderToggle').addEventListener('change', e=>{
    if (sortableInstance) sortableInstance.option('disabled', e.target.checked);
  });
  $('playerViewToggle').addEventListener('change', e => {
    playerView = e.target.checked;
    document.body.classList.toggle('player-view', playerView);
  });
  $('copyOrderBtn').addEventListener('click', ()=>{
    const out = characters.map((c,i)=> `${i+1}. ${c.name} (${c.type}) — Init ${c.initiative}`).join('\n');
    if (!out) return;
    navigator.clipboard.writeText(out);
  });
  function updateSaveHistory(){
    const sel = $('saveHistorySelect');
    sel.innerHTML = '<option disabled selected>Load Previous Save</option>';
    Object.keys(localStorage)
      .filter(k=>k.startsWith('initiativeTrackerData_'))
      .sort().reverse()
      .forEach(key=>{
        const t = key.replace('initiativeTrackerData_','');
        const opt = document.createElement('option');
        opt.value = key; opt.textContent = new Date(t).toLocaleString();
        sel.appendChild(opt);
      });
  }
  $('saveHistorySelect').addEventListener('change', function(){
    const raw = localStorage.getItem(this.value); if(!raw) return;
    try{
      applySessionData(JSON.parse(raw));
      buildTable();
    }catch(e){ alert('Failed to load that save.'); }
  });
  // Export/Import session
  $('export-btn').addEventListener('click', ()=>{
    const payload = {
      characters,
      currentTurn,
      combatRound,
      diceHistory,
      combatLog,
      savedTemplates: getSaved()
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type:'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href=url; a.download=`initiativeTracker_${new Date().toISOString()}.json`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  });
  $('import-btn').addEventListener('click', ()=> $('import-file').click());
  $('import-file').addEventListener('change', function(){
    const f = this.files[0]; if(!f) return;
    const r = new FileReader();
    r.onload = e=>{
      try{
        const d = JSON.parse(e.target.result);
        applySessionData(d);
        if (Array.isArray(d.savedTemplates)) {
          // the saved-template list is keyed by name: an entry without a text name cannot be listed
          setSaved(objectEntries(d.savedTemplates).filter(t => typeof t.name === 'string').slice(0, MAX_SAVED));
          buildSavedUI();
        }
        buildTable(); alert('Session imported successfully.');
      }catch(err){ alert('Failed to import session. Invalid file.'); }
    };
    r.readAsText(f); this.value='';
  });
  $('export-log-json')?.addEventListener('click', () => {
    if (!combatLog.length) { alert('Combat log is empty.'); return; }
    const blob = new Blob([JSON.stringify(combatLog, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `combat-log_${new Date().toISOString()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
  $('export-log-text')?.addEventListener('click', () => {
    if (!combatLog.length) { alert('Combat log is empty.'); return; }
    const lines = combatLog.map(entry => {
      const time = entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '';
      const turnNum = Number.isFinite(entry.turnIndex) ? entry.turnIndex + 1 : '—';
      const hpText = (entry.hpBefore != null && entry.hpAfter != null) ? `HP ${entry.hpBefore}→${entry.hpAfter}` : '';
      const thpText = (entry.thpBefore != null && entry.thpAfter != null) ? `THP ${entry.thpBefore}→${entry.thpAfter}` : '';
      const detailText = [entry.details, entry.statusPayload, entry.deathSaves ? `Deathsaves S:${entry.deathSaves.s}/F:${entry.deathSaves.f}${entry.deathSaves.stable ? ' stable' : ''}` : '', entry.concentration].filter(Boolean).join(' | ');
      const sources = (entry.sources || []).map(formatSourceLabel).join(', ');
      return `[${time}] Round ${entry.round ?? '—'} | Turn ${entry.turnName || '—'} (#${turnNum}) | ${entry.summary} → Target: ${entry.targetName || '—'} | ${hpText} ${thpText} | ${detailText || 'No extra details'} | Source: ${sources || 'Manual'}`.replace(/\s+/g, ' ').trim();
    }).join('\n');
    const blob = new Blob([lines], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `combat-log_${new Date().toISOString()}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
  $('clear-combat-log')?.addEventListener('click', () => {
    if (!combatLog.length) return;
    if (!confirm('Clear the entire combat log?')) return;
    combatLog = [];
    buildCombatLog();
    persistLocal();
  });
  // Keyboard shortcuts (not when typing)
  document.addEventListener('keydown', e=>{
    const tag = document.activeElement?.tagName || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key==='n') $('next-turn').click();
    else if (e.key==='r') $('reset-turns').click();
    else if (e.key==='c') $('copyOrderBtn').click();
    else if (e.key==='s') $('manualSaveBtn').click();
    else if (e.key==='l') $('lockOrderToggle').click();
  });
  // Boot
  wireCombatantListEvents(); // once: the containers survive every re-render
  loadState();               // 1) restore whatever was there
  tryRehydrateFromBuilder(); // 2) append / replace from other pages as needed
  updateSaveHistory();
  buildSavedUI();
  buildTable();
  // Only this tab's own unsaved changes: a tab that has changed nothing since it last saved or loaded
  // may be holding an older snapshot than another tab has saved since, and must not write it back.
  window.addEventListener('beforeunload', ()=>{ if (autoSaveEnabled && localDirty) saveState(); });
  // Cross-tab sync: when another tab updates localStorage, reload state here
  window.addEventListener('storage', (e) => {
    // Only care about the main auto-save key
    if (e.key === 'initiativeTrackerData') {
      try {
        loadState();
        buildTable({ save: false }); // this state just came from storage: see buildTable
        if (statusModalSession.id && !renderStatusModal(statusModalSession.id)) { // the open modal's combatant is gone
          resetStatusModalSession();
          statusModal?.hide();
        }
      } catch (err) {
        console.error('Failed to sync state from storage event:', err);
      }
    }
  });
})();
/* ---------- RENDERER ---------- */
(function initRulesModal(){
  const catList   = document.getElementById('rulesCategories');
  const container = document.getElementById('rulesContainer');
  const emptyMsg  = document.getElementById('rulesEmpty');
  const searchInp = document.getElementById('rulesSearch');
  if (!catList || !container) return;
    let activeCat = RULES_DATA[0]?.cat ?? null;
    let search    = '';
    function renderCategories(){
      catList.innerHTML = '';
      RULES_DATA.forEach(({cat})=>{
        const a = document.createElement('button');
        a.type = 'button';
        a.className = 'list-group-item list-group-item-action';
        if (cat === activeCat) a.classList.add('active');
        a.textContent = cat;
        a.onclick = () => { activeCat = cat; render(); };
        catList.appendChild(a);
      });
    }

    function render(){
      renderCategories();
      container.innerHTML = '';
      const data = RULES_DATA.find(x => x.cat === activeCat);
      if (!data){ emptyMsg.classList.remove('d-none'); return; }

      let items = data.items;
      if (search.trim()){
        const q = search.trim().toLowerCase();
        items = items.filter(it =>
          it.title.toLowerCase().includes(q) ||
          (it.body && it.body.toLowerCase().includes(q)) ||
          (it.tags && it.tags.join(' ').toLowerCase().includes(q))
        );
      }

      emptyMsg.classList.toggle('d-none', items.length !== 0);

      items.forEach((it, i)=>{
        const item = document.createElement('div');
        item.className = 'accordion-item';
        item.innerHTML = `
          <h2 class="accordion-header" id="rhead-${i}">
            <button class="accordion-button collapsed" type="button" data-bs-toggle="collapse" data-bs-target="#rcoll-${i}">
              ${it.title}
            </button>
          </h2>
          <div id="rcoll-${i}" class="accordion-collapse collapse" data-bs-parent="#rulesContainer">
            <div class="accordion-body">
              <div class="mb-2">${(it.body||'').trim().replace(/\n\s*\n/g,'<br><br>')}</div>
              ${it.tags?.length ? `<div class="d-flex gap-1 flex-wrap">${it.tags.map(t=>`<span class="badge bg-secondary">${t}</span>`).join('')}</div>` : ''}
            </div>
          </div>`;
        container.appendChild(item);
      });
    }

    searchInp?.addEventListener('input', e => { search = e.target.value; render(); });

    // Ensure first render whenever the modal is opened
    document.getElementById('rulesModal')?.addEventListener('shown.bs.modal', () => {
      if (!activeCat) activeCat = RULES_DATA[0]?.cat ?? null;
      search = '';
      if (searchInp) searchInp.value = '';
      render();
    });
  })();

  /* ---------- SPELLS UI (grouped by first letter) ---------- */
  (function initSpellsModalGrouped(){
    const pane = document.getElementById('spells-pane');
    if (!pane) return;

    // Build UI shell
    pane.innerHTML = `
      <div class="row g-3">
        <div class="col-12 col-md-3">
          <input id="spellsSearch" class="form-control form-control-sm mb-2" placeholder="Search name, class, or text…" />
          <select id="spellsLevel" class="form-select form-select-sm mb-2">
            <option value="">All Levels</option>
            ${[...Array(10).keys()].map(i => `<option value="${i}">${i===0?'Cantrip':i}</option>`).join('')}
          </select>
          <select id="spellsClass" class="form-select form-select-sm mb-2">
            <option value="">All Classes</option>
            ${["Artificer","Bard","Cleric","Druid","Paladin","Ranger","Sorcerer","Warlock","Wizard"].map(c=>`<option>${c}</option>`).join('')}
          </select>
          <select id="spellsSchool" class="form-select form-select-sm mb-2">
            <option value="">All Schools</option>
            ${["Abjuration","Conjuration","Divination","Enchantment","Evocation","Illusion","Necromancy","Transmutation"].map(s=>`<option>${s}</option>`).join('')}
          </select>
          <select id="spellsConc" class="form-select form-select-sm">
            <option value="">Conc: Any</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </select>
        </div>

        <div class="col-12 col-md-9">
          <div id="spellsLetters" class="accordion"></div>
          <div id="spellsEmpty" class="text-secondary small d-none">No spells found.</div>
        </div>
      </div>
    `;

    const searchInp = document.getElementById('spellsSearch');
    const levelSel  = document.getElementById('spellsLevel');
    const classSel  = document.getElementById('spellsClass');
    const schoolSel = document.getElementById('spellsSchool');
    const concSel   = document.getElementById('spellsConc');
    const lettersContainer = document.getElementById('spellsLetters');
    const emptyMsg  = document.getElementById('spellsEmpty');

    function matchesFilters(sp) {
      const q = (searchInp.value||"").trim().toLowerCase();
      const lv = levelSel.value;
      const cc = classSel.value;
      const sc = schoolSel.value;
      const co = concSel.value;

      if (lv && String(sp.level) !== lv) return false;
      if (cc && !(sp.classes||[]).includes(cc)) return false;
      if (sc && sp.school !== sc) return false;
      if (co !== '' && String(sp.concentration) !== co) return false;

      if (q) {
        const hay = [
          sp.title,
          ...(sp.aliases||[]),
          sp.school,
          (sp.classes||[]).join(' '),
          (sp.tags||[]).join(' '),
          sp.body
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }

    function renderGrouped() {
      const filtered = SPELLS_DATA.filter(matchesFilters);
      if (filtered.length === 0) {
        lettersContainer.innerHTML = '';
        emptyMsg.classList.remove('d-none');
        return;
      }
      emptyMsg.classList.add('d-none');

      // group by first letter
      const groups = {};
      filtered.forEach(sp=>{
        const letter = sp.title[0].toUpperCase();
        if (!groups[letter]) groups[letter] = [];
        groups[letter].push(sp);
      });

      const letters = Object.keys(groups).sort();
      lettersContainer.innerHTML = '';

      letters.forEach((ltr, idx)=>{
        const innerId = `spellsInner-${idx}`;
        const letterItem = document.createElement('div');
        letterItem.className = 'accordion-item';
        letterItem.innerHTML = `
          <h2 class="accordion-header">
            <button class="accordion-button collapsed fw-bold" type="button" data-bs-toggle="collapse" data-bs-target="#letter-${idx}">
              ${ltr} Spells (${groups[ltr].length})
            </button>
          </h2>
          <div id="letter-${idx}" class="accordion-collapse collapse" data-bs-parent="#spellsLetters">
            <div class="accordion-body p-0">
              <div class="accordion" id="${innerId}"></div>
            </div>
          </div>
        `;
        lettersContainer.appendChild(letterItem);

        // Nested spells accordions
        const innerAcc = letterItem.querySelector(`#${innerId}`);
        groups[ltr].sort((a,b)=>a.title.localeCompare(b.title)).forEach((sp, si)=>{
          const sid = `${idx}-${si}`;
          const entry = document.createElement('div');
          entry.className = 'accordion-item';
          entry.innerHTML = `
            <h2 class="accordion-header">
              <button class="accordion-button collapsed py-1" type="button" data-bs-toggle="collapse" data-bs-target="#spell-${sid}">
                <span class="me-2"><strong>${sp.title}</strong></span>
                <span class="badge bg-secondary">${sp.level===0?'Cantrip':`Lvl ${sp.level}`} • ${sp.school}</span>
                ${sp.concentration ? `<span class="badge bg-warning text-dark ms-2">Conc.</span>`:''}
              </button>
            </h2>
            <div id="spell-${sid}" class="accordion-collapse collapse" data-bs-parent="#${innerId}">
              <div class="accordion-body small">
                <div class="text-secondary mb-2">
                  <strong>Casting:</strong> ${sp.casting_time} • 
                  <strong>Range:</strong> ${sp.range} • 
                  <strong>Comp:</strong> ${sp.components} • 
                  <strong>Duration:</strong> ${sp.duration}<br>
                  <strong>Classes:</strong> ${(sp.classes||[]).join(', ')||'—'}
                </div>
                <div>${(sp.body||'').trim().replace(/\n\s*\n/g,'<br><br>')}</div>
                ${sp.tags?.length ? `<div class="d-flex gap-1 flex-wrap mt-2">${sp.tags.map(t=>`<span class="badge bg-secondary">${t}</span>`).join('')}</div>`:''}
              </div>
            </div>
          `;
          innerAcc.appendChild(entry);
        });
      });
    }

    // wire filters
    [searchInp, levelSel, classSel, schoolSel, concSel].forEach(el=>el?.addEventListener('input', renderGrouped));
    document.getElementById('spells-tab')?.addEventListener('shown.bs.tab', renderGrouped);
  })();
