// Electron setShape clips painting as well as pointer input. Keep an envelope
// for the animation rather than sending native shape changes on every frame.
export const RING_SIZE = 204;

export function floatingShape({
  state, menu, bubble, ring = false, sprint = false, labels = [], controls = [], size = 192, viewport = {width:214, height:290},
  cx = viewport.width / 2, cy = viewport.height / 2 + 21
}) {
  const rects = [];
  function add(left, top, right, bottom) {
    const x = Math.max(0,Math.floor(left));
    const y = Math.max(0,Math.floor(top));
    const width = Math.min(viewport.width,Math.ceil(right)) - x;
    const height = Math.min(viewport.height,Math.ceil(bottom)) - y;
    if (width > 0 && height > 0) rects.push({x,y,width,height});
  }
  for (const rect of controls) add(rect.left - 4, rect.top - 4, rect.right + 4, rect.bottom + 4);
  if (ring) {
    // Five native rectangles cover the wheel without blocking its transparent corners.
    const radius = RING_SIZE / 2 + 4;
    const bands = [-radius, -86, -44, 44, 86, radius];
    for (let i = 1; i < bands.length; i++) {
      const top = cy + bands[i - 1], bottom = cy + bands[i];
      const nearest = Math.max(0, top - cy, cy - bottom);
      const dx = Math.sqrt(radius ** 2 - nearest ** 2);
      add(cx - dx, top, cx + dx, bottom);
    }
    for (const rect of labels) add(rect.left - 2, rect.top - 2, rect.right + 2, rect.bottom + 2);
    return rects;
  }
  const radius = Math.min(size, viewport.width) / 2;
  const top = cy - radius, bottom = cy + radius;
  const shoulder = top + radius * .08, hem = bottom - radius * .18;
  add(cx - radius * .8, state === 'success' ? top - radius * .36 : top, cx + radius * .8, shoulder);
  add(cx - radius, shoulder, cx + radius, hem);
  add(cx - radius * .9, hem, cx + radius * .9, bottom + radius * .16);
  if (sprint) add(cx - radius * 1.42, cy + radius * .23, cx - radius * .75, cy + radius * .84);
  const panel = menu ?? bubble;
  if (panel) add(panel.left-4,panel.top-6,panel.right+4,panel.bottom+10);
  return rects;
}
