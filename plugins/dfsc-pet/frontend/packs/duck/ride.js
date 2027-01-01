import { artwork } from './art.js';

function pedalFrames(side) {
  return Array.from({length:33}, (_, i) => {
    const phase = Math.PI * i / 16 + .38;
    const x = 96 + side * 14 * Math.cos(phase);
    const y = 146 + side * 14 * Math.sin(phase);
    // Keep each sole on its level pedal, including between interpolated frames.
    const sole = y - 7.3;
    return {
      crank:`M96 146 L${x} ${y} M${x-9} ${y} h18`,
      leg:`M${91 + side * 10} 96 Q${x-6} ${sole-9} ${x-5} ${sole} h10`,
    };
  });
}

function mountPedals(cycle, loop) {
  const [axle, far, near] = cycle.querySelectorAll('path');
  const hub = document.createElementNS(cycle.namespaceURI, 'circle');
  for (const [key,value] of Object.entries({cx:96, cy:146, r:4.5, fill:'#ddcfff', stroke:'#7856ca', 'stroke-width':3.5})) {
    hub.setAttribute(key,value);
  }
  axle.after(hub);
  return [far,near].flatMap((leg,i) => {
    const crank = axle.cloneNode(false);
    crank.setAttribute('stroke', i ? '#6745b4' : '#8261d3');
    crank.setAttribute('stroke-width',5.6);
    hub.before(crank);
    const frames = pedalFrames(i ? -1 : 1);
    return Object.entries({crank,leg}).map(([key,node]) => {
      node.setAttribute('d',frames[0][key]);
      return node.animate(frames.map(frame => ({d:`path("${frame[key]}")`})),loop);
    });
  });
}

export function mountDuck(pet) {
  const template = document.createElement('template');
  template.innerHTML = artwork;
  const svg = template.content.firstElementChild;
  svg.setAttribute('aria-hidden','true');
  pet.prepend(svg);
  const cycle = svg.querySelector('#cycle');
  const loop = {duration:2000, iterations:Infinity};
  const wheels = cycle.querySelectorAll('circle');
  const drive = mountPedals(cycle, loop);
  for (const wheel of wheels) {
    drive.push(wheel.animate([{transform:'rotate(0deg)'},{transform:'rotate(360deg)'}], loop));
  }
  let lastSpeed;
  function sync(paused) {
    const state = pet.dataset.state;
    const stopped = paused || ['sleep','waiting','error'].includes(state);
    const speed = state === 'working' ? 3.7 : state === 'thinking' ? .54 : 1;
    svg.toggleAttribute('data-sprinting', !stopped && state === 'working');
    if (lastSpeed === (stopped ? 0 : speed)) return;
    lastSpeed = stopped ? 0 : speed;
    for (const motion of drive) {
      if (stopped) motion.pause();
      else {
        motion.updatePlaybackRate(speed);
        motion.play();
      }
    }
  }
  return {
    sync,
    dispose() {
      for (const motion of drive) motion.cancel();
      svg.remove();
    },
  };
}
