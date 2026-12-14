/**
 * Settings screen: one volume slider, camera + difficulty presets, the control
 * hint switch and the two-tap progress reset.
 *
 * The DOM is built once and `refresh()` only syncs it from the model, so there
 * are no per-render listeners to re-attach or leak — every listener is tied to
 * one AbortController that `destroy()` aborts.
 */
import type { MenuActions, MenuModel, Screen, SettingsState } from './types';
import { el } from './types';

type CameraMode = SettingsState['cameraMode'];

const CAMERA_OPTIONS: ReadonlyArray<{ label: string; value: CameraMode }> = [
  { label: 'CHASE', value: 'chase' },
  { label: 'BROADCAST', value: 'broadcast' },
];

const DIFFICULTY_OPTIONS: ReadonlyArray<{ label: string; value: number }> = [
  { label: 'EASY', value: 0.88 },
  { label: 'NORMAL', value: 1 },
  { label: 'HARD', value: 1.15 },
];

const RESET_LABEL = 'RESET ALL PROGRESS';
const RESET_ARMED_LABEL = 'TAP AGAIN TO CONFIRM';
const RESET_ARM_MS = 4000;
/** The `--red` token; inline because menu.css has no class for the armed state. */
const ARMED_RED = '#e03131';

/** 0..1 -> the 0..100 integer the range input and its readout show. */
function toPercent(v: number): number {
  return Math.round(Math.min(1, Math.max(0, v)) * 100);
}

/** The model may hold any multiplier, so snap it to the closest preset. */
function nearestDifficulty(d: number): number {
  let best = DIFFICULTY_OPTIONS[0];
  for (const opt of DIFFICULTY_OPTIONS) {
    if (Math.abs(opt.value - d) < Math.abs(best.value - d)) best = opt;
  }
  return best.value;
}

export function createSettingsScreen(actions: MenuActions): Screen {
  const ac = new AbortController();
  const { signal } = ac;

  const card = el('div', 'im-card');
  card.appendChild(el('div', 'im-card-title', 'SETTINGS'));

  // ---- AUDIO --------------------------------------------------------------
  const audioSection = el('div', 'im-section');
  audioSection.appendChild(el('h3', undefined, 'AUDIO'));

  const volumeRow = el('div', 'im-slider');
  const volumeLabel = el('label', undefined, 'VOLUME');
  volumeLabel.htmlFor = 'im-set-volume';
  const volumeInput = el('input');
  volumeInput.type = 'range';
  volumeInput.id = 'im-set-volume';
  volumeInput.min = '0';
  volumeInput.max = '100';
  volumeInput.step = '1';
  const volumeVal = el('div', 'val', '0');

  volumeInput.addEventListener('input', () => {
    const pct = Number(volumeInput.value);
    volumeVal.textContent = String(pct);
    actions.setSettings({ master: pct / 100 });
  }, { signal });
  // Sound the tick once on release; a click per input event would stutter mid-drag.
  volumeInput.addEventListener('change', () => {
    actions.setSettings({ master: Number(volumeInput.value) / 100 });
    actions.click();
  }, { signal });

  volumeRow.append(volumeLabel, volumeInput, volumeVal);
  audioSection.appendChild(volumeRow);
  card.appendChild(audioSection);

  // ---- GAMEPLAY -----------------------------------------------------------
  const gameplaySection = el('div', 'im-section');
  gameplaySection.appendChild(el('h3', undefined, 'GAMEPLAY'));

  const cameraRow = el('div', 'im-toggle');
  const cameraGroup = el('div', 'im-row');
  const cameraButtons = CAMERA_OPTIONS.map((opt) => {
    const btn = el('button', 'im-opt', opt.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      actions.setSettings({ cameraMode: opt.value });
      actions.click();
    }, { signal });
    cameraGroup.appendChild(btn);
    return { btn, value: opt.value };
  });
  cameraRow.append(el('span', undefined, 'CAMERA'), cameraGroup);
  gameplaySection.appendChild(cameraRow);

  // Three options next to a label stop fitting on a phone, so difficulty gets a
  // label line of its own plus a full-width three-column grid of buttons.
  const difficultyLabel = el('div', 'im-toggle');
  difficultyLabel.appendChild(el('span', undefined, 'DIFFICULTY'));
  const difficultyGroup = el('div', 'im-grid c3');
  const difficultyButtons = DIFFICULTY_OPTIONS.map((opt) => {
    const btn = el('button', 'im-opt', opt.label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      actions.setSettings({ difficulty: opt.value });
      actions.click();
    }, { signal });
    difficultyGroup.appendChild(btn);
    return { btn, value: opt.value };
  });
  gameplaySection.append(difficultyLabel, difficultyGroup);

  const hintsRow = el('div', 'im-toggle');
  hintsRow.setAttribute('role', 'switch');
  hintsRow.tabIndex = 0;
  const hintsSwitch = el('div', 'im-switch');
  hintsRow.append(el('span', undefined, 'CONTROL HINTS'), hintsSwitch);

  let hintsOn = true;
  const paintHints = (on: boolean): void => {
    hintsOn = on;
    hintsSwitch.classList.toggle('on', on);
    hintsRow.setAttribute('aria-checked', String(on));
  };
  const flipHints = (): void => {
    const next = !hintsOn;
    paintHints(next); // optimistic; the next refresh() re-reads the model
    actions.setSettings({ hints: next });
    actions.click();
  };
  // The whole row is the hit area so the switch is reachable on a phone; the
  // switch itself is the visual state only.
  hintsRow.addEventListener('click', flipHints, { signal });
  hintsRow.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    flipHints();
  }, { signal });
  gameplaySection.appendChild(hintsRow);
  card.appendChild(gameplaySection);

  // ---- PROGRESS -----------------------------------------------------------
  const progressSection = el('div', 'im-section');
  progressSection.appendChild(el('h3', undefined, 'PROGRESS'));

  const resetBtn = el('button', 'im-cta ghost', RESET_LABEL);
  resetBtn.type = 'button';
  let resetTimer: number | undefined;

  const disarmReset = (): void => {
    if (resetTimer !== undefined) {
      window.clearTimeout(resetTimer);
      resetTimer = undefined;
    }
    delete resetBtn.dataset['armed'];
    resetBtn.textContent = RESET_LABEL;
    resetBtn.style.color = '';
  };

  resetBtn.addEventListener('click', () => {
    if (resetBtn.dataset['armed'] !== '1') {
      resetBtn.dataset['armed'] = '1';
      resetBtn.textContent = RESET_ARMED_LABEL;
      resetBtn.style.color = ARMED_RED;
      resetTimer = window.setTimeout(disarmReset, RESET_ARM_MS);
      actions.click();
      return;
    }
    // Second tap inside the window: the wipe and its toast belong to the caller.
    disarmReset();
    actions.click();
    actions.resetProgress();
  }, { signal });

  progressSection.appendChild(resetBtn);
  card.appendChild(progressSection);

  const playBtn = el('button', 'im-cta', 'PLAY');
  playBtn.type = 'button';
  playBtn.addEventListener('click', () => actions.play(), { signal });
  card.appendChild(playBtn);

  return {
    el: card,
    refresh(model: MenuModel): void {
      const volume = toPercent(model.settings.master);
      volumeInput.value = String(volume);
      volumeVal.textContent = String(volume);

      for (const opt of cameraButtons) {
        opt.btn.classList.toggle('sel', opt.value === model.settings.cameraMode);
      }
      const difficulty = nearestDifficulty(model.settings.difficulty);
      for (const opt of difficultyButtons) {
        opt.btn.classList.toggle('sel', opt.value === difficulty);
      }

      paintHints(model.settings.hints);
    },
    destroy(): void {
      if (resetTimer !== undefined) window.clearTimeout(resetTimer);
      ac.abort();
      card.remove();
    },
  };
}
