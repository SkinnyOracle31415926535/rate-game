(() => {
  'use strict';

  const APP_ID = 'rate-game';
  const MANIFEST_VERSION = 1;
  const MAX_RECORD_BYTES = 128 * 1024;
  const MAX_SKILL_RECORDS = 1000;
  const SKILL_LOCK = 'rate-game:skill-storage-v1';
  const STORAGE_KEYS = Object.freeze({
    notes: 'gymnasticsRateGameNotes',
    presets: 'gymnasticsRateGameSkillPresets',
    hidden: 'gymnasticsRateGameHiddenBuiltInSkillPresets',
  });
  const PRESET_FIELDS = Object.freeze([
    'name',
    'targetRate',
    'rateUnit',
    'samplePasses',
    'roundMin',
    'pointGoal',
    'passGoal',
  ]);
  const CUSTOM_VALUE_FIELDS = Object.freeze([
    'kind',
    'preset_key',
    'name',
    'target_rate',
    'rate_unit',
    'sample_passes',
    'round_minutes',
    'point_goal',
    'pass_goal',
  ]);

  const titlebar = document.querySelector('.titlebar');
  if (!document.body || !titlebar) return;

  const openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.className = 'rate-sync-open';
  openButton.dataset.state = 'disconnected';
  openButton.textContent = 'Sync & backup';
  titlebar.append(openButton);

  const dialog = document.createElement('dialog');
  dialog.className = 'rate-sync-dialog';
  dialog.setAttribute('aria-labelledby', 'rate-sync-title');
  dialog.innerHTML = `
    <div class="rate-sync-window">
      <div class="rate-sync-heading">
        <div>
          <p class="rate-sync-kicker">RYAN-ONLY APP SYNC</p>
          <h2 id="rate-sync-title">Sync & backup</h2>
        </div>
        <button type="button" class="rate-sync-close" data-rate-sync-close
          aria-label="Close sync and backup window">×</button>
      </div>
      <p class="rate-sync-copy">
        Notes and saved skill settings can sync between Ryan’s browsers.
      </p>
      <p class="rate-sync-safety">
        Only Rate Game’s three saved-data keys are read. Gameplay state and every
        unrelated browser key stay outside synchronization.
      </p>
      <div class="rate-sync-state" data-rate-sync-state data-state="disconnected">
        <strong data-rate-sync-state-label>Disconnected</strong>
        <span data-rate-sync-state-message>Local records stay on this device.</span>
      </div>
      <p class="rate-sync-alert" data-rate-sync-alert role="alert" hidden></p>
      <div class="rate-sync-actions">
        <button type="button" class="is-primary" data-rate-sync-connect data-sync-action>
          Connect as Ryan
        </button>
        <button type="button" data-rate-sync-now data-sync-action>Sync now</button>
        <button type="button" data-rate-sync-backup data-sync-action>Download local backup</button>
        <button type="button" data-rate-sync-preview data-sync-action>
          Create backup & preview
        </button>
        <button type="button" data-rate-sync-disconnect data-sync-action>Disconnect</button>
        <button type="button" data-rate-sync-reset data-sync-action>Reset device connection</button>
      </div>
      <section class="rate-sync-review" data-rate-sync-review hidden
        aria-labelledby="rate-sync-review-title">
        <h3 id="rate-sync-review-title">Migration preview</h3>
        <p data-rate-sync-counts></p>
        <p class="rate-sync-zero-write" data-rate-sync-zero-write></p>
        <div class="rate-sync-records" data-rate-sync-records></div>
        <button type="button" class="is-primary" data-rate-sync-apply data-sync-action disabled>
          Apply reviewed migration
        </button>
      </section>
      <section class="rate-sync-conflicts" data-rate-sync-conflicts hidden
        aria-labelledby="rate-sync-conflicts-title">
        <h3 id="rate-sync-conflicts-title">Sync conflicts</h3>
        <p>Choose the complete Rate Game record. No value is selected automatically.</p>
        <div class="rate-sync-conflict-list" data-rate-sync-conflict-list></div>
      </section>
      <p class="rate-sync-footnote">
        Authentication stays only in this open page. Local changes remain saved if the
        service is disconnected or offline.
      </p>
    </div>
  `;
  document.body.append(dialog);

  const closeButton = dialog.querySelector('[data-rate-sync-close]');
  const connectButton = dialog.querySelector('[data-rate-sync-connect]');
  const syncButton = dialog.querySelector('[data-rate-sync-now]');
  const backupButton = dialog.querySelector('[data-rate-sync-backup]');
  const previewButton = dialog.querySelector('[data-rate-sync-preview]');
  const disconnectButton = dialog.querySelector('[data-rate-sync-disconnect]');
  const resetButton = dialog.querySelector('[data-rate-sync-reset]');
  const applyButton = dialog.querySelector('[data-rate-sync-apply]');
  const stateBox = dialog.querySelector('[data-rate-sync-state]');
  const stateLabel = dialog.querySelector('[data-rate-sync-state-label]');
  const stateMessage = dialog.querySelector('[data-rate-sync-state-message]');
  const alertBox = dialog.querySelector('[data-rate-sync-alert]');
  const review = dialog.querySelector('[data-rate-sync-review]');
  const counts = dialog.querySelector('[data-rate-sync-counts]');
  const zeroWrite = dialog.querySelector('[data-rate-sync-zero-write]');
  const records = dialog.querySelector('[data-rate-sync-records]');
  const conflicts = dialog.querySelector('[data-rate-sync-conflicts]');
  const conflictList = dialog.querySelector('[data-rate-sync-conflict-list]');
  const actionButtons = Array.from(dialog.querySelectorAll('[data-sync-action]'));

  let client = null;
  let notesHandle = null;
  let skillHandle = null;
  let previewResult = null;
  let busy = false;
  let initialized = false;
  let conflictRender = 0;
  let restoreFocus = null;

  const stateLabels = Object.freeze({
    disconnected: 'Disconnected',
    review: 'Migration review required',
    syncing: 'Syncing',
    synced: 'Synced',
    offline: 'Offline',
    conflict: 'Conflict needs review',
  });

  const showAlert = (message = '') => {
    alertBox.hidden = !message;
    alertBox.textContent = message;
  };

  const isPlainObject = (value) => (
    value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );

  const hasExactKeys = (value, expected) => {
    if (!isPlainObject(value)) return false;
    const actual = Object.keys(value).sort();
    const wanted = expected.slice().sort();
    return actual.length === wanted.length
      && actual.every((key, index) => key === wanted[index]);
  };

  const normalizedPresetKey = (name) => (
    String(name || '').replace(/^\s+|\s+$/g, '').toLowerCase()
  );

  const builtInKeys = () => new Set((window.builtInSkillPresets || []).map((preset) => (
    normalizedPresetKey(preset.name)
  )));

  const byteLength = (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

  const finiteStringAtLeast = (value, minimum, integer = false) => (
    typeof value === 'string'
    && value.trim() !== ''
    && Number.isFinite(Number(value))
    && Number(value) >= minimum
    && (!integer || Number.isInteger(Number(value)))
  );

  const validPreset = (key, preset) => (
    typeof key === 'string'
    && key.length > 0
    && normalizedPresetKey(key) === key
    && hasExactKeys(preset, PRESET_FIELDS)
    && typeof preset.name === 'string'
    && preset.name.length > 0
    && preset.name.length <= 500
    && normalizedPresetKey(preset.name) === key
    && finiteStringAtLeast(preset.targetRate, 0.01)
    && ['second', 'minute'].includes(preset.rateUnit)
    && finiteStringAtLeast(preset.samplePasses, 2, true)
    && finiteStringAtLeast(preset.roundMin, 0.1)
    && finiteStringAtLeast(preset.pointGoal, 1, true)
    && finiteStringAtLeast(preset.passGoal, 1, true)
  );

  const parseJson = (raw, label) => {
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error(`${label} are not valid JSON. The exact local value was preserved.`);
    }
  };

  const parsePresetMap = (raw) => {
    const safe = Object.create(null);
    if (raw === null) return safe;
    const parsed = parseJson(raw, 'Saved skill settings');
    if (!isPlainObject(parsed)) {
      throw new Error('Saved skill settings have an invalid shape. The exact local value was preserved.');
    }
    for (const key of Object.keys(parsed)) {
      if (!validPreset(key, parsed[key])) {
        throw new Error('A saved skill setting is invalid. The exact local value was preserved.');
      }
      safe[key] = { ...parsed[key] };
    }
    return safe;
  };

  const parseHidden = (raw) => {
    if (raw === null) return [];
    const parsed = parseJson(raw, 'Hidden built-in choices');
    const allowed = builtInKeys();
    if (!Array.isArray(parsed)
      || new Set(parsed).size !== parsed.length
      || parsed.some((key) => (
        typeof key !== 'string'
        || normalizedPresetKey(key) !== key
        || !allowed.has(key)
      ))) {
      throw new Error('Hidden built-in choices are invalid. The exact local value was preserved.');
    }
    return parsed.slice();
  };

  const readSkillSnapshot = () => {
    const presets = parsePresetMap(localStorage.getItem(STORAGE_KEYS.presets));
    const hidden = parseHidden(localStorage.getItem(STORAGE_KEYS.hidden));
    const redundant = hidden.filter((key) => Object.prototype.hasOwnProperty.call(presets, key));
    const count = Object.keys(presets).length + hidden.length - redundant.length;
    if (count > MAX_SKILL_RECORDS) {
      throw new Error(
        `Rate Game has ${count} skill records; synchronization is limited to ${MAX_SKILL_RECORDS}. `
        + 'The exact local values were preserved.',
      );
    }
    return { presets, hidden, redundant, count };
  };

  const presetToValue = (key, preset) => ({
    kind: 'custom',
    preset_key: key,
    name: preset.name,
    target_rate: preset.targetRate,
    rate_unit: preset.rateUnit,
    sample_passes: preset.samplePasses,
    round_minutes: preset.roundMin,
    point_goal: preset.pointGoal,
    pass_goal: preset.passGoal,
  });

  const valueToPreset = (value) => ({
    name: value.name,
    targetRate: value.target_rate,
    rateUnit: value.rate_unit,
    samplePasses: value.sample_passes,
    roundMin: value.round_minutes,
    pointGoal: value.point_goal,
    passGoal: value.pass_goal,
  });

  const validSkillValue = (value) => {
    if (!isPlainObject(value) || typeof value.preset_key !== 'string'
      || normalizedPresetKey(value.preset_key) !== value.preset_key
      || !value.preset_key) return false;
    if (value.kind === 'hidden-built-in') {
      return hasExactKeys(value, ['kind', 'preset_key']) && builtInKeys().has(value.preset_key);
    }
    if (value.kind !== 'custom' || !hasExactKeys(value, CUSTOM_VALUE_FIELDS)) return false;
    return validPreset(value.preset_key, valueToPreset(value)) && byteLength(value) <= MAX_RECORD_BYTES;
  };

  const skillRecordId = async (key) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    return `skill:${Array.from(new Uint8Array(digest), (byte) => (
      byte.toString(16).padStart(2, '0')
    )).join('')}`;
  };

  const verifySkillRecordId = async (recordId, key) => (
    typeof recordId === 'string' && recordId === await skillRecordId(key)
  );

  const withSkillLock = (callback) => {
    if (!navigator.locks?.request) {
      throw new Error('This browser cannot safely coordinate Rate Game skill storage.');
    }
    return navigator.locks.request(SKILL_LOCK, { mode: 'exclusive' }, callback);
  };

  const requireWriteMetadata = (metadata) => {
    if (!metadata || !['local', 'remote-migration'].includes(metadata.source)) {
      throw new Error('The sync client requested an invalid Rate Game local-write source.');
    }
  };

  const requireRemoteMetadata = (metadata) => {
    if (!metadata || !['remote', 'migration'].includes(metadata.source)) {
      throw new Error('The sync client requested an invalid Rate Game remote-write source.');
    }
  };

  const replaceRaw = (key, raw) => {
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
  };

  const writeSkillSnapshot = (presets, hidden) => {
    const oldPresets = localStorage.getItem(STORAGE_KEYS.presets);
    const oldHidden = localStorage.getItem(STORAGE_KEYS.hidden);
    const newPresets = JSON.stringify(presets);
    const newHidden = JSON.stringify(hidden);
    try {
      localStorage.setItem(STORAGE_KEYS.presets, newPresets);
      localStorage.setItem(STORAGE_KEYS.hidden, newHidden);
    } catch {
      try {
        replaceRaw(STORAGE_KEYS.presets, oldPresets);
        replaceRaw(STORAGE_KEYS.hidden, oldHidden);
      } catch {
        window.blockRateGameSkillStorage?.(
          'Skill storage could not be rolled back. Download the raw backup before continuing.',
        );
      }
      throw new Error('The skill setting was not saved locally; synchronization was not staged.');
    }
  };

  const refreshPresetUi = () => {
    const selected = typeof window.skillName === 'function'
      ? normalizedPresetKey(window.skillName())
      : '';
    window.renderSkillPresetOptions?.(selected);
    window.updateSelectedSkillPreset?.();
  };

  const applySkillValue = async (recordId, value, metadata) => {
    const key = value?.preset_key;
    if (!metadata || typeof key !== 'string'
      || !validSkillValue(value)
      || !await verifySkillRecordId(recordId, key)) {
      throw new Error('A synchronized skill setting was rejected. Local data was preserved.');
    }
    await withSkillLock(async () => {
      const snapshot = readSkillSnapshot();
      if (value.kind === 'custom') {
        snapshot.presets[key] = valueToPreset(value);
        snapshot.hidden = snapshot.hidden.filter((item) => item !== key);
      } else {
        delete snapshot.presets[key];
        if (!snapshot.hidden.includes(key)) snapshot.hidden.push(key);
      }
      snapshot.hidden.sort();
      writeSkillSnapshot(snapshot.presets, snapshot.hidden);
    });
    refreshPresetUi();
  };

  const applySkillDelete = async (recordId, metadata) => {
    if (!metadata || !/^skill:[a-f0-9]{64}$/.test(recordId)) {
      throw new Error('A synchronized skill deletion was rejected. Local data was preserved.');
    }
    await withSkillLock(async () => {
      const snapshot = readSkillSnapshot();
      let matchedKey = null;
      for (const key of new Set([...Object.keys(snapshot.presets), ...snapshot.hidden])) {
        if (await verifySkillRecordId(recordId, key)) {
          matchedKey = key;
          break;
        }
      }
      if (!matchedKey) return;
      delete snapshot.presets[matchedKey];
      snapshot.hidden = snapshot.hidden.filter((item) => item !== matchedKey);
      writeSkillSnapshot(snapshot.presets, snapshot.hidden);
    });
    refreshPresetUi();
  };

  const notesValue = () => {
    const raw = localStorage.getItem(STORAGE_KEYS.notes);
    if (raw === null) return undefined;
    const value = { text: raw };
    if (byteLength(value) > MAX_RECORD_BYTES) {
      throw new Error(
        'Rate Game notes are larger than 128 KiB. They remain local and were not synchronized.',
      );
    }
    return value;
  };

  const validNotesValue = (value) => (
    hasExactKeys(value, ['text'])
    && typeof value.text === 'string'
    && byteLength(value) <= MAX_RECORD_BYTES
  );

  const applyNotes = (value, metadata) => {
    if (!metadata) throw new Error('A synchronized notes update was rejected.');
    const notes = document.getElementById('notes');
    const current = localStorage.getItem(STORAGE_KEYS.notes);
    if (notes && notes.value !== (current === null ? '' : current)) {
      throw new Error('Unsaved note text was preserved for conflict review.');
    }
    if (metadata.deleted) {
      localStorage.removeItem(STORAGE_KEYS.notes);
      if (notes) notes.value = '';
    } else {
      if (!validNotesValue(value)) {
        throw new Error('A synchronized notes record was rejected. Local notes were preserved.');
      }
      localStorage.setItem(STORAGE_KEYS.notes, value.text);
      if (notes) notes.value = value.text;
    }
    window.setNoteStatus?.('Saved');
  };

  const skillAdapter = {
    scope: APP_ID,
    appId: APP_ID,
    collection: 'skill-settings',
    schemaVersion: 1,
    validate: validSkillValue,
    listLocal: () => withSkillLock(async () => {
      const snapshot = readSkillSnapshot();
      const items = [];
      for (const key of Object.keys(snapshot.presets).sort()) {
        items.push({
          recordId: await skillRecordId(key),
          value: presetToValue(key, snapshot.presets[key]),
        });
      }
      for (const key of snapshot.hidden.sort()) {
        if (Object.prototype.hasOwnProperty.call(snapshot.presets, key)) continue;
        items.push({
          recordId: await skillRecordId(key),
          value: { kind: 'hidden-built-in', preset_key: key },
        });
      }
      return items;
    }),
    writeLocal: (recordId, value, metadata) => {
      requireWriteMetadata(metadata);
      return metadata.deleted
        ? applySkillDelete(recordId, metadata)
        : applySkillValue(recordId, value, metadata);
    },
    applyRemote: (recordId, value, metadata) => {
      requireRemoteMetadata(metadata);
      return metadata.deleted
        ? applySkillDelete(recordId, metadata)
        : applySkillValue(recordId, value, metadata);
    },
  };

  const notesAdapter = {
    scope: APP_ID,
    appId: APP_ID,
    collection: 'notes',
    recordId: 'default',
    schemaVersion: 1,
    validate: validNotesValue,
    readLocal: notesValue,
    writeLocal: (value, metadata) => {
      requireWriteMetadata(metadata);
      return applyNotes(value, metadata);
    },
    applyRemote: (value, metadata) => {
      requireRemoteMetadata(metadata);
      return applyNotes(value, metadata);
    },
  };

  const downloadJson = (payload, filename) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const rawBackup = () => ({
    version: 1,
    kind: 'rate_game_browser_local_raw_backup',
    app_id: APP_ID,
    exported_at: new Date().toISOString(),
    records: Object.values(STORAGE_KEYS).map((key) => {
      const value = localStorage.getItem(key);
      return { key, present: value !== null, raw_value: value };
    }),
  });

  const downloadRawBackup = () => {
    const today = new Date().toISOString().slice(0, 10);
    downloadJson(rawBackup(), `rate-game-browser-local-raw-backup-${today}.json`);
  };

  const invalidatePreview = () => {
    previewResult = null;
    review.hidden = true;
    records.replaceChildren();
    applyButton.disabled = true;
  };

  const updateApplyAvailability = () => {
    if (busy || !previewResult) {
      applyButton.disabled = true;
      return;
    }
    const decisions = Array.from(records.querySelectorAll('select[data-record-key]'));
    const blocked = records.querySelector('[data-migration-blocked]');
    applyButton.disabled = Boolean(blocked)
      || previewResult.preview.remoteCount > 0
      || previewResult.preview.writesPerformed !== 0
      || decisions.some((select) => !select.value);
  };

  const friendlyRecordName = (item) => {
    if (item.collection === 'notes') return 'Coach notes';
    if (item.collection === 'skill-settings') return `Skill setting · ${item.recordId}`;
    return `${item.collection} · ${item.recordId}`;
  };

  const makeReviewRow = (item) => {
    const row = document.createElement('div');
    row.className = 'rate-sync-record';
    const identity = document.createElement('strong');
    identity.textContent = friendlyRecordName(item);
    const status = document.createElement('span');
    status.className = 'rate-sync-record-status';
    status.textContent = item.status.replaceAll('-', ' ');
    row.append(identity, status);

    if (item.status === 'content-conflict') {
      const label = document.createElement('label');
      label.textContent = 'Choose the complete record';
      const select = document.createElement('select');
      select.dataset.recordKey = item.recordKey;
      select.innerHTML = `
        <option value="">Choose…</option>
        <option value="keep-local">Keep this device</option>
        <option value="accept-remote">Accept synchronized record</option>
      `;
      select.addEventListener('change', updateApplyAvailability);
      label.append(select);
      row.append(label);
    } else if (item.status === 'schema-conflict' && item.localPresent) {
      const label = document.createElement('label');
      label.textContent = 'This app cannot import the remote schema';
      const select = document.createElement('select');
      select.dataset.recordKey = item.recordKey;
      select.innerHTML = `
        <option value="">Choose…</option>
        <option value="keep-local">Keep this device</option>
      `;
      select.addEventListener('change', updateApplyAvailability);
      label.append(select);
      row.append(label);
    } else if (item.status === 'schema-conflict') {
      const blocked = document.createElement('p');
      blocked.dataset.migrationBlocked = '';
      blocked.textContent =
        'This synchronized record uses an unsupported schema. Local data was left unchanged.';
      row.append(blocked);
    }
    return row;
  };

  const renderPreview = async (result) => {
    previewResult = result;
    review.hidden = false;
    let redundant = 0;
    try {
      redundant = await withSkillLock(() => readSkillSnapshot().redundant.length);
    } catch {
      // The preview itself already reports adapter validation failures.
    }
    counts.textContent =
      `${result.preview.localCount} local · ${result.preview.remoteCount} synchronized · `
      + `${result.preview.conflictCount} conflict${result.preview.conflictCount === 1 ? '' : 's'}`
      + (redundant ? ` · ${redundant} redundant hidden marker${redundant === 1 ? '' : 's'} ignored` : '');
    zeroWrite.textContent = result.preview.writesPerformed === 0
      ? 'Preview confirmed: 0 writes performed.'
      : 'Preview could not confirm zero writes. Migration is blocked.';
    zeroWrite.dataset.safe = String(result.preview.writesPerformed === 0);
    records.replaceChildren(...result.preview.review.map(makeReviewRow));
    if (result.preview.remoteCount > 0) {
      const blocked = document.createElement('p');
      blocked.dataset.migrationBlocked = '';
      blocked.textContent =
        'First-device migration is blocked because synchronized Rate Game data already exists. '
        + 'Local data was not changed.';
      records.prepend(blocked);
    }
    if (!result.preview.review.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No registered local or synchronized records were found.';
      records.append(empty);
    }
    updateApplyAvailability();
  };

  const renderConflicts = async () => {
    if (!client) return;
    const renderId = ++conflictRender;
    const items = await client.listConflicts();
    if (renderId !== conflictRender) return;
    conflicts.hidden = items.length === 0;
    conflictList.replaceChildren();
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'rate-sync-conflict';
      const parts = String(item.recordKey || '').split('\u001f');
      const collection = parts[2] || '';
      const title = document.createElement('strong');
      title.textContent = parts.length === 4
        ? friendlyRecordName({ collection, recordId: parts[3] })
        : 'Rate Game record';
      const reason = document.createElement('span');
      reason.textContent = `Reason: ${item.reason || 'conflict'}`;
      const actions = document.createElement('div');
      actions.className = 'rate-sync-conflict-actions';
      const revision = Number.isInteger(item.current?.revision) ? item.current.revision : 0;
      for (const [label, strategy] of [
        ['Keep this device', 'keep-local'],
        ['Accept remote', 'accept-remote'],
      ]) {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.textContent = label;
        choice.addEventListener('click', () => {
          void runAction(async () => {
            await client.resolveConflict(item.recordKey, {
              strategy,
              expectedRemoteRevision: revision,
            });
            await renderConflicts();
          });
        });
        actions.append(choice);
      }
      card.append(title, reason, actions);

      if (collection === 'notes' && validNotesValue(item.current?.value)) {
        const mergeLabel = document.createElement('label');
        mergeLabel.textContent = 'Manual merged notes';
        const mergeText = document.createElement('textarea');
        const localText = localStorage.getItem(STORAGE_KEYS.notes) || '';
        mergeText.value = localText === item.current.value.text
          ? localText
          : `${localText}\n\n${item.current.value.text}`;
        const mergeButton = document.createElement('button');
        mergeButton.type = 'button';
        mergeButton.textContent = 'Use merged notes';
        mergeButton.addEventListener('click', () => {
          void runAction(async () => {
            const value = { text: mergeText.value };
            if (!validNotesValue(value)) {
              throw new Error('Merged notes must fit within 128 KiB.');
            }
            await client.resolveConflict(item.recordKey, {
              strategy: 'merge',
              value,
              expectedRemoteRevision: revision,
            });
            await renderConflicts();
          });
        });
        mergeLabel.append(mergeText, mergeButton);
        card.append(mergeLabel);
      }
      conflictList.append(card);
    }
  };

  const showState = (state) => {
    const mode = state?.mode || 'disconnected';
    openButton.dataset.state = mode;
    openButton.title = state?.message || 'Open sync and backup';
    stateBox.dataset.state = mode;
    stateLabel.textContent = stateLabels[mode] || mode;
    stateMessage.textContent = state?.message || 'Local records remain on this device.';
    connectButton.hidden = mode !== 'disconnected';
    syncButton.hidden = !['synced', 'offline', 'conflict'].includes(mode);
    previewButton.hidden = mode !== 'review';
    disconnectButton.hidden = mode === 'disconnected';
    resetButton.hidden = mode !== 'disconnected';
    if (mode === 'conflict') void renderConflicts();
    else {
      conflictRender += 1;
      conflicts.hidden = true;
      conflictList.replaceChildren();
    }
  };

  const setBusy = (next) => {
    busy = next;
    dialog.setAttribute('aria-busy', String(next));
    actionButtons.forEach((button) => {
      if (button === applyButton && !next) return;
      button.disabled = next;
    });
    if (!next) updateApplyAvailability();
  };

  const runAction = async (action) => {
    if (busy) return;
    showAlert('');
    setBusy(true);
    try {
      await action();
    } catch (error) {
      showAlert(error instanceof Error ? error.message : 'The action could not be completed safely.');
    } finally {
      setBusy(false);
    }
  };

  const initialize = async () => {
    try {
      await withSkillLock(() => readSkillSnapshot());
    } catch (error) {
      window.blockRateGameSkillStorage?.(error.message);
      throw error;
    }
    try {
      notesValue();
    } catch (error) {
      showAlert(error.message);
    }
    if (!window.RyanAppSync?.create) {
      throw new Error('Ryan App Sync is unavailable. Raw local backup still works.');
    }
    client = window.RyanAppSync.create({
      appId: APP_ID,
      manifestVersion: MANIFEST_VERSION,
      deviceLabel: `Rate Game · ${navigator.platform || 'browser'}`,
      showStatus: false,
    });
    client.onStateChange(showState);
    skillHandle = await client.registerCollection(skillAdapter);
    notesHandle = await client.register(notesAdapter);
    await client.finalizeRegistration();
    initialized = true;
    showState(client.getState());
  };

  const ready = initialize().catch((error) => {
    showAlert(error instanceof Error ? error.message : 'Ryan App Sync could not initialize.');
    stateMessage.textContent = 'Raw local backup remains available; synchronization is unavailable.';
    connectButton.hidden = true;
    syncButton.hidden = true;
    previewButton.hidden = true;
    disconnectButton.hidden = true;
    throw error;
  });
  ready.catch(() => {});

  const saveSkillSetting = async (key, preset) => {
    const normalized = normalizedPresetKey(key);
    if (normalized !== key || !validPreset(key, preset)) {
      throw new Error('That skill setting is invalid and was not changed.');
    }
    const recordId = await skillRecordId(key);
    const value = presetToValue(key, preset);
    try {
      await ready;
    } catch {
      await applySkillValue(recordId, value, { source: 'local', deleted: false });
      showAlert('Saved locally. Synchronization is unavailable until the storage warning is resolved.');
      return;
    }
    await skillHandle.save(recordId, value);
    invalidatePreview();
  };

  const deleteSkillSetting = async (key, isBuiltIn) => {
    const normalized = normalizedPresetKey(key);
    if (!key || normalized !== key) throw new Error('That skill setting could not be identified.');
    const recordId = await skillRecordId(key);
    const value = { kind: 'hidden-built-in', preset_key: key };
    try {
      await ready;
    } catch {
      if (isBuiltIn) {
        await applySkillValue(recordId, value, { source: 'local', deleted: false });
      } else {
        await applySkillDelete(recordId, { source: 'local', deleted: true });
      }
      showAlert('Changed locally. Synchronization is unavailable until the storage warning is resolved.');
      return;
    }
    if (isBuiltIn) await skillHandle.save(recordId, value);
    else await skillHandle.remove(recordId);
    invalidatePreview();
  };

  window.addEventListener('rate-game-storage-change', (event) => {
    const detail = event.detail;
    if (!detail || detail.source !== 'local' || detail.key !== STORAGE_KEYS.notes) return;
    void (async () => {
      invalidatePreview();
      const value = detail.newRaw === null ? undefined : { text: detail.newRaw };
      if (value && !validNotesValue(value)) {
        showAlert('Notes exceed 128 KiB. They remain saved only on this device and were not truncated.');
        return;
      }
      try {
        await ready;
        if (value) await notesHandle.save(value);
        else await notesHandle.remove();
      } catch (error) {
        showAlert(error instanceof Error
          ? error.message
          : 'Notes stayed local, but could not be queued for synchronization.');
      }
    })();
  });

  window.addEventListener('storage', (event) => {
    if (!Object.values(STORAGE_KEYS).includes(event.key)) return;
    invalidatePreview();
    if (event.key !== STORAGE_KEYS.notes) refreshPresetUi();
  });

  openButton.addEventListener('click', () => {
    restoreFocus = document.activeElement;
    if (!dialog.open) dialog.showModal();
    closeButton.focus();
  });
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    restoreFocus?.focus?.();
    restoreFocus = null;
  });

  connectButton.addEventListener('click', () => {
    void runAction(async () => {
      await ready;
      await client.connect();
    });
  });
  syncButton.addEventListener('click', () => {
    void runAction(async () => {
      await ready;
      await client.sync();
    });
  });
  backupButton.addEventListener('click', () => {
    void runAction(async () => {
      downloadRawBackup();
      if (initialized) await client.exportBackup(true);
      else showAlert('Raw local backup downloaded. Safe sync is unavailable on this page.');
    });
  });
  previewButton.addEventListener('click', () => {
    void runAction(async () => {
      downloadRawBackup();
      await ready;
      await renderPreview(await client.previewMigration({ downloadBackup: true }));
    });
  });
  applyButton.addEventListener('click', () => {
    void runAction(async () => {
      if (!previewResult) throw new Error('Create and review a fresh migration preview.');
      if (previewResult.preview.remoteCount > 0) {
        throw new Error(
          'First-device migration is blocked because synchronized Rate Game records already exist.',
        );
      }
      const resolutions = {};
      records.querySelectorAll('select[data-record-key]').forEach((select) => {
        if (select.value) resolutions[select.dataset.recordKey] = select.value;
      });
      await client.applyMigration(previewResult.plan, resolutions);
      invalidatePreview();
    });
  });
  disconnectButton.addEventListener('click', () => {
    void runAction(async () => {
      await ready;
      await client.disconnect();
      invalidatePreview();
    });
  });
  resetButton.addEventListener('click', () => {
    void runAction(async () => {
      await ready;
      await client.resetDevice();
      invalidatePreview();
    });
  });

  window.GymRateGameSync = Object.freeze({
    appId: APP_ID,
    manifestVersion: MANIFEST_VERSION,
    ready,
    open: () => openButton.click(),
    rawBackup,
    saveSkillSetting,
    deleteSkillSetting,
    showStorageWarning: showAlert,
  });
})();
