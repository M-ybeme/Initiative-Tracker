const DM_TOOLBOX_BUILD = {
  name: "The DM's Toolbox",
  version: "2.4.2",
  recentChanges: [
    "Fix: the Compendium's first spell list no longer shows non-SRD spells",
    "Fix: the Encounter Builder works out XP and difficulty from a monster's published CR (or the one you pick); its own estimate is used only when there is none, and CR 21-30 monsters now count",
    "Fix: the Tavern's Open in NPC Gen button opens that NPC instead of a random batch",
    "Fix: adding a Battle Map token to initiative keeps its current HP and adds it as an NPC, or as a PC for characters newly sent from the Character Manager",
    "Fix: Battle Map tokens appear and disappear as soon as you add or delete them, and on phones the menu button no longer covers the Fog tab",
    "Fix: the Loot Generator's Clear button and the Close buttons of the help and notes panels can be clicked again",
    "New (Live Share, in development): the Battle Map's Live Share button opens a panel beside the map with the whole session (start, join link, seats, password, lock), so there is no second tab; close it and Live Share keeps running",
    "New (Live Share, in development): when a player pings the map, you see it on your Battle Map too, with their seat's name, for a few seconds",
    "New (Live Share, in development): the Battle Map has a Live Share button next to Save; it opens the Live Share page in a new tab, where you start the session and get the join link for your players",
    "New (Live Share, in development): Live Share copes better with bad networks: a player whose connection dies without warning now reconnects by itself and the map image still finishes, a player connected for hours keeps the relay after the DM's page reloads, and if the relay is busy handing out connection details the page says so and connects directly",
    "New (Live Share, in development): reloading the DM's Live Share tab no longer ends the session: players see that the DM is reconnecting and get their seats back by themselves, and an open Battle Map shares its saved map again without rebuilding it",
    "New (Live Share, in development): players get their seat back by themselves after reloading the page or losing the connection for a moment, and the map catches up without downloading images again",
    "New (Live Share, in development): players can ping the map: click or tap a spot and every player sees a marker there for a few seconds, with the seat's name",
    "New (Live Share, in development): the Live Share page is a page a DM can run a session from: session status, Start and End Session, the join link, seats, password, lock and what is being shared, in plain words",
    "New (Live Share, in development): players get a real join screen: they choose their seat, enter the password only if you set one, and press Join Room; if joining fails they stay on the form and are told why, they are told when no seats are open yet or no map is shared, and when a session ends they see why (ended, removed, seat reset or disabled); Leave Session frees their seat, but reloading the page keeps it reserved until you reset it",
    "New (Live Share, in development): players now join a seat before they see anything; the Live Share page can add, rename, disable, kick and reset seats, set a password and lock the room (working controls, not the final design), and up to 8 players can be connected at once",
    "New (Live Share, in development): groundwork for letting players join a room: seats the DM controls, an optional room password and lock, a private key per seat so a dropped player can take their seat back, and a stricter message format; nothing changes for players yet",
    "New (Live Share, in development): the Battle Map now shares through the Live Share page instead of running its own room, so closing or reloading the Battle Map no longer ends the session; players still see only your last saved map, and a map saved before Live Share starts is shared right away",
    "New (Live Share, in development): Toolbox pages can now publish safely to the Live Share session page, which keeps what players see, checks every update and applies it all at once; this is groundwork, and the Battle Map moves onto it next",
    "New (Live Share, in development): a dedicated Live Share session page (live-share.html, not linked yet) that keeps the room and every player connection; only one tab per browser can host, and closing or reloading it ends the session",
    "New (Live Share test mode): players can drag to pan and scroll or pinch to zoom the shared Battle Map on their own screen (Fit shows it all again), and built-in Battle Map tokens show their real image instead of a colored marker",
    "New (Live Share test mode): players now see the auras and vision cones of the tokens they can see, as you last saved them; changing one or turning a token does not resend the map",
    "Fix: on the Battle Map, turning Measure off with its button while Persistent is on no longer leaves a stray measurement ending at the button",
    "Fix: right-clicking a Battle Map token no longer moves it (an off-grid token used to snap to the grid) or marks the map unsaved, and its menu opens reliably",
    "New: the Battle Map has a Save button next to the Fog / Measure tabs; it lights up when there are unsaved changes, and Save, Ctrl+S and Save Session all do the same save",
    "New (Live Share test mode): players see only the Battle Map as you last saved it; edits stay private until you save, and a token can be hidden from players with Visible to Players in its right-click menu",
    "Fix: Battle Map changes that are stored automatically (placing a token, loading a map, importing) are kept as a separate draft and no longer overwrite your last saved map; after a reload you get the draft back, still marked unsaved",
    "Fix: an imported Battle Map now shows its map and tokens at once instead of after the next pan or edit, and the token list shows a reloaded map's tokens",
    "Fix: a Battle Map whose saved fog layer can't be loaded now covers the whole map instead of silently clearing the fog, and importing such a map no longer stops part-way",
    "New (Live Share test mode, battlemap.html?liveshare=1): players now see the real map with your fog baked in, plus uploaded and Character Manager token art; the uncovered map, fog data, token image sources and HP are never sent, and the ordinary Battle Map does no extra work",
    "Fix: choosing an option on the Character Sheet's New Character screen while it is still opening no longer leaves the screen stuck open over the sheet",
    "Fix: the Character Sheet now rolls attack damage with several dice groups (for example \"2d6+1d4\" or \"2d6 - 1d4 + 3\") the way Combat Mode does, instead of rolling nothing; a critical hit on such damage doubles every damage die (2d6+1d4+3 rolls like 4d6+2d4+3), Great Weapon Fighting and Savage Attacker apply to it, and a flat bonus such as Dueling +2 is no longer silently dropped for damage written with spaces, a keep rule or several groups",
    "Fix: spell roll toasts no longer show \"undefined\" for a flat-number roll such as Goodberry's healing, and keep the sign of a subtracted dice group",
    "Fix: damage notation that cannot be rolled is refused with a message saying why (not recognized, too many dice, too many sides, numbers too large) instead of rolling 0 in Combat Mode or nothing on the sheet, and nothing is added to the roll history",
    "Fix: Initiative Tracker keeps your place while you edit: Enter keeps focus in the field, Tab lands on the next field, a button clicked right after typing is no longer ignored, and a redraw from another tab keeps focus on the same combatant",
    "Fix: Initiative Tracker Combat Log entries show combatant names and imported text literally instead of as markup, and an edit for a combatant that was just deleted no longer looks saved",
    "Fix: Initiative Tracker no longer saves a half-typed edit when another tab changes the tracker, no longer loses a row drop when a change arrives mid-drag, and a closing tab no longer writes an older snapshot over a newer one",
    "Fix: Combat Mode damage history for a subtracted or keep/drop dice group (for example \"2d6 - 4d6kh3\") now shows the correct sign and which dice were dropped, instead of a flattened list that looked like it added up to more than the actual total",
    "Fix: a critical hit refused for exceeding the dice limit now shows \"Critical roll exceeds the maximum dice limit.\" instead of a misleading invalid-notation message, and no longer leaves behind a fake 0-damage history entry, a CRIT badge, or a partially-applied secondary/feature roll",
    "Fix: the NPC Generator's Race/Culture naming style now generates from the style you actually picked, instead of silently falling back to Human (Latin) names (or Half-Orc to plain Orc) for most of the 29 listed styles",
    "Fix: the Initiative status modal keeps an effect you picked but had not yet added when another tab changes the combatant's statuses, instead of losing the selection; if that pick is invalidated (the effect was already added elsewhere), its typed duration is cleared too, so it cannot carry over to whatever you pick next",
    "Fix: a critical hit on a keep-highest/lowest damage group (for example 4d6kh3) now rolls that group twice independently and adds both, instead of one merged 8d6kh6; the flat modifier is added once, and the roll history shows which dice were kept and dropped",
    "Fix: Character Sheet saving throws update as soon as an ability score or level changes; saving-throw and skill totals are now read-only calculated values, the Notes category and the last-opened character are remembered, and Short Rest adds your CON modifier",
    "Fix: Combat Mode damage rolls now appear in the roll history, and conditions changed on the card sync to the sheet",
    "Fix: Initiative Tracker numeric fields reject entries like 1e3 or 12.5, the status modal updates as you add or remove effects, and concentration prompts can no longer be lost by repeated clicks or by dismissing one",
    "Fix: exports, the diagnostics panel and the character-sheet footer now show the official SRD 5.2.1 attribution statement exactly as published, with the SRD 5.2.1 reference link, instead of mixed SRD 5.1 and 5.2 wording",
    "Fix: Journal Word export works again (its Word library link was broken)",
    "Fix: the Journal page's export script failed to load (a duplicate SRD_PDF_URL declaration), so every Journal export button did nothing; TXT, Markdown, PDF and bulk export work again",
    "Fix: multiclass characters now track hit dice by die size (for example 3d8 + 4d6): short rests spend from the die you choose, long rests restore the largest dice first, and level-ups add the right die",
    "Fix: on a single-class level-up, switching to a new class now shows that class's steps, hit die and spell slots instead of the current class's; a class with no hit-die data lets you enter HP by hand",
    "Fix: a save that fails no longer looks saved, failures are reported once instead of repeatedly, and the class picker no longer offers a level-20 class",
    "Fix: levelling up no longer corrupts class levels stored as text, adding a new class uses that class's hit die and spell slots, level-up resources work for every saved character, and a failed save is never shown as saved",
    "Fix: adding a class a character already has is refused instead of overwriting its Pact Magic",
    "New: levelling up a multiclass character now asks which class gains the level (or to add a new class); each class levels with its own hit die, features, spells and subclass, and the result is saved immediately",
    "Fix: a level-up is now stored the moment it completes, instead of being lost until the next manual save",
    "Fix: Character Sheet passive Investigation and Insight (and every skill bonus) now update as soon as an ability score or level is edited, so the first save stores the right values",
    "Fix: the multiclass dialog keeps a single-class character's subclass; level-up raises the class it was started for instead of always the first class; a half-typed or incomplete class field no longer overwrites a multiclass character's classes",
    "Fix: Character Sheet spell save DC and spell attack bonus are now right as soon as a character loads (they briefly showed wrong values until a score was edited)",
    "Fix: Character Sheet passive Investigation no longer drifts after a reload when Jack of All Trades is on",
    "Fix: multiclass characters keep their per-class levels when saved, and stay multiclass after a reload and save; the multiclass dialog saves the levels it shows"
  ],
  buildTime: new Date().toISOString(),
  author: "Maybeme"
};

console.log(
  `${DM_TOOLBOX_BUILD.name} v${DM_TOOLBOX_BUILD.version} – built ${DM_TOOLBOX_BUILD.buildTime} by ${DM_TOOLBOX_BUILD.author}`
);

// SRD licensing notices: the one place their text, version and reference link are defined. Everything that prints
// them (Journal and character-sheet exports, the diagnostics panel) calls window.getSrdLicenseNotices() and uses the
// fields it returns, including `referenceLabel` for the "SRD x.y.z Reference PDF" line, so no formatter guesses the
// version. `attributionText` is the official statement and is printed exactly as it is here: formatters must not
// link, rewrite or add to it (it already contains the SRD and Creative Commons links). window.SRDLicensing can
// override individual fields before this runs. Scoped so it adds no other globals.
(function () {
  const SRD_VERSION = '5.2.1';
  const DEFAULTS = Object.freeze({
    referenceLabel: `SRD ${SRD_VERSION} Reference PDF`,
    // The official English SRD 5.2.1 PDF, linked from https://www.dndbeyond.com/srd
    srdUrl: 'https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf',
    attributionText: 'This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.',
    productIdentityDisclaimer: 'The DM\'s Toolbox references rules and mechanics from the Dungeons & Dragons 5e System Reference Document 5.2. Wizards of the Coast, Dungeons & Dragons, Forgotten Realms, Ravenloft, Eberron, the dragon ampersand, beholders, githyanki, githzerai, mind flayers, yuan-ti, and all other Wizards of the Coast product identity are trademarks of Wizards of the Coast LLC in the U.S.A. and other countries. The DM\'s Toolbox is not affiliated with, endorsed, sponsored, or specifically approved by Wizards of the Coast LLC.'
  });

  function resolveLicenseInfo(source) {
    const info = { ...DEFAULTS };
    if (source && typeof source === 'object') {
      Object.keys(DEFAULTS).forEach((key) => {
        if (typeof source[key] === 'string' && source[key].trim()) {
          info[key] = source[key].trim();
        }
      });
    }
    return info;
  }

  window.SRDLicensing = resolveLicenseInfo(window.SRDLicensing);
  window.getSrdLicenseNotices = function getSrdLicenseNotices() {
    return resolveLicenseInfo(window.SRDLicensing);
  };
})();

// Initialize global error handling and diagnostics panel
// Uses dynamic import since site.js is loaded as a regular script
// Diagnostics panel: Press Ctrl+Alt+D to toggle
import('./error-handling.js')
  .then(({ initGlobalErrorHandlers, initDiagnosticsPanel, showUserError }) => {
    initGlobalErrorHandlers();
    initDiagnosticsPanel();
    // Expose showUserError globally for use in non-module scripts
    window.showUserError = showUserError;
  })
  .catch(err => {
    // Silently fail - error handling is optional enhancement
    console.warn('Error handling module not available:', err.message);
  });

import('./modules/content-pack-manager.js')
  .then(async ({ ContentPackManager }) => {
    const manager = ContentPackManager;
    if (manager?.initialize) {
      try {
        await manager.initialize();
      } catch (err) {
        console.warn('Content pack manager failed to initialize:', err);
      }
    }

    const uiPromise = import('./modules/content-pack-ui.js')
      .then(({ initContentPackUi }) => {
        initContentPackUi(manager);
      })
      .catch((uiErr) => {
        console.warn('Content pack UI module not available:', uiErr.message);
      });

    const runtimePromise = import('./modules/content-pack-runtime.js')
      .then(async ({ initContentPackRuntime }) => {
        if (typeof document !== 'undefined' && document.readyState === 'loading') {
          // Ensure SRD data scripts (spells, level-up data) finish loading before the baseline snapshot
          await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
        }
        initContentPackRuntime(manager);
      })
      .catch((runtimeErr) => {
        console.warn('Content pack runtime module not available:', runtimeErr.message);
      });

    await Promise.allSettled([uiPromise, runtimePromise]);
  })
  .catch((err) => {
    console.warn('Content pack manager module not available:', err.message);
  });

// Initialize IndexedDB if available
if (typeof IndexedDBStorage !== 'undefined' && IndexedDBStorage.isSupported()) {
  IndexedDBStorage.init()
    .then(() => console.log('✓ IndexedDB ready'))
    .catch(err => console.warn('⚠ IndexedDB initialization failed:', err));
}

(function initSrdGatingRuntime() {
  // Backup storage for original data - allows restoration when packs change
  let dataBackups = null;

  function createDataBackups() {
    if (dataBackups) return; // Already created

    dataBackups = {
      SPELLS_DATA: window.SPELLS_DATA ? JSON.parse(JSON.stringify(window.SPELLS_DATA)) : null,
      LevelUpData: {}
    };

    const data = window.LevelUpData;
    if (data) {
      // Deep copy all data structures that get pruned
      if (data.FEATS) dataBackups.LevelUpData.FEATS = JSON.parse(JSON.stringify(data.FEATS));
      if (data.CLASS_DATA) dataBackups.LevelUpData.CLASS_DATA = JSON.parse(JSON.stringify(data.CLASS_DATA));
      if (data.SUBCLASS_DATA) dataBackups.LevelUpData.SUBCLASS_DATA = JSON.parse(JSON.stringify(data.SUBCLASS_DATA));
      // CLASS_RESOURCES is intentionally excluded from backup — it contains
      // getMax arrow functions that JSON.stringify strips. Content packs never
      // modify CLASS_RESOURCES, so it needs no backup/restore cycle.
      if (data.DEFAULT_CLASS_WEAPONS) dataBackups.LevelUpData.DEFAULT_CLASS_WEAPONS = JSON.parse(JSON.stringify(data.DEFAULT_CLASS_WEAPONS));
      if (data.CLASS_STARTING_GOLD) dataBackups.LevelUpData.CLASS_STARTING_GOLD = JSON.parse(JSON.stringify(data.CLASS_STARTING_GOLD));
      if (data.CLASS_EQUIPMENT_CHOICES) dataBackups.LevelUpData.CLASS_EQUIPMENT_CHOICES = JSON.parse(JSON.stringify(data.CLASS_EQUIPMENT_CHOICES));
      if (data.DEFAULT_CLASS_EQUIPMENT) dataBackups.LevelUpData.DEFAULT_CLASS_EQUIPMENT = JSON.parse(JSON.stringify(data.DEFAULT_CLASS_EQUIPMENT));
      if (data.BACKGROUND_DATA) dataBackups.LevelUpData.BACKGROUND_DATA = JSON.parse(JSON.stringify(data.BACKGROUND_DATA));
      if (data.FIGHTING_STYLE_DATA) dataBackups.LevelUpData.FIGHTING_STYLE_DATA = JSON.parse(JSON.stringify(data.FIGHTING_STYLE_DATA));
      if (data.PACT_BOON_DATA) dataBackups.LevelUpData.PACT_BOON_DATA = JSON.parse(JSON.stringify(data.PACT_BOON_DATA));
      if (data.ELDRITCH_INVOCATION_DATA) dataBackups.LevelUpData.ELDRITCH_INVOCATION_DATA = JSON.parse(JSON.stringify(data.ELDRITCH_INVOCATION_DATA));
      if (data.METAMAGIC_DATA) dataBackups.LevelUpData.METAMAGIC_DATA = JSON.parse(JSON.stringify(data.METAMAGIC_DATA));
      if (data.RACE_DATA) dataBackups.LevelUpData.RACE_DATA = JSON.parse(JSON.stringify(data.RACE_DATA));
      if (data.SUBRACE_DATA) dataBackups.LevelUpData.SUBRACE_DATA = JSON.parse(JSON.stringify(data.SUBRACE_DATA));
      if (data.BEAST_FORMS) dataBackups.LevelUpData.BEAST_FORMS = JSON.parse(JSON.stringify(data.BEAST_FORMS));
      if (data.ARTIFICER_INFUSIONS) dataBackups.LevelUpData.ARTIFICER_INFUSIONS = JSON.parse(JSON.stringify(data.ARTIFICER_INFUSIONS));
    }
  }

  function restoreFromBackups() {
    if (!dataBackups) return;

    // Restore spells
    if (dataBackups.SPELLS_DATA && window.SPELLS_DATA) {
      window.SPELLS_DATA.length = 0;
      window.SPELLS_DATA.push(...JSON.parse(JSON.stringify(dataBackups.SPELLS_DATA)));
    }

    // Restore LevelUpData structures
    const data = window.LevelUpData;
    const backup = dataBackups.LevelUpData;
    if (data && backup) {
      const keysToRestore = [
        'FEATS', 'CLASS_DATA', 'SUBCLASS_DATA', 'DEFAULT_CLASS_WEAPONS',
        'CLASS_STARTING_GOLD', 'CLASS_EQUIPMENT_CHOICES', 'DEFAULT_CLASS_EQUIPMENT',
        'BACKGROUND_DATA', 'FIGHTING_STYLE_DATA', 'PACT_BOON_DATA', 'ELDRITCH_INVOCATION_DATA',
        'METAMAGIC_DATA', 'RACE_DATA', 'SUBRACE_DATA', 'BEAST_FORMS', 'ARTIFICER_INFUSIONS'
      ];

      keysToRestore.forEach((key) => {
        if (backup[key]) {
          // Clear existing and restore from backup
          if (Array.isArray(data[key])) {
            data[key].length = 0;
            data[key].push(...JSON.parse(JSON.stringify(backup[key])));
          } else if (typeof data[key] === 'object') {
            Object.keys(data[key]).forEach((k) => delete data[key][k]);
            Object.assign(data[key], JSON.parse(JSON.stringify(backup[key])));
          }
        }
      });
    }
  }

  function filterArrayInPlace(filter, type, arr, selector) {
    if (!Array.isArray(arr)) return;
    const filtered = filter.filterArray(type, arr, selector);
    if (!filtered || filtered === arr) return;
    arr.length = 0;
    arr.push(...filtered);
  }

  function stripDisallowedClasses(filter, obj) {
    if (!obj) return;
    Object.keys(obj).forEach((className) => {
      if (!filter.isAllowed('class', className)) {
        delete obj[className];
      }
    });
  }

  function pruneSpells(filter) {
    if (!Array.isArray(window.SPELLS_DATA)) return;
    filterArrayInPlace(filter, 'spell', window.SPELLS_DATA, (spell) => spell?.title?.trim());
  }

  function pruneClassResources(filter, data) {
    const resourceTable = data.CLASS_RESOURCES;
    if (!resourceTable) return;

    Object.keys(resourceTable).forEach((className) => {
      if (!filter.isAllowed('class', className)) {
        delete resourceTable[className];
        return;
      }

      const entries = resourceTable[className] || [];
      const kept = entries.filter((entry) => filter.isAllowed('class-resource', `class-resource:${className}:${entry.name}`));

      if (kept.length) {
        resourceTable[className] = kept;
      } else {
        delete resourceTable[className];
      }
    });
  }

  function pruneSubclassData(filter, data) {
    const subclasses = data.SUBCLASS_DATA;
    if (!subclasses) return;

    Object.keys(subclasses).forEach((className) => {
      if (!filter.isAllowed('class', className)) {
        delete subclasses[className];
        return;
      }

      const options = subclasses[className]?.options;
      if (!options) return;
      filter.filterObject('subclass', options, (subclassName) => `${className}:${subclassName}`);
      if (!Object.keys(options).length) {
        delete subclasses[className];
      }
    });
  }

  function pruneBeasts(filter, data) {
    const beastForms = data.BEAST_FORMS;
    if (!beastForms) return;

    Object.keys(beastForms).forEach((crKey) => {
      filterArrayInPlace(filter, 'beast', beastForms[crKey], (beast) => {
        if (!beast?.name) return null;
        return beast.cr ? `${beast.name} (CR ${beast.cr})` : beast.name;
      });
      if (!beastForms[crKey]?.length) {
        delete beastForms[crKey];
      }
    });
  }

  function pruneArtificerInfusions(filter, data) {
    const tables = data.ARTIFICER_INFUSIONS;
    if (!tables) return;

    Object.keys(tables).forEach((levelKey) => {
      filterArrayInPlace(filter, 'artificer-infusion', tables[levelKey], (infusion) => infusion?.name);
      if (!tables[levelKey]?.length) {
        delete tables[levelKey];
      }
    });
  }

  function pruneLevelUpData(filter) {
    const data = window.LevelUpData;
    if (!data) return;

    if (data.FEATS) {
      filter.filterObject('feat', data.FEATS, (name) => name);
    }

    if (data.CLASS_DATA) {
      filter.filterObject('class', data.CLASS_DATA, (className) => className);
    }

    stripDisallowedClasses(filter, data.DEFAULT_CLASS_WEAPONS);

    pruneSubclassData(filter, data);
    pruneClassResources(filter, data);

    if (data.CLASS_STARTING_GOLD) {
      filter.filterObject('class-starting-gold', data.CLASS_STARTING_GOLD, (className) => `class-starting-gold:${className}`);
    }

    if (data.CLASS_EQUIPMENT_CHOICES) {
      filter.filterObject('class-equipment-choice', data.CLASS_EQUIPMENT_CHOICES, (className) => `class-equip-choice:${className}`);
      stripDisallowedClasses(filter, data.CLASS_EQUIPMENT_CHOICES);
    }

    if (data.DEFAULT_CLASS_EQUIPMENT) {
      filter.filterObject('class-equipment-default', data.DEFAULT_CLASS_EQUIPMENT, (className) => `class-equip-default:${className}`);
      stripDisallowedClasses(filter, data.DEFAULT_CLASS_EQUIPMENT);
    }

    if (data.BACKGROUND_DATA) {
      filter.filterObject('background', data.BACKGROUND_DATA, (name) => name);
    }

    // Filter class feature options by SRD allowlist
    if (data.FIGHTING_STYLE_DATA) {
      filter.filterObject('fighting-style', data.FIGHTING_STYLE_DATA, (name) => name);
    }

    if (data.PACT_BOON_DATA) {
      filter.filterObject('pact-boon', data.PACT_BOON_DATA, (name) => name);
    }

    if (data.ELDRITCH_INVOCATION_DATA) {
      filter.filterObject('eldritch-invocation', data.ELDRITCH_INVOCATION_DATA, (name) => name);
    }

    if (data.METAMAGIC_DATA) {
      filter.filterObject('metamagic', data.METAMAGIC_DATA, (name) => name);
    }

    if (data.SUBRACE_DATA) {
      filter.filterObject('subrace', data.SUBRACE_DATA, (key) => key);
    }

    pruneBeasts(filter, data);
    pruneArtificerInfusions(filter, data);
  }

  function parseSrdRequirements(raw = '') {
    return raw
      .split(',')
      .map((token) => token.trim())
      .filter(Boolean)
      .map((token) => {
        const [type, ...rest] = token.split(':');
        return { type: (type || '').trim(), id: rest.join(':').trim() };
      })
      .filter(({ type, id }) => Boolean(type && id));
  }

  function updateSrdNotices(group) {
    if (!group || typeof document === 'undefined') {
      return;
    }
    const hasHidden = Boolean(document.querySelector(`[data-srd-block-group="${group}"][data-srd-hidden="true"]`));
    document.querySelectorAll(`[data-srd-notice-for="${group}"]`).forEach((node) => {
      node.classList.toggle('d-none', !hasHidden);
      if (hasHidden) {
        const tooltipText = node.getAttribute('data-srd-tooltip');
        if (tooltipText && window.bootstrap?.Tooltip && !node.dataset.srdTooltipInit) {
          new window.bootstrap.Tooltip(node, {
            title: tooltipText,
            placement: node.getAttribute('data-srd-tooltip-placement') || 'top'
          });
          node.dataset.srdTooltipInit = 'true';
        }
      }
    });
  }

  function hideSrdDomNode(node) {
    if (!node) return;
    if (node.tagName === 'OPTION') {
      node.hidden = true;
      node.disabled = true;
      if (node.selected) {
        node.selected = false;
        node.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else {
      node.classList.add('d-none');
      node.setAttribute('aria-hidden', 'true');
    }
    node.setAttribute('data-srd-hidden', 'true');
  }

  function showSrdDomNode(node) {
    if (!node) return;
    if (node.tagName === 'OPTION') {
      node.hidden = false;
      node.disabled = false;
    } else {
      node.classList.remove('d-none');
      node.removeAttribute('aria-hidden');
    }
    node.removeAttribute('data-srd-hidden');
  }

  function syncSrdDomNode(filter, node) {
    if (!filter || !node || node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    const raw = node.getAttribute('data-srd-block');
    if (!raw) {
      return;
    }
    const requirements = parseSrdRequirements(raw);
    if (!requirements.length) {
      return;
    }
    const shouldHide = requirements.some(({ type, id }) => !filter.isAllowed(type, id));
    const group = node.getAttribute('data-srd-block-group');
    if (shouldHide) {
      if (node.getAttribute('data-srd-hidden') !== 'true') {
        hideSrdDomNode(node);
        updateSrdNotices(group);
      }
      return;
    }
    if (node.getAttribute('data-srd-hidden') === 'true') {
      showSrdDomNode(node);
      updateSrdNotices(group);
    }
  }

  function refreshSrdNodes(filter) {
    document.querySelectorAll('[data-srd-block]').forEach((node) => syncSrdDomNode(filter, node));
  }

  function initSrdDomGating(filter) {
    if (!filter || typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }

    refreshSrdNodes(filter);

    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((added) => {
          if (added.nodeType !== Node.ELEMENT_NODE) {
            return;
          }
          if (added.matches?.('[data-srd-block]')) {
            syncSrdDomNode(filter, added);
          }
          added.querySelectorAll?.('[data-srd-block]').forEach((child) => syncSrdDomNode(filter, child));
        });
      });
    });

    observer.observe(document.body, { childList: true, subtree: true });

    window.addEventListener('dmtoolbox:packs-applied', () => {
      try {
        // Reset filter to base SRD allowlist, then merge pack allowlists
        if (filter.resetToBaseAllowlist) {
          filter.resetToBaseAllowlist();
        }

        // Merge content pack allowlists into the filter
        const packManager = window.ContentPackManager;
        if (packManager && filter.mergePackAllowlist) {
          const context = packManager.getMergedContext();
          if (context && context.allowlist) {
            filter.mergePackAllowlist(context.allowlist);
          }
        }

        // Restore original data before re-filtering
        restoreFromBackups();

        // Re-filter all data structures when packs are applied/removed
        pruneSpells(filter);
        pruneLevelUpData(filter);
        // Refresh DOM elements with updated filter state
        refreshSrdNodes(filter);

        // Signal that SRD filtering is complete - content pack runtime can now re-apply records
        window.dispatchEvent(new CustomEvent('dmtoolbox:srd-filtered'));
      } catch (err) {
        console.warn('SRD gating refresh failed:', err);
      }
    });
  }

  // DOMContentLoaded, not load: this script comes first, so the data is pruned before any page's own
  // DOMContentLoaded listener draws it, and no page has to wait for its images to show the right list.
  document.addEventListener('DOMContentLoaded', () => {
    const filter = window.SRDContentFilter;
    if (!filter) return;

    try {
      // Create backups before first prune so we can restore when packs change
      createDataBackups();

      pruneSpells(filter);
      pruneLevelUpData(filter);
      initSrdDomGating(filter);
    } catch (err) {
      console.warn('SRD gating failed:', err);
    }
  });
})();