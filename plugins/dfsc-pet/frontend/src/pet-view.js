import { TIANGONG_POOLS } from './tiangong-curation.js';
import { mountDuck } from '../packs/duck/ride.js';

// Keep the same joints mounted across state changes so CSS can retarget a pose.
function attachRig(pet) {
  const rig = pet.ownerDocument.createElement('span');
  rig.className = 'pet-rig';
  rig.setAttribute('aria-hidden', 'true');
  rig.innerHTML = `
    <span class="rig-body">
      <span class="layer foot-l"></span><span class="layer foot-r"></span>
      <span class="rig-pose">
        <span class="layer part-a"></span><span class="layer part-b"></span><span class="layer part-c"></span>
        <span class="layer torso"></span>
        <span class="rig-gaze"><span class="layer eyes"></span></span>
      </span>
    </span>
    <span class="layer signal-mark"></span>`;
  pet.append(rig);
}

export function stateTransitionDuration(random = Math.random) {
  const value = Number(random());
  const normalized = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  return 1200 + Math.round(normalized * 400);
}

function pickPose(state, previousId, random) {
  const pool = TIANGONG_POOLS[state];
  const choices = pool.filter(pose => pose.id !== previousId);
  return choices[Math.floor(random() * choices.length)] ?? pool[0];
}

function markPose(pet, pose) {
  if (pose) {
    pet.dataset.pose = String(pose.id);
    pet.dataset.sticker = String(pose.id).padStart(2, '0');
  } else {
    delete pet.dataset.pose;
    delete pet.dataset.sticker;
  }
}

function paintPose(pet, pose) {
  markPose(pet, pose);
  if (pose) pet.style.setProperty('--pose-position', pose.position);
  else pet.style.removeProperty('--pose-position');
  const secondary = pet.querySelector('.pet-frame-b');
  if (pose) secondary.style.setProperty('--pose-position', pose.position);
  else secondary.style.removeProperty('--pose-position');
}

function clearTransition(pet) {
  clearTimeout(pet.stateTransitionTimer);
  pet.stateTransition = undefined;
  pet.classList.remove('state-transition');
  pet.style.removeProperty('--previous-position');
  pet.style.removeProperty('--previous-sheet');
  pet.style.removeProperty('--previous-transform');
  pet.style.removeProperty('--state-transition-duration');
  delete pet.dataset.previousState;
}

// A state change samples the visible layer before replacing either atlas position.
export function setPetState(pet, state, { random = Math.random, durationMs } = {}) {
  const curated = pet.closest('body')?.dataset.pack === 'tiangong';
  const mode = curated ? 'curated' : 'original';
  const changedRole = pet.dataset.mode && pet.dataset.mode !== mode;
  const previous = pet.dataset.mode ? pet.dataset.state : undefined;
  if (previous === state && !changedRole && !pet.stateTransition) return;
  const view = pet.ownerDocument?.defaultView ?? globalThis;
  const reducedMotion = view.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const requestedDuration = Number(durationMs);
  const duration = durationMs === undefined
    ? stateTransitionDuration(random)
    : Number.isFinite(requestedDuration) ? Math.max(0, requestedDuration) : 0;
  const articulated = !curated && pet.querySelector('.pet-rig');
  const shouldTransition = Boolean(!articulated && previous && !changedRole && duration > 0 && !reducedMotion && !view.document?.hidden);
  const currentStyle = shouldTransition ? view.getComputedStyle?.(pet, '::before') : undefined;
  const nextFrame = shouldTransition && pet.querySelector ? pet.querySelector('.pet-frame-b') : null;
  const nextFrameStyle = nextFrame ? view.getComputedStyle?.(nextFrame) : undefined;
  const visibleStyle = Number(nextFrameStyle?.opacity) > Number(currentStyle?.opacity)
    ? nextFrameStyle
    : currentStyle;
  const previousPosition = visibleStyle?.backgroundPosition || '0 0';
  const previousSheet = visibleStyle?.backgroundImage || 'var(--sheet)';
  const previousTransform = visibleStyle?.transform || 'none';

  const pose = curated ? pickPose(state, Number(pet.dataset.pose), random) : null;
  clearTransition(pet);
  pet.dataset.state = state;
  pet.dataset.mode = mode;
  pet.classList.toggle('random-pose', curated);
  pet.classList.toggle('original-motion', !curated);
  pet.classList.remove('is-crossfading', 'touched');
  pet.dataset.transitioning = 'false';
  paintPose(pet, pose);
  clearTimeout(pet.stateEnterTimer);
  pet.classList.toggle('state-enter', duration > 0);
  if (duration > 0) pet.stateEnterTimer = setTimeout(() => pet.classList.remove('state-enter'), 180);

  if (!shouldTransition) return pose;
  const transition = {};
  pet.stateTransition = transition;
  const finish = () => {
    if (pet.stateTransition !== transition) return;
    clearTransition(pet);
    transition.onEnd?.();
  };
  pet.dataset.previousState = previous;
  pet.style.setProperty('--previous-position', previousPosition);
  pet.style.setProperty('--previous-sheet', previousSheet);
  pet.style.setProperty('--previous-transform', previousTransform);
  pet.style.setProperty('--state-transition-duration', `${duration}ms`);
  pet.classList.add('state-transition');
  void pet.offsetWidth;
  pet.stateTransitionTimer = setTimeout(finish, duration);
  return pose;
}

export function createPetView(pet, {
  random = () => Math.random(), durationMs, automatic = true, dwellMs = 10000, fadeMs = 600, onChange = () => {},
} = {}) {
  const secondary = pet.querySelector('.pet-frame-b');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  attachRig(pet);
  let packId, state, duck, pose = null, beforeTouch = null;
  let timer, fadeTimer, nextAt = 0, disposed = false;
  const pool = () => TIANGONG_POOLS[state];
  const paused = () => document.hidden || pet.closest('[hidden], .is-inactive, .dragging, .touched')
    || (state === 'idle' && pet.classList.contains('quiet'));

  function clearDwell() {
    clearTimeout(timer);
    timer = undefined;
    nextAt = 0;
    delete pet.dataset.dwell;
  }

  function schedule() {
    clearDwell();
    if (disposed || !pose || !automatic || paused() || pet.stateTransition || fadeTimer || pool().length < 2) return;
    const delay = Math.round(dwellMs * (.8 + random() * .4));
    nextAt = Date.now() + delay;
    pet.dataset.dwell = String(delay);
    timer = setTimeout(() => {
      clearDwell();
      if (!paused()) change(pickPose(state, pose.id, random));
    }, delay);
  }

  function finishFade(reschedule = true) {
    clearTimeout(fadeTimer);
    fadeTimer = undefined;
    paintPose(pet, pose);
    pet.classList.remove('is-crossfading');
    pet.dataset.transitioning = 'false';
    if (reschedule) schedule();
    onChange();
  }

  function change(target) {
    if (disposed || !pose || pet.stateTransition || !pool().includes(target) || target.id === pose.id) return;
    if (paused()) return;
    clearDwell();
    if (fadeTimer) finishFade(false);
    pose = target;
    if (!fadeMs || reduced.matches) return finishFade();
    // Keep the old primary cell until the incoming sticker is fully visible.
    markPose(pet, pose);
    secondary.style.setProperty('--pose-position', pose.position);
    pet.dataset.transitioning = 'true';
    void pet.offsetWidth;
    pet.classList.add('is-crossfading');
    fadeTimer = setTimeout(finishFade, fadeMs + 30);
    onChange();
  }

  function render(nextPack, nextState) {
    if (disposed || (packId === nextPack && state === nextState)) return;
    clearDwell();
    clearTimeout(fadeTimer);
    fadeTimer = beforeTouch = null;
    const switched = packId && packId !== nextPack;
    if (packId !== nextPack) {
      duck?.dispose();
      duck = nextPack === 'duck' ? mountDuck(pet) : null;
    }
    packId = nextPack;
    state = nextState;
    document.body.dataset.pack = packId;
    pose = setPetState(pet, state, { random, durationMs: switched ? 0 : durationMs }) ?? null;
    pet.style.setProperty('--pose-fade', `${fadeMs}ms`);
    if (pet.stateTransition) {
      pet.stateTransition.onEnd = sync;
      onChange();
    } else sync();
  }

  // Visibility, quiet mode, dragging and a temporary tap all use the same pause boundary.
  function sync() {
    duck?.sync(reduced.matches || paused());
    if (disposed || !pose || pet.stateTransition) return;
    const touching = state === 'idle' && pet.classList.contains('touched');
    if (touching && !beforeTouch) {
      beforeTouch = pose;
      paintPose(pet, pickPose('touch', pose.id, random));
    } else if (!touching && beforeTouch) {
      beforeTouch = null;
      paintPose(pet, pose);
    }
    if (paused()) {
      clearDwell();
      if (fadeTimer) finishFade();
    } else if (!timer && !fadeTimer) schedule();
    onChange();
  }

  function configure(options) {
    const reschedule = options.automatic !== undefined || options.dwellMs !== undefined;
    if (options.automatic !== undefined) automatic = options.automatic;
    if (options.dwellMs !== undefined) dwellMs = options.dwellMs;
    if (options.fadeMs !== undefined) {
      fadeMs = options.fadeMs;
      pet.style.setProperty('--pose-fade', `${fadeMs}ms`);
    }
    if (reschedule) schedule();
    onChange();
  }

  const observer = new MutationObserver(sync);
  observer.observe(pet, { attributes: true, attributeFilter: ['class'] });
  observer.observe(pet.parentElement, { attributes: true, attributeFilter: ['hidden'] });
  observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const motionChanged = () => {
    if (reduced.matches && pet.stateTransition) clearTransition(pet);
    if (fadeTimer && reduced.matches) finishFade();
    else sync();
  };
  reduced.addEventListener('change', motionChanged);

  return {
    render, configure, change,
    next: () => { if (pose) change(pickPose(state, pose.id, random)); },
    get pose() { return pose; },
    get nextAt() { return nextAt; },
    dispose() {
      disposed = true;
      observer.disconnect();
      duck?.dispose();
      pet.querySelector('.pet-rig')?.remove();
      reduced.removeEventListener('change', motionChanged);
      clearDwell();
      clearTimeout(fadeTimer);
      clearTimeout(pet.stateEnterTimer);
      clearTransition(pet);
      pet.classList.remove('is-crossfading', 'state-enter');
      pet.dataset.transitioning = 'false';
    },
  };
}
