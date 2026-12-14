import { createBufferedReadAloud } from '../../../packages/read-aloud/src/read-aloud.js';

const speakerIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m11 5-6 4H2v6h3l6 4zM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>';
const titles = { connecting: 'Connecting…', playing: 'Speaking', paused: 'Paused', ready: 'Ready to play', error: 'Audio unavailable' };

export function mountReadAloudPlayer({
  bar,
  options,
  canRead,
  pronunciationRevision,
  onActiveChange,
  notify,
  preparePlayback,
  avatarUrl = '',
  assistantName = () => 'Companion',
}) {
  const find = name => bar.querySelector('.audio-' + name);
  const title = find('title'), section = find('section'), fill = find('fill'), clock = find('clock');
  const previous = find('prev'), toggle = find('toggle'), next = find('next'), close = find('stop');
  let selected;
  let requestedRevision, preparedRevision;
  let media;
  let silentDemo = false;
  let phase = 'idle';
  let index = 0, total = 0;
  let elapsed = 0, started, clockTimer;

  function updateClock() {
    const fallback = elapsed + (started === undefined ? 0 : performance.now() - started);
    const seconds = Math.floor(Number.isFinite(media?.currentTime) ? media.currentTime : fallback / 1000);
    const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (clock.textContent !== time) clock.textContent = time;
  }
  function render(nextPhase) {
    const previouslyActive = phase !== 'idle' && phase !== 'error';
    if (phase === 'playing' && nextPhase !== 'playing') {
      elapsed += performance.now() - started;
      started = undefined;
      clearInterval(clockTimer);
    }
    if (nextPhase === 'playing' && phase !== 'playing') {
      started = performance.now();
      clockTimer = setInterval(updateClock, 500);
    }
    phase = nextPhase;
    bar.hidden = phase === 'idle';
    bar.dataset.phase = phase;
    if (selected) {
      selected.button.dataset.phase = phase;
      selected.button.setAttribute('aria-pressed', String(!bar.hidden && phase !== 'error'));
      selected.button.classList.toggle('speaking', ['connecting', 'playing'].includes(phase));
    }
    if (!bar.hidden) {
      const displayTitle = phase === 'playing' && silentDemo ? 'Demo playback' : titles[phase];
      if (title.textContent !== displayTitle) title.textContent = displayTitle;
      const sectionText = total > 1 ? 'section ' + (index + 1) + ' / ' + total : '';
      if (section.textContent !== sectionText) section.textContent = sectionText;
      fill.style.width = (total ? (index + 1) / total * 100 : 0) + '%';
      // Section changes use the current plan, including cached audio for preceding sections.
      const navigable = total > 0 && phase !== 'error' && phase !== 'ready';
      previous.disabled = !navigable || index === 0;
      next.disabled = !navigable || index + 1 >= total;
      const action = phase === 'paused' ? 'Resume' : phase === 'ready' ? 'Play' : phase === 'error' ? 'Retry' : 'Pause';
      toggle.disabled = phase === 'connecting';
      toggle.dataset.play = String(action !== 'Pause');
      toggle.title = action;
      toggle.setAttribute('aria-label', action);
      updateClock();
    }
    if (previouslyActive !== (phase !== 'idle' && phase !== 'error')) onActiveChange();
  }
  function resetSection(i, count) {
    index = i;
    total = count;
    media = null;
    silentDemo = false;
    render('connecting');
    elapsed = 0;
    updateClock();
  }
  function dismiss(restoreFocus = false) {
    const button = selected?.button;
    if (restoreFocus) button?.focus({ preventScroll: true });
    render('idle');
    selected = media = null;
    index = total = elapsed = 0;
  }
  function stop() {
    if (!selected) return;
    const restore = bar.contains?.(bar.ownerDocument.activeElement);
    readAloud.stop();
    dismiss(restore);
  }

  const readAloud = createBufferedReadAloud({
    ...options,
    onChunkEvent(event) {
      if (selected?.id === event.messageId && event.foreground) resetSection(event.index, event.total);
    },
    createPlayer(audio, context) {
      const player = options.createPlayer(audio, {
        ...context,
        onPlayback(event) {
          if (media !== player || selected?.id !== context.messageId) return;
          if (event === 'paused') {
            readAloud.pause();
          } else if (event === 'resumed') {
            readAloud.resume();
            render('playing');
          } else if (phase !== 'paused') {
            silentDemo = event === 'simulated';
            render(event === 'waiting' ? 'connecting' : 'playing');
          }
        },
      });
      media = player;
      return player;
    },
  });
  readAloud.subscribe(event => {
    if (!selected || event.messageId !== selected.id) return;
    if (event.cause === 'playback-started') preparedRevision = requestedRevision;
    if (event.cause === 'playback-finished') dismiss(bar.contains?.(bar.ownerDocument.activeElement));
    if (event.cause === 'autoplay-blocked') render('ready');
    if (event.cause === 'paused') render('paused');
    if (event.cause === 'resumed' && phase === 'paused') render('connecting');
    if (event.cause === 'synthesis-failed' || event.cause === 'playback-failed') {
      preparedRevision = undefined;
      render('error');
    }
  });

  async function run(action) {
    const request = selected;
    try { await action(); }
    catch (error) {
      if (error.name !== 'AbortError' && selected === request) {
        preparedRevision = undefined;
        render('error');
        notify('Read aloud could not play this reply. Tap Retry to try again.');
      }
    }
  }
  function start(item) {
    if (!canRead()) return notify('Finish dictation before reading aloud.');
    stop();
    selected = item;
    requestedRevision = pronunciationRevision();
    const replay = readAloud.snapshot.messageId === item.id && readAloud.snapshot.replayAvailable &&
      preparedRevision === requestedRevision;
    render('connecting');
    void run(() => replay ? readAloud.replay() : readAloud.speak({ messageId: item.id, text: item.text }));
  }
  function playSection(i) {
    if (!selected || !canRead() || i < 0 || i >= total) return;
    resetSection(i, total);
    void run(() => readAloud.replay({ startIndex: i }));
  }
  previous.addEventListener('click', () => playSection(index - 1));
  next.addEventListener('click', () => playSection(index + 1));
  toggle.addEventListener('click', () => {
    if (!selected || !canRead()) return;
    if (phase === 'ready') playSection(index);
    else if (phase === 'error') start(selected);
    else if (phase === 'playing') readAloud.pause();
    else if (phase === 'paused') {
      render('connecting');
      readAloud.resume();
    }
  });
  close.addEventListener('click', stop);

  return {
    get active() { return phase !== 'idle' && phase !== 'error'; },
    addMessage(row, text) {
      const button = row.ownerDocument.createElement('button');
      button.type = 'button';
      button.className = 'message-read-aloud';
      const name = assistantName();
      button.title = avatarUrl ? `Hear ${name}` : 'Read aloud';
      button.setAttribute('aria-label', avatarUrl ? `Hear this message from ${name}` : 'Read aloud');
      button.setAttribute('aria-pressed', 'false');
      if (avatarUrl) {
        button.classList.add('message-avatar-trigger');
        const avatar = row.ownerDocument.createElement('img');
        avatar.className = 'message-avatar';
        avatar.src = avatarUrl;
        avatar.alt = name;
        button.append(avatar);
      } else {
        button.innerHTML = speakerIcon;
      }
      const item = { button, id: crypto.randomUUID(), text };
      button.addEventListener('click', () => {
        if (selected === item && phase !== 'error') stop();
        else {
          // Run synchronously inside the click. The same prepared element is
          // reused after provider latency so iPhone Safari can autoplay.
          void preparePlayback?.();
          start(item);
        }
      });
      row.append(button);
    },
    stop,
  };
}
