import { parsePlan, PlanFormatError, PARSER_VERSION } from './parser.js';
import { bestCompletionInCycleWeek, cycleStatus } from './cycle.js';
import {
  createEmptyState,
  replacePlan,
  refreshPlan,
  shiftCycleWeek,
  restartCycle,
  toggleExercise,
  discardActiveSession,
  finishActiveSession,
  latestCompletionToday,
  activePlan,
  exerciseKey,
  exerciseLog,
  formatLoad,
  initialSetCount,
  lastExecution,
  loadInputValue,
  parseLoad,
  parseReps,
  recordSet,
  removeSet,
  setPlannedSets,
  sessionSetCount,
  SetInputError,
  MAX_SETS_PER_EXERCISE,
} from './state.js';
import { selectUpdateIO } from './updates.js';
import {
  MAX_BACKUP_BYTES,
  BackupFormatError,
  backupFileName,
  createBackup,
  hasBackupContent,
  readBackup,
  selectBackupIO,
  summarizeState,
} from './backup.js';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const KEYBOARD_CLOSE_DELTA = 120;
const INFO_NOTICE_MS = 6000;

const longDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const clockTime = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

export function formatDuration(milliseconds) {
  const totalMinutes = Math.round(milliseconds / 60000);
  if (totalMinutes < 1) return 'menos de 1 min';
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours} h ${String(minutes).padStart(2, '0')} min` : `${minutes} min`;
}

export function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function parseRoute(hash) {
  const workoutMatch = /^#\/treino\/(\d+)$/.exec(hash);
  if (workoutMatch) return { name: 'workout', workoutIndex: Number(workoutMatch[1]) };
  if (hash === '#/historico') return { name: 'history' };
  const entryMatch = /^#\/historico\/(\d+)$/.exec(hash);
  if (entryMatch) return { name: 'history-entry', index: Number(entryMatch[1]) };
  if (hash === '#/concluido') return { name: 'finished' };
  if (hash === '#/backup') return { name: 'backup' };
  return { name: 'home' };
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

export const describeSet = (set) => `${formatLoad(set.loadGrams)} × ${set.reps}`;

const toHex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

function describeError(error) {
  if (error instanceof PlanFormatError) return error.message;
  if (['BackupFormatError', 'SafetyCopyError', 'StorageLimitError', 'StorageWriteError'].includes(error?.name)) return error.message;
  if (error?.name === 'QuotaExceededError') return 'Sem espaço para salvar os dados no aparelho.';
  if (error?.name === 'NotReadableError') return 'Não foi possível ler o arquivo escolhido.';
  return 'Não foi possível salvar os dados.';
}

export function createApp({
  window: win,
  storage,
  now = () => Date.now(),
  digest = (bytes) => win.crypto.subtle.digest('SHA-256', bytes),
  backupIO = selectBackupIO(win),
  updateIO = selectUpdateIO(win),
}) {
  const doc = win.document;
  const root = doc.getElementById('app');
  const notice = doc.getElementById('notice');
  const fileInput = doc.getElementById('plan-file');
  const backupInput = doc.getElementById('backup-file');
  let state = null;
  let refreshScreen = null;
  let renderOpenPanel = null;
  let closeOpenDialog = null;
  let noticeTimer = null;
  let listenersAttached = false;
  let backupBusy = false;

  function el(tag, props = {}, ...children) {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (name.startsWith('on')) node.addEventListener(name.slice(2).toLowerCase(), value);
      else if (name === 'className') node.className = value;
      else node.setAttribute(name, value === true ? '' : String(value));
    }
    node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  }

  function commit(nextState) {
    storage.save(nextState);
    state = nextState;
  }

  function hideNotice() {
    win.clearTimeout(noticeTimer);
    notice.hidden = true;
    notice.replaceChildren();
  }

  function showNotice(text, kind = 'info') {
    hideNotice();
    notice.className = `notice notice-${kind}`;
    notice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    notice.append(
      el('span', { className: 'notice-text' }, text),
      el('button', { type: 'button', className: 'notice-close', 'aria-label': 'Fechar aviso', onClick: hideNotice }, '×'),
    );
    notice.hidden = false;
    if (kind === 'info') noticeTimer = win.setTimeout(hideNotice, INFO_NOTICE_MS);
  }

  function confirmDialog({ title, message, details = null, confirmLabel, cancelLabel = 'Cancelar', destructive = false }) {
    closeOpenDialog?.(false);
    return new Promise((resolve) => {
      const close = (confirmed) => {
        overlay.remove();
        closeOpenDialog = null;
        resolve(confirmed);
      };
      const confirmButton = el(
        'button',
        { type: 'button', className: destructive ? 'btn btn-danger' : 'btn btn-primary', 'data-action': 'confirm', onClick: () => close(true) },
        confirmLabel,
      );
      const overlay = el(
        'div',
        { className: 'overlay', onKeydown: (event) => event.key === 'Escape' && close(false) },
        el(
          'div',
          { className: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dialog-title' },
          el('h2', { id: 'dialog-title' }, title),
          el('p', { className: 'dialog-message' }, message),
          details,
          el(
            'div',
            { className: 'dialog-actions' },
            el(
              'button',
              { type: 'button', className: 'btn btn-secondary', 'data-action': 'cancel', onClick: () => close(false) },
              cancelLabel,
            ),
            confirmButton,
          ),
        ),
      );
      closeOpenDialog = close;
      doc.body.append(overlay);
      confirmButton.focus();
    });
  }

  const currentDepth = () => win.history.state?.depth ?? 0;

  function navigate(hash, { replace = false } = {}) {
    hideNotice();
    if (replace) win.history.replaceState({ depth: currentDepth() }, '', hash);
    else win.history.pushState({ depth: currentDepth() + 1 }, '', hash);
    render();
  }

  function goBack() {
    if (currentDepth() > 0) win.history.back();
    else navigate('#/', { replace: true });
  }

  function normalizeHistoryStack() {
    if (currentDepth() > 0) return;
    let target = win.location.hash;
    if (parseRoute(target).name === 'home' && state.activeSession) {
      target = `#/treino/${state.activeSession.workoutIndex}`;
    }
    win.history.replaceState({ depth: 0 }, '', '#/');
    if (parseRoute(target).name !== 'home') win.history.pushState({ depth: 1 }, '', target);
  }

  function render() {
    refreshScreen = null;
    renderOpenPanel = null;
    root.replaceChildren(buildScreen(parseRoute(win.location.hash)));
    doc.documentElement.scrollTop = 0;
  }

  function buildScreen(route) {
    if (route.name === 'backup') return backupScreen();
    const plan = activePlan(state);
    if (!plan) return homeScreen();
    if (route.name === 'workout' && route.workoutIndex < plan.workouts.length) {
      return workoutScreen(route.workoutIndex);
    }
    if (route.name === 'history') return historyScreen();
    if (route.name === 'history-entry') {
      return route.index < state.history.length ? historyEntryScreen(route.index) : historyScreen();
    }
    if (route.name === 'finished' && state.history.length > 0) return finishedScreen(state.history.at(-1));
    return homeScreen();
  }

  function topBar(title, { showBack = false, action = null } = {}) {
    return el(
      'header',
      { className: 'topbar' },
      showBack
        ? el('button', { type: 'button', className: 'icon-btn', 'aria-label': 'Voltar', onClick: goBack }, '‹')
        : null,
      typeof title === 'string' ? el('h1', { className: 'topbar-title' }, title) : title,
      action,
    );
  }

  const logo = (className, alt = '') => el('img', { className, src: 'konglift_logo.png', alt });

  const wordmark = () =>
    el('span', { className: 'wordmark' }, el('span', { className: 'wordmark-kong' }, 'KONG'), el('span', { className: 'wordmark-lift' }, 'LIFT'));

  const brandTitle = () => el('h1', { className: 'topbar-title brand', 'aria-label': 'KongLift' }, logo('brand-logo'), wordmark());

  const screen = (...children) => el('section', { className: 'screen' }, ...children);
  const content = (...children) => el('div', { className: 'content' }, ...children);

  function importButton(label, className) {
    return el('button', { type: 'button', className, 'data-action': 'import', onClick: () => fileInput.click() }, label);
  }

  function homeScreen() {
    const plan = activePlan(state);
    if (!plan) {
      return screen(
        topBar(brandTitle()),
        content(
          el(
            'div',
            { className: 'card empty' },
            logo('empty-logo', 'KongLift'),
            el('h2', {}, 'Nenhum plano carregado'),
            el('p', { className: 'muted' }, 'Importe o arquivo HTML do seu plano de treino para começar.'),
            importButton('Importar plano', 'btn btn-primary btn-block'),
          ),
          backupButton(),
          appInfo(),
        ),
      );
    }
    return screen(
      topBar(brandTitle(), { action: importButton('Importar', 'btn btn-on-dark') }),
      content(
        el(
          'div',
          { className: 'plan-header' },
          el('h2', { className: 'plan-title' }, plan.title),
          plan.subtitle ? el('p', { className: 'muted' }, plan.subtitle) : null,
        ),
        limitWarning(),
        cycleCard(),
        el(
          'ul',
          { className: 'workout-list' },
          plan.workouts.map((workout, index) => el('li', {}, workoutCard(workout, index))),
        ),
        el(
          'button',
          { type: 'button', className: 'btn btn-secondary btn-block', 'data-action': 'history', onClick: () => navigate('#/historico') },
          `Histórico (${state.history.length})`,
        ),
        backupButton(),
        appInfo(),
      ),
    );
  }

  function storageUsagePercent() {
    let usage;
    try {
      usage = storage.usage?.();
    } catch {
      usage = null;
    }
    if (!usage) return null;
    const ratio = Math.max(usage.stateBytes / usage.maxStateBytes, usage.historyBytes / usage.maxHistoryBytes);
    return { percent: Math.min(100, Math.ceil(ratio * 100)), nearLimit: usage.nearLimit };
  }

  function limitWarning() {
    const usage = storageUsagePercent();
    if (!usage?.nearLimit) return null;
    return el(
      'section',
      { className: 'card limit-card', role: 'status', 'data-section': 'limit' },
      el('h2', { className: 'card-title' }, 'Armazenamento quase cheio'),
      el(
        'p',
        {},
        `Os dados do app ocupam ${usage.percent}% do limite. Exporte um backup agora; ao atingir o limite, novos registros não poderão ser salvos.`,
      ),
    );
  }

  function appInfo() {
    return el(
      'footer',
      { className: 'app-info', 'data-section': 'app-info' },
      el('p', { className: 'muted' }, `KongLift ${updateIO.installedVersion()}`),
      el(
        'button',
        { type: 'button', className: 'btn btn-secondary btn-block', 'data-action': 'check-updates', onClick: onCheckUpdates },
        'Verificar atualizações',
      ),
    );
  }

  function onCheckUpdates() {
    if (!updateIO.openReleases()) {
      showNotice(
        'Nenhum navegador disponível para abrir a página de versões. Acesse github.com/EsdrasZero/KongLift/releases por outro aparelho.',
        'error',
      );
    }
  }

  function backupButton() {
    return el(
      'button',
      { type: 'button', className: 'btn btn-secondary btn-block', 'data-action': 'backup', onClick: () => navigate('#/backup') },
      'Backup',
    );
  }

  function cycleCard() {
    const status = cycleStatus(state, now());
    if (!status) return null;
    const help = status.help.map((text) => el('p', { className: 'cycle-help' }, text));
    const action = (label, name, className, onClick, disabled = false) =>
      el('button', { type: 'button', className, 'data-action': name, onClick, disabled }, label);
    if (status.kind === 'pending') {
      return el(
        'section',
        { className: 'card cycle-card', 'aria-label': 'Ciclo de semanas' },
        el('p', { className: 'cycle-title' }, `Ciclo de ${status.weeks} semanas: começa no seu primeiro treino`),
        help,
      );
    }
    if (status.kind === 'finished') {
      return el(
        'section',
        { className: 'card cycle-card', 'aria-label': 'Ciclo de semanas' },
        el('p', { className: 'cycle-title' }, `Ciclo de ${status.weeks} semanas concluído`),
        el(
          'div',
          { className: 'cycle-actions' },
          action('Semana anterior', 'cycle-prev', 'btn btn-secondary', () => onShiftCycle(-1, status)),
          action('Iniciar novo ciclo', 'cycle-restart', 'btn btn-primary', onRestartCycle),
        ),
      );
    }
    return el(
      'section',
      { className: 'card cycle-card', 'aria-label': 'Ciclo de semanas' },
      el('p', { className: 'cycle-title' }, `Semana ${status.week} de ${status.weeks}`),
      el('p', { className: 'cycle-effort' }, status.phase.effort),
      el('p', { className: 'cycle-guidance' }, status.phase.guidance),
      el('p', { className: 'meta' }, `Treinos nesta semana: ${status.trainedThisWeek} de ${status.workoutsInPlan}`),
      help,
      el(
        'div',
        { className: 'cycle-actions' },
        action('Semana anterior', 'cycle-prev', 'btn btn-secondary', () => onShiftCycle(-1, status), status.week === 1),
        action('Próxima semana', 'cycle-next', 'btn btn-secondary', () => onShiftCycle(1, status)),
      ),
    );
  }

  async function onShiftCycle(step, status) {
    const current = Math.min(status.week, status.weeks + 1);
    const target = current + step;
    const confirmed = await confirmDialog(
      target > status.weeks
        ? {
            title: 'Encerrar o ciclo?',
            message: `Avançar além da semana ${status.weeks} marca o ciclo de ${status.weeks} semanas como concluído. O início do ciclo será adiantado em 7 dias.`,
            confirmLabel: 'Encerrar ciclo',
          }
        : {
            title: `Ir para a semana ${target}?`,
            message: `O início do ciclo será ${step > 0 ? 'adiantado' : 'atrasado'} em 7 dias e você passará para a semana ${target} de ${status.weeks}.`,
            confirmLabel: `Ir para a semana ${target}`,
          },
    );
    if (!confirmed) return;
    try {
      commit(shiftCycleWeek(state, step, now()));
    } catch (error) {
      showNotice(describeError(error), 'error');
    }
    render();
  }

  async function onRestartCycle() {
    const confirmed = await confirmDialog({
      title: 'Iniciar novo ciclo?',
      message: 'O novo ciclo começa no próximo treino finalizado. O histórico é preservado.',
      confirmLabel: 'Iniciar novo ciclo',
    });
    if (!confirmed) return;
    try {
      commit(restartCycle(state, now()));
    } catch (error) {
      showNotice(describeError(error), 'error');
    }
    render();
  }

  function weekEffort() {
    const status = cycleStatus(state, now());
    if (!status || status.kind === 'finished') return null;
    const week = status.kind === 'pending' ? 1 : status.week;
    return el('p', { className: 'week-effort' }, `Semana ${week} de ${status.weeks} · ${status.phase.effort}`);
  }

  function completionBadge(index) {
    const status = cycleStatus(state, now());
    if (!status) {
      const entry = latestCompletionToday(state, index, now());
      return entry && { label: 'Concluído hoje', entry };
    }
    if (status.kind !== 'active') return null;
    const entry = bestCompletionInCycleWeek(state, index, status.week);
    return entry && { label: 'Concluído nesta semana', entry };
  }

  function workoutCard(workout, index) {
    const total = workout.exercises.length;
    const session = state.activeSession?.workoutIndex === index ? state.activeSession : null;
    const completion = completionBadge(index);
    return el(
      'button',
      { type: 'button', className: 'card workout-card', 'data-workout': index, onClick: () => navigate(`#/treino/${index}`) },
      el(
        'span',
        { className: 'card-head' },
        el('span', { className: 'card-title' }, workout.name),
        workout.tag ? el('span', { className: 'tag' }, workout.tag) : null,
      ),
      workout.focus ? el('span', { className: 'focus' }, workout.focus) : null,
      el('span', { className: 'meta' }, plural(total, 'exercício', 'exercícios')),
      session || completion
        ? el(
            'span',
            { className: 'badges' },
            session ? el('span', { className: 'badge badge-progress' }, `Em andamento · ${session.done.length}/${total}`) : null,
            completion
              ? el('span', { className: 'badge badge-done' }, `${completion.label} · ${completion.entry.done}/${completion.entry.total}`)
              : null,
          )
        : null,
    );
  }

  function workoutScreen(index) {
    const workout = activePlan(state).workouts[index];
    const total = workout.exercises.length;
    const openPanels = new Set();
    const plannedDraft = new Map();
    const conflictNote = el('p', { className: 'note' });
    const progressText = el('p', { className: 'progress-text', 'aria-live': 'polite' });
    const progressMeter = el('progress', { className: 'progress-meter', max: total, value: 0 });
    const finishButton = el(
      'button',
      { type: 'button', className: 'btn btn-primary btn-block', 'data-action': 'finish', onClick: () => onFinish(index) },
      'Finalizar treino',
    );
    const checkboxes = workout.exercises.map((exercise, position) =>
      el('input', {
        type: 'checkbox',
        className: 'check',
        'data-position': position,
        onChange: (event) => onToggle(index, position, event.currentTarget),
      }),
    );
    const setsToggles = workout.exercises.map((exercise, position) =>
      el('button', {
        type: 'button',
        className: 'sets-toggle',
        'data-action': 'sets',
        'data-position': position,
        'aria-expanded': 'false',
        'aria-controls': `sets-${position}`,
        onClick: () => togglePanel(position),
      }),
    );
    const panels = workout.exercises.map((exercise, position) =>
      el('div', { className: 'sets-panel', id: `sets-${position}`, 'data-position': position, hidden: true }),
    );
    const items = workout.exercises.map((exercise, position) =>
      el(
        'li',
        { className: 'exercise' },
        el(
          'div',
          { className: 'exercise-row' },
          el(
            'label',
            { className: 'exercise-label' },
            checkboxes[position],
            el(
              'span',
              { className: 'exercise-text' },
              el('span', { className: 'exercise-name' }, exercise.name),
              el('span', { className: 'exercise-meta' }, `${exercise.sets} ${exercise.sets === '1' ? 'série' : 'séries'} · ${exercise.reps} reps`),
            ),
          ),
          setsToggles[position],
        ),
        panels[position],
      ),
    );

    const ownSession = () => (state.activeSession?.workoutIndex === index ? state.activeSession : null);
    const loggedSets = (position) => exerciseLog(ownSession(), position)?.sets ?? [];
    const plannedFor = (position) =>
      Math.max(
        exerciseLog(ownSession(), position)?.planned ?? plannedDraft.get(position) ?? initialSetCount(workout.exercises[position].sets),
        loggedSets(position).length,
      );

    function togglePanel(position) {
      const open = !openPanels.has(position);
      if (open) openPanels.add(position);
      else openPanels.delete(position);
      setsToggles[position].setAttribute('aria-expanded', String(open));
      panels[position].hidden = !open;
      if (open) renderPanel(position);
    }

    function renderPanel(position, { focusEntry = false } = {}) {
      const exercise = workout.exercises[position];
      const sets = loggedSets(position);
      const planned = plannedFor(position);
      const last = lastExecution(state, exerciseKey(exercise.name));
      const error = el('p', { className: 'set-error', role: 'alert', hidden: true });
      const rows = sets.map((set, setIndex) =>
        el(
          'li',
          { className: 'set-row set-saved' },
          el('span', { className: 'set-label' }, `Série ${setIndex + 1}`),
          el('span', { className: 'set-value' }, describeSet(set)),
          el(
            'button',
            {
              type: 'button',
              className: 'set-remove',
              'data-action': 'remove-set',
              'aria-label': `Remover série ${setIndex + 1}`,
              onClick: () => onRemoveSet(index, position, setIndex),
            },
            'Remover',
          ),
        ),
      );
      let loadInput = null;
      if (sets.length < planned) {
        const suggestion = last ? last.sets[Math.min(sets.length, last.sets.length - 1)] : null;
        const number = sets.length + 1;
        loadInput = el('input', {
          type: 'text',
          inputmode: 'decimal',
          autocomplete: 'off',
          enterkeyhint: 'next',
          className: 'set-input',
          'data-field': 'load',
          'aria-label': `Carga da série ${number} em kg (vazio = peso do corpo)`,
          placeholder: suggestion ? loadInputValue(suggestion.loadGrams) || 'corpo' : 'kg',
        });
        const repsInput = el('input', {
          type: 'text',
          inputmode: 'numeric',
          pattern: '[0-9]*',
          autocomplete: 'off',
          enterkeyhint: 'done',
          className: 'set-input',
          'data-field': 'reps',
          'aria-label': `Repetições da série ${number}`,
          placeholder: suggestion ? String(suggestion.reps) : 'reps',
        });
        const confirm = () => onConfirmSet(index, position, { loadInput, repsInput, planned, error });
        loadInput.addEventListener('keydown', (event) => event.key === 'Enter' && repsInput.focus());
        repsInput.addEventListener('keydown', (event) => event.key === 'Enter' && confirm());
        rows.push(
          el(
            'li',
            { className: 'set-row set-entry' },
            el('span', { className: 'set-label' }, `Série ${number}`),
            el('span', { className: 'set-fields' }, loadInput, el('span', { className: 'set-unit' }, 'kg ×'), repsInput),
            el('button', { type: 'button', className: 'btn btn-primary set-confirm', 'data-action': 'confirm-set', onClick: confirm }, 'Confirmar'),
          ),
        );
        if (suggestion) {
          rows.push(
            el(
              'li',
              { className: 'set-row set-suggestion-row' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'set-use-suggestion',
                  'data-action': 'use-suggestion',
                  onClick: () => {
                    loadInput.value = loadInputValue(suggestion.loadGrams);
                    repsInput.value = String(suggestion.reps);
                    repsInput.focus();
                  },
                },
                `Usar sugestão: ${describeSet(suggestion)}`,
              ),
            ),
          );
        }
      }
      for (let pending = sets.length + 2; pending <= planned; pending += 1) {
        rows.push(el('li', { className: 'set-row set-pending' }, el('span', { className: 'set-label' }, `Série ${pending}`), el('span', { className: 'set-value' }, '—')));
      }
      const lastLine = last
        ? el(
            'p',
            { className: 'last-execution', 'data-section': 'last-execution' },
            `Última vez (${shortDate.format(last.finishedAt)}): ${last.sets.map(describeSet).join(' · ')}`,
          )
        : null;
      const controls = el(
        'div',
        { className: 'set-controls' },
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary',
            'data-action': 'fewer-sets',
            disabled: planned <= Math.max(1, sets.length),
            onClick: () => onChangePlanned(position, planned - 1),
          },
          '− Série',
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary',
            'data-action': 'more-sets',
            disabled: planned >= MAX_SETS_PER_EXERCISE,
            onClick: () => onChangePlanned(position, planned + 1),
          },
          '+ Série',
        ),
      );
      panels[position].replaceChildren(...[lastLine, el('ol', { className: 'set-list' }, rows), error, controls].filter(Boolean));
      if (focusEntry) loadInput?.focus();
    }

    function onChangePlanned(position, planned) {
      plannedDraft.set(position, planned);
      try {
        const next = setPlannedSets(state, index, position, planned);
        if (next !== state) commit(next);
      } catch (error) {
        showNotice(describeError(error), 'error');
      }
      refresh();
      renderPanel(position);
    }

    function refresh() {
      const session = state.activeSession;
      const own = ownSession();
      const done = new Set(own?.done ?? []);
      const setCount = sessionSetCount(own);
      checkboxes.forEach((checkbox, position) => {
        checkbox.checked = done.has(position);
        items[position].classList.toggle('done', done.has(position));
        setsToggles[position].textContent = `Séries ${loggedSets(position).length}/${plannedFor(position)}`;
      });
      progressText.textContent = own
        ? `${done.size} de ${total} feitos · iniciado às ${clockTime.format(own.startedAt)}${setCount > 0 ? ` · ${plural(setCount, 'série', 'séries')}` : ''}`
        : `0 de ${total} feitos`;
      progressMeter.value = done.size;
      finishButton.disabled = done.size === 0 && setCount === 0;
      conflictNote.hidden = !session || Boolean(own);
      conflictNote.textContent = conflictNote.hidden
        ? ''
        : `“${activePlan(state).workouts[session.workoutIndex].name}” está em andamento. Marcar um exercício ou registrar uma série aqui vai pedir para descartá-lo.`;
    }

    refresh();
    refreshScreen = refresh;
    renderOpenPanel = (position, options) => {
      refresh();
      if (openPanels.has(position)) renderPanel(position, options);
    };
    return screen(
      topBar('Treino', { showBack: true }),
      content(
        weekEffort(),
        el(
          'div',
          { className: 'workout-header' },
          workout.tag ? el('span', { className: 'tag' }, workout.tag) : null,
          el('h2', { className: 'workout-name' }, workout.name),
          workout.focus ? el('p', { className: 'muted' }, workout.focus) : null,
        ),
        conflictNote,
        progressText,
        progressMeter,
        el('ul', { className: 'exercise-list' }, items),
      ),
      el('footer', { className: 'action-bar' }, finishButton),
    );
  }

  const conflictsWith = (workoutIndex) => Boolean(state.activeSession) && state.activeSession.workoutIndex !== workoutIndex;

  async function discardOtherSession() {
    const session = state.activeSession;
    const otherWorkout = activePlan(state).workouts[session.workoutIndex];
    const sets = sessionSetCount(session);
    const confirmed = await confirmDialog({
      title: 'Outro treino em andamento',
      message: `“${otherWorkout.name}” está em andamento (${session.done.length}/${otherWorkout.exercises.length}${
        sets > 0 ? `, ${plural(sets, 'série registrada', 'séries registradas')}` : ''
      }). Descartar esse progresso e começar este treino?`,
      confirmLabel: 'Descartar e começar',
      destructive: true,
    });
    return confirmed ? discardActiveSession(state) : null;
  }

  async function onToggle(workoutIndex, position, checkbox) {
    checkbox.checked = !checkbox.checked;
    const baseState = conflictsWith(workoutIndex) ? await discardOtherSession() : state;
    if (!baseState) return;
    try {
      commit(toggleExercise(baseState, workoutIndex, position, now()));
    } catch (error) {
      showNotice(describeError(error), 'error');
    }
    refreshScreen?.();
  }

  async function onConfirmSet(workoutIndex, position, { loadInput, repsInput, planned, error }) {
    let set;
    try {
      set = { loadGrams: parseLoad(loadInput.value), reps: parseReps(repsInput.value) };
    } catch (failure) {
      if (!(failure instanceof SetInputError)) throw failure;
      error.textContent = failure.message;
      error.hidden = false;
      (/Carga/.test(failure.message) ? loadInput : repsInput).focus();
      return;
    }
    const baseState = conflictsWith(workoutIndex) ? await discardOtherSession() : state;
    if (!baseState) return;
    try {
      commit(recordSet(baseState, workoutIndex, position, set, planned, now()));
    } catch (failure) {
      showNotice(describeError(failure), 'error');
      return;
    }
    renderOpenPanel?.(position, { focusEntry: true });
  }

  async function onRemoveSet(workoutIndex, position, setIndex) {
    const exercise = activePlan(state).workouts[workoutIndex].exercises[position];
    const set = exerciseLog(state.activeSession, position)?.sets[setIndex];
    if (!set) return;
    const confirmed = await confirmDialog({
      title: 'Remover série?',
      message: `Série ${setIndex + 1} de “${exercise.name}”: ${describeSet(set)}. Esta série registrada será apagada.`,
      confirmLabel: 'Remover série',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      commit(removeSet(state, workoutIndex, position, setIndex));
    } catch (failure) {
      showNotice(describeError(failure), 'error');
      return;
    }
    renderOpenPanel?.(position);
  }

  async function onFinish(workoutIndex) {
    const session = state.activeSession;
    if (!session || session.workoutIndex !== workoutIndex || (session.done.length === 0 && sessionSetCount(session) === 0)) return;
    const total = activePlan(state).workouts[workoutIndex].exercises.length;
    const missing = total - session.done.length;
    if (missing > 0) {
      const confirmed = await confirmDialog({
        title: 'Finalizar treino?',
        message: `${missing === 1 ? 'Falta 1 exercício' : `Faltam ${missing} exercícios`} de ${total}. Deseja finalizar mesmo assim?`,
        confirmLabel: 'Finalizar',
      });
      if (!confirmed) return;
    }
    try {
      commit(finishActiveSession(state, now()));
    } catch (error) {
      showNotice(describeError(error), 'error');
      return;
    }
    navigate('#/concluido', { replace: true });
  }

  const fact = (label, value) => [el('dt', {}, label), el('dd', {}, value)];

  function finishedScreen(entry) {
    return screen(
      topBar('Treino concluído', { showBack: true }),
      content(
        el(
          'div',
          { className: 'card finished' },
          el('p', { className: 'finished-check', 'aria-hidden': 'true' }, '✓'),
          el('h2', {}, 'Treino concluído'),
          el('p', { className: 'finished-name' }, entry.workoutName),
          el(
            'dl',
            { className: 'facts' },
            fact('Data', capitalize(longDate.format(entry.finishedAt))),
            fact('Duração', formatDuration(entry.finishedAt - entry.startedAt)),
            fact('Horário', `${clockTime.format(entry.startedAt)} – ${clockTime.format(entry.finishedAt)}`),
            fact('Exercícios', `${entry.done} de ${entry.total} feitos`),
            entrySetCount(entry) > 0 ? fact('Séries', plural(entrySetCount(entry), 'registrada', 'registradas')) : null,
          ),
        ),
        el('button', { type: 'button', className: 'btn btn-primary btn-block', onClick: goBack }, 'Voltar ao início'),
      ),
    );
  }

  function historyItem(entry, index) {
    const meta = [
      shortDate.format(entry.finishedAt),
      clockTime.format(entry.finishedAt),
      formatDuration(entry.finishedAt - entry.startedAt),
      entry.cycleWeek ? `Semana ${entry.cycleWeek}` : null,
    ];
    return el(
      'button',
      { type: 'button', className: 'card history-item', 'data-entry': index, onClick: () => navigate(`#/historico/${index}`) },
      el(
        'span',
        { className: 'history-main' },
        el('span', { className: 'card-title' }, entry.workoutName),
        el('span', { className: 'meta' }, meta.filter(Boolean).join(' · ')),
      ),
      el('span', { className: `badge ${entry.done === entry.total ? 'badge-done' : 'badge-partial'}` }, `${entry.done}/${entry.total}`),
    );
  }

  function historyScreen() {
    const last = state.history.length - 1;
    return screen(
      topBar('Histórico', { showBack: true }),
      content(
        state.history.length === 0
          ? el('p', { className: 'card empty muted' }, 'Nenhuma sessão finalizada ainda.')
          : el(
              'ul',
              { className: 'history-list' },
              [...state.history].reverse().map((entry, position) => el('li', {}, historyItem(entry, last - position))),
            ),
      ),
    );
  }

  const entrySetCount = (entry) => (entry.exercises ?? []).reduce((sum, exercise) => sum + exercise.sets.length, 0);

  function historyEntryScreen(index) {
    const entry = state.history[index];
    return screen(
      topBar('Sessão', { showBack: true }),
      content(
        el(
          'div',
          { className: 'card history-detail' },
          el('h2', { className: 'card-title' }, entry.workoutName),
          el(
            'dl',
            { className: 'facts' },
            fact('Data', capitalize(longDate.format(entry.finishedAt))),
            fact('Horário', `${clockTime.format(entry.startedAt)} – ${clockTime.format(entry.finishedAt)}`),
            fact('Duração', formatDuration(entry.finishedAt - entry.startedAt)),
            entry.cycleWeek ? fact('Semana', String(entry.cycleWeek)) : null,
            fact('Exercícios', `${entry.done} de ${entry.total} feitos`),
            entry.exercises ? fact('Séries', String(entrySetCount(entry))) : null,
          ),
        ),
        entry.exercises === null
          ? el(
              'p',
              { className: 'card muted', 'data-section': 'no-details' },
              'Sessão registrada antes da versão 1.2.0: sem detalhes de exercícios, séries e cargas.',
            )
          : el(
              'ul',
              { className: 'detail-list' },
              entry.exercises.map((exercise) =>
                el(
                  'li',
                  { className: `card detail-exercise${exercise.done ? ' done' : ''}` },
                  el(
                    'span',
                    { className: 'card-head' },
                    el('span', { className: 'exercise-name' }, exercise.name),
                    el('span', { className: 'meta' }, exercise.done ? 'Feito' : 'Não marcado'),
                  ),
                  exercise.sets.length > 0
                    ? el(
                        'ol',
                        { className: 'detail-sets' },
                        exercise.sets.map((set, setIndex) => el('li', {}, `Série ${setIndex + 1}: ${describeSet(set)}`)),
                      )
                    : el('p', { className: 'meta' }, 'Sem séries registradas'),
                ),
              ),
            ),
      ),
    );
  }

  function summaryFacts(summary, ...extra) {
    return el(
      'dl',
      { className: 'facts' },
      fact('Plano', summary.planTitle ?? 'Nenhum plano'),
      fact('Histórico', plural(summary.sessions, 'sessão', 'sessões')),
      ...extra,
    );
  }

  function usageFact() {
    const usage = storageUsagePercent();
    return usage ? fact('Espaço usado', `${usage.percent}% do limite`) : [];
  }

  function backupScreen() {
    const canExport = hasBackupContent(state);
    return screen(
      topBar('Backup', { showBack: true }),
      content(
        el(
          'section',
          { className: 'card backup-card', 'data-section': 'current' },
          el('h2', { className: 'card-title' }, 'Dados atuais'),
          summaryFacts(summarizeState(state), ...usageFact()),
        ),
        el(
          'section',
          { className: 'card backup-card' },
          el('h2', { className: 'card-title' }, 'Exportar backup'),
          el('p', { className: 'muted' }, 'Gera um arquivo JSON com o plano, o ciclo, o histórico e o treino em andamento.'),
          canExport ? null : el('p', { className: 'muted' }, 'Nada para exportar: importe um plano primeiro.'),
          el(
            'button',
            { type: 'button', className: 'btn btn-primary btn-block', 'data-action': 'export-backup', disabled: !canExport, onClick: onExportBackup },
            'Exportar backup',
          ),
        ),
        el(
          'section',
          { className: 'card backup-card backup-card-danger' },
          el('h2', { className: 'card-title' }, 'Restaurar backup'),
          el(
            'p',
            { className: 'muted' },
            'Substitui todos os dados atuais pelos do arquivo escolhido. Antes, uma cópia dos dados atuais é guardada no armazenamento interno do app.',
          ),
          el(
            'button',
            { type: 'button', className: 'btn btn-danger btn-block', 'data-action': 'restore-backup', onClick: () => backupInput.click() },
            'Restaurar backup',
          ),
        ),
        undoCard(),
      ),
    );
  }

  function latestSafetyCopyOrNull() {
    try {
      return storage.latestSafetyCopy();
    } catch {
      return null;
    }
  }

  const formatMoment = (timestamp) => `${shortDate.format(timestamp)} às ${clockTime.format(timestamp)}`;

  function undoCard() {
    const copy = latestSafetyCopyOrNull();
    if (!copy) return null;
    return el(
      'section',
      { className: 'card backup-card backup-card-danger', 'data-section': 'undo' },
      el('h2', { className: 'card-title' }, 'Desfazer última restauração'),
      el(
        'p',
        { className: 'muted' },
        `Volta aos dados guardados na cópia de segurança de ${formatMoment(copy.timestamp)}. Os dados atuais também são copiados antes.`,
      ),
      el(
        'button',
        { type: 'button', className: 'btn btn-danger-outline btn-block', 'data-action': 'undo-restore', onClick: onUndoRestore },
        'Desfazer última restauração',
      ),
    );
  }

  const quotedName = (result) => (result.name ? ` “${result.name}”` : '');

  function leftoverWarning(result) {
    if (result.existingFileKept) {
      return ` O arquivo${quotedName(result)} já tinha conteúdo ou seu tamanho não pôde ser confirmado, por isso não foi apagado: ele pode estar incompleto. Exporte de novo antes de confiar nele.`;
    }
    if (result.emptyFileRemoved !== false) return '';
    return ` O arquivo vazio${quotedName(result)} pode ter ficado na pasta escolhida: apague-o manualmente.`;
  }

  function onUnrequestedExportResult(result) {
    if (result.status !== 'error' || result.reason !== 'interrupted') return;
    let detail = leftoverWarning(result);
    if (result.existingFileKept) detail = ` O arquivo${quotedName(result)} já existia e não foi alterado pelo app.`;
    else if (result.emptyFileRemoved === true) detail = ' O arquivo vazio foi apagado.';
    showNotice(`A exportação anterior foi interrompida antes de o backup ser gravado.${detail} Exporte o backup de novo.`, 'error');
  }

  async function onExportBackup() {
    if (backupBusy || !hasBackupContent(state)) return;
    backupBusy = true;
    hideNotice();
    const timestamp = now();
    try {
      const text = await createBackup(state, timestamp, digest);
      const result = await backupIO.exportBackup(backupFileName(timestamp), text);
      if (result.status === 'saved') showNotice(`Backup salvo${result.name ? `: ${result.name}` : ''}.`);
      else if (result.status === 'downloaded') showNotice(`Download do backup iniciado: ${result.name}.`);
      else if (result.status === 'cancelled') showNotice('Exportação cancelada. Nenhum arquivo foi gravado.');
      else showNotice(`Não foi possível gravar o arquivo de backup.${leftoverWarning(result)}`, 'error');
    } catch (error) {
      showNotice(`Não foi possível exportar o backup. ${describeError(error)}`, 'error');
    } finally {
      backupBusy = false;
    }
  }

  function comparison(label, incoming, momentLabel, moment) {
    return el(
      'div',
      { className: 'restore-compare' },
      el('p', { className: 'compare-title' }, 'Hoje'),
      summaryFacts(summarizeState(state)),
      el('p', { className: 'compare-title' }, label),
      summaryFacts(summarizeState(incoming), fact(momentLabel, formatMoment(moment))),
    );
  }

  async function replaceStateAfterConfirmation({ dialog, incoming, fail, successPrefix }) {
    if (!(await confirmDialog({ ...dialog, destructive: true }))) return;
    try {
      storage.replaceAll(incoming, now());
    } catch (error) {
      fail(error);
      return;
    }
    state = incoming;
    render();
    const summary = summarizeState(state);
    showNotice(
      `${successPrefix}: ${summary.planTitle ? `plano “${summary.planTitle}”` : 'sem plano'}, ${plural(summary.sessions, 'sessão', 'sessões')} no histórico.`,
    );
  }

  async function onUndoRestore() {
    if (backupBusy) return;
    backupBusy = true;
    hideNotice();
    const fail = (error) =>
      showNotice(`Não foi possível desfazer a restauração. ${describeError(error)} Nenhum dado foi alterado.`, 'error');
    try {
      let copy;
      let incoming;
      try {
        copy = storage.loadLatestSafetyCopy();
        if (!copy) throw new BackupFormatError('Não há cópia de segurança neste aparelho.');
        incoming = copy.state;
      } catch (error) {
        fail(error);
        return;
      }
      await replaceStateAfterConfirmation({
        dialog: {
          title: 'Desfazer última restauração?',
          message: 'Os dados atuais serão substituídos pela cópia de segurança mais recente. Antes, os dados atuais também serão copiados, então esta ação pode ser desfeita.',
          details: comparison('Cópia', incoming, 'Guardada em', copy.timestamp),
          confirmLabel: 'Desfazer restauração',
        },
        incoming,
        fail,
        successPrefix: 'Restauração desfeita',
      });
    } finally {
      backupBusy = false;
    }
  }

  async function restoreFile(file) {
    if (backupBusy) return;
    backupBusy = true;
    hideNotice();
    const fail = (error) =>
      showNotice(`Não foi possível restaurar o backup. ${describeError(error)} Nenhum dado foi alterado.`, 'error');
    try {
      let backup;
      try {
        const tooLarge = () => new BackupFormatError('O arquivo tem mais de 10 MB e não pode ser um backup do KongLift.');
        backup = await readBackup(await readChosenFile(file, MAX_BACKUP_BYTES, tooLarge), digest);
      } catch (error) {
        fail(error);
        return;
      }
      await replaceStateAfterConfirmation({
        dialog: {
          title: 'Restaurar backup?',
          message: 'Todos os dados atuais serão substituídos pelos do backup. Uma cópia dos dados atuais será guardada no armazenamento interno do app.',
          details: comparison('Backup', backup.state, 'Exportado em', backup.exportedAt),
          confirmLabel: 'Substituir dados',
        },
        incoming: backup.state,
        fail,
        successPrefix: 'Backup restaurado',
      });
    } finally {
      backupBusy = false;
    }
  }

  async function readChosenFile(file, maxBytes, tooLarge) {
    try {
      if (file.size > maxBytes) throw tooLarge();
      return await file.arrayBuffer();
    } finally {
      win.AndroidFiles?.releasePickedFiles();
    }
  }

  function decodeUtf8(bytes) {
    try {
      return new win.TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new PlanFormatError('O arquivo não está codificado em UTF-8.');
    }
  }

  function confirmPlanReplacement(newPlan) {
    const exerciseCount = newPlan.workouts.reduce((sum, workout) => sum + workout.exercises.length, 0);
    const sessionWarning = state.activeSession ? ' O treino em andamento será descartado.' : '';
    return confirmDialog({
      title: 'Substituir plano?',
      message: `O plano atual (“${activePlan(state).title}”) será substituído por “${newPlan.title}”, com ${plural(newPlan.workouts.length, 'treino', 'treinos')} e ${plural(exerciseCount, 'exercício', 'exercícios')}. O histórico será mantido.${sessionWarning}`,
      confirmLabel: 'Substituir plano',
      destructive: true,
    });
  }

  async function importFile(file) {
    hideNotice();
    let plan;
    try {
      const tooLarge = () => new PlanFormatError('Arquivo maior que 2 MB.');
      const bytes = await readChosenFile(file, MAX_FILE_BYTES, tooLarge);
      if (bytes.byteLength === 0) throw new PlanFormatError('O arquivo está vazio (0 bytes) e não contém um plano.');
      if (bytes.byteLength > MAX_FILE_BYTES) throw tooLarge();
      const hash = toHex(await digest(bytes));
      const current = activePlan(state);
      const samePlan = current?.sourceHash === hash;
      if (samePlan && current.parserVersion >= PARSER_VERSION) {
        showNotice('Este plano já está carregado. Nada foi alterado.');
        return;
      }
      plan = parsePlan(decodeUtf8(bytes), win.DOMParser);
      if (samePlan) {
        commit(refreshPlan(state, plan));
        render();
        showNotice('Plano atualizado para a versão atual do app. Treino em andamento e histórico foram mantidos.');
        return;
      }
      if (current && !(await confirmPlanReplacement(plan))) return;
      commit(replacePlan(state, plan, hash, now()));
    } catch (error) {
      showNotice(`Não foi possível importar o arquivo. ${describeError(error)} Nenhum dado foi alterado.`, 'error');
      return;
    }
    navigate('#/', { replace: true });
    const exerciseCount = plan.workouts.reduce((sum, workout) => sum + workout.exercises.length, 0);
    showNotice(
      `Plano “${plan.title}” carregado: ${plural(plan.workouts.length, 'treino', 'treinos')}, ${plural(exerciseCount, 'exercício', 'exercícios')}.`,
    );
  }

  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    fileInput.addEventListener('change', () => {
      const [file] = fileInput.files ?? [];
      fileInput.value = '';
      if (file) importFile(file);
    });
    backupInput.addEventListener('change', () => {
      const [file] = backupInput.files ?? [];
      backupInput.value = '';
      if (file) restoreFile(file);
    });
    win.addEventListener('popstate', () => {
      closeOpenDialog?.(false);
      hideNotice();
      render();
    });
    const isSetInput = (target) => Boolean(target?.classList?.contains('set-input'));
    root.addEventListener('focusin', (event) => {
      if (!isSetInput(event.target)) return;
      doc.body.classList.add('typing');
      keepEntryVisible();
    });
    root.addEventListener('focusout', (event) => {
      if (isSetInput(event.target)) doc.body.classList.remove('typing');
    });
    let viewport = viewportSize();
    const onViewportResize = () => {
      const previous = viewport;
      viewport = viewportSize();
      const keyboardClosed = viewport.width === previous.width && viewport.height - previous.height >= KEYBOARD_CLOSE_DELTA;
      if (keyboardClosed && isSetInput(doc.activeElement)) doc.activeElement.blur();
      else keepEntryVisible();
    };
    win.addEventListener('resize', onViewportResize);
    win.visualViewport?.addEventListener('resize', onViewportResize);
  }

  function viewportSize() {
    return { width: Math.round(win.innerWidth), height: Math.round(win.visualViewport?.height ?? win.innerHeight) };
  }

  function keepEntryVisible() {
    doc.activeElement?.closest?.('.set-entry')?.scrollIntoView?.({ block: 'nearest' });
  }

  function enterApp(initialState) {
    state = initialState;
    attachListeners();
    normalizeHistoryStack();
    render();
  }

  function corruptedScreen({ reason, raw }) {
    const rawView = el('textarea', { className: 'raw', readonly: true, rows: 8, 'aria-label': 'Dados salvos, sem alteração' });
    rawView.value = raw;
    return screen(
      topBar(brandTitle()),
      content(
        el(
          'div',
          { className: 'card error-card', role: 'alert' },
          el('h2', {}, 'Não foi possível carregar seus dados'),
          el('p', {}, `Motivo: ${reason}.`),
          el('p', {}, 'Os dados salvos foram preservados sem alteração e nada será gravado enquanto este problema existir.'),
          rawView,
          el(
            'button',
            { type: 'button', className: 'btn btn-danger btn-block', 'data-action': 'archive', onClick: onArchiveCorrupted },
            'Guardar cópia e recomeçar',
          ),
        ),
      ),
    );
  }

  async function onArchiveCorrupted() {
    const confirmed = await confirmDialog({
      title: 'Recomeçar do zero?',
      message: 'Os dados atuais serão guardados como cópia de segurança neste aparelho e o app recomeçará sem plano e sem histórico.',
      confirmLabel: 'Guardar cópia e recomeçar',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      storage.archiveCorrupted(now());
    } catch (error) {
      showNotice(describeError(error), 'error');
      return;
    }
    enterApp(createEmptyState());
    showNotice('Cópia de segurança guardada. Importe seu plano para recomeçar.');
  }

  function start() {
    backupIO.onUnrequestedResult?.(onUnrequestedExportResult);
    const loaded = storage.load();
    if (loaded.status === 'corrupted') {
      root.replaceChildren(corruptedScreen(loaded));
      return loaded;
    }
    enterApp(loaded.status === 'ok' ? loaded.state : createEmptyState());
    return loaded;
  }

  function handleBack() {
    if (closeOpenDialog) {
      closeOpenDialog(false);
      return true;
    }
    if (currentDepth() > 0) {
      win.history.back();
      return true;
    }
    return false;
  }

  return { start, importFile, restoreFile, handleBack };
}
