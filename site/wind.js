// Each cut of the pine keeps the coordinates of the original drawing.
// Nested joints inherit the rotation of the wood carrying them.
(() => {
  const painting = document.querySelector('.painting');
  const flock = document.querySelector('.flock');
  const pine = document.querySelector('.pine');
  const brand = document.querySelector('.brand');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  // Let the logo settle even when the pointer leaves midway through the gust.
  brand.addEventListener('pointerenter', () => {
    if (!reduce.matches) brand.classList.add('sway');
  });
  brand.querySelector('path:last-child').addEventListener('animationend', () => brand.classList.remove('sway'));

  const joints = [...pine.querySelectorAll('[data-pivot]')].map(node => {
    const [x, y] = node.dataset.pivot.split(' ').map(Number);
    const flex = Number(node.dataset.flex);
    // The cones hang down, so they swing against a gust and settle more slowly.
    const cone = flex < 0;
    return {
      node, x, y, flex, angle: 0, speed: 0,
      frequency: cone ? 7 : 4.4 + flex * 2.3,
      damping: cone ? .25 : .68
    };
  });

  const inner = pine.querySelector('.inner-spray');
  const twig = pine.querySelector('.lower-twig');

  function breeze(t) {
    return .54 * Math.sin(1.32 * t) + .3 * Math.sin(2.46 * t + .8) + .16 * Math.sin(4.21 * t);
  }

  function blow(time, dt) {
    for (const j of joints) {
      const t = time - j.x / 1060 - j.y / 2800;
      const gust = breeze(t);
      const flutter = Math.sin(7.3 * t + j.x * .012) * Math.min(.19, Math.abs(j.flex) * .05);
      const target = j.flex * (gust + flutter);
      const acceleration = (target - j.angle) * j.frequency ** 2
                         - 2 * j.damping * j.frequency * j.speed;
      j.speed += acceleration * dt;
      j.angle += j.speed * dt;
      // As a spray turns, a little more light passes between needles.
      if (j.flex > 1) j.node.firstElementChild.style.opacity = .954 - .043 * Math.sin(j.angle * .68);
      j.node.setAttribute('transform', `rotate(${j.angle.toFixed(3)} ${j.x} ${j.y})`);
    }
  }

  const mist = painting.querySelector('.mist');
  const hills = painting.querySelector('.haze');
  const crossing = painting.querySelector('.crossing');
  const hull = painting.querySelector('.boat');
  const pilot = painting.querySelector('.pilot');
  const oar = painting.querySelector('.oar');
  const wake = painting.querySelector('.wake');
  const ripple = painting.querySelector('.ripple');
  const water = [...painting.querySelectorAll('.water')];
  const needles = [...painting.querySelectorAll('.needle')].map(node => ({node, age: Infinity}));
  let nextDrop = 0, count = 0;

  // A traveling patch of light reaches the near bank before the far ridge.
  function atmosphere(t) {
    const cloud = Math.sin(.23 * t) + .38 * Math.sin(.44 * t + 1.7);
    mist.style.transform = `translate(${13 * Math.sin(.092 * t - 1)}%, ${2 * cloud}%)`;
    mist.style.opacity = .37 + .11 * cloud;
    hills.style.opacity = .31 + .045 * Math.sin(.23 * t - .9);
    pine.style.opacity = .91 - .034 * cloud;
  }

  // Only release a pair of needles as a gust passes the twig. Gravity and
  // drag bring it to terminal speed, and it fades into the distant wash.
  function shed(t, dt) {
    if (width <= 660 || reduce.matches) {
      for (const n of needles) n.node.style.opacity = 0;
      return;
    }
    if (t > nextDrop && breeze(t - .35) > .48) {
      const n = needles[count % 2];
      const outer = count % 3 === 2 && reach * .6 < brandLeft - 72;
      const source = outer ? [885,689] : count % 2 ? [415,453] : [277,394];
      const joint = outer ? twig : inner;
      const point = new DOMPoint(...source).matrixTransform(joint.getScreenCTM());
      Object.assign(n, {age: 0, x: point.x, y: point.y, vx: 10, vy: 0, seed: count * 2.4});
      nextDrop = t + 3.5 + Math.sin(t) * 1.2;
      count++;
    }
    for (const n of needles) {
      if (n.age > 8) continue;
      n.age += dt;
      const spin = 2.4 * n.age + n.seed;
      const tilt = 1.2 * Math.sin(spin) + .4 * Math.sin(.67 * spin);
      n.vx += (16 + 18 * breeze(t) + 22 * Math.sin(spin) - n.vx) * 3 * dt;
      n.vy += (height * .093 * (1 + .25 * Math.abs(tilt)) - n.vy) * 2.7 * dt;
      n.x += n.vx * dt;
      n.y += n.vy * dt;
      const fade = ease(0, .24, n.age) * (1 - ease(.56, .75, n.y / height));
      n.node.style.opacity = .68 * fade * (1 - ease(brandLeft - 55, brandLeft - 12, n.x));
      n.node.style.transform = `translate(${n.x}px,${n.y}px) rotate(${tilt + spin * .37}rad) rotateY(${spin * .9}rad)`;
      if (n.y > height * .75) n.age = Infinity;
    }
  }

  function river(t) {
    const swell = Math.sin(t * 1.48);
    const chop = Math.sin(t * 2.37 + 1.2);
    water.forEach((band, i) => {
      const shift = Math.sin(t * .49 + i * 2) * (i + 1);
      band.style.transform = `translate(${shift}%, ${swell + i * chop}px)`;
      band.style.opacity = .23 + .052 * Math.sin(t * 1.23 + i) + .026 * breeze(t);
    });
    // One long push, a short recovery above the surface, then plant again.
    const cycle = (t * .239 + .026 * Math.sin(t * .94)) % 1;
    const push = ease(0, .61, cycle);
    const recover = ease(.61, 1, cycle);
    const lean = 8 * (1 - push + recover) - 3;
    const stroke = -19 + 21 * push + 9 * ease(.6,.77,cycle) - 30 * ease(.79,1,cycle);
    const progress = reduce.matches ? .36 : (t / crossingDuration + passage) % 1;
    const x = (width + boatWidth * 1.85) * progress - boatWidth;
    crossing.style.transform = `translateX(${x + boatWidth * .009 * Math.sin(cycle * 6.283)}px)`;
    hull.style.transform = `translateY(${.68 * swell + .24 * chop}px) rotate(${.33 * chop - .27 * swell + lean * .035}deg)`;
    pilot.setAttribute('transform', `rotate(${lean} 128 49)`);
    oar.setAttribute('transform', `rotate(${stroke - lean} 139 21)`);
    const trail = ease(0, .23, cycle) - ease(.34, 1, cycle);
    wake.style.opacity = .22 + .18 * trail;
    wake.style.transform = `translate(${-8 * push + 8 * recover}%, ${swell}px)`;
    ripple.style.opacity = .62 * (ease(0, .13, cycle) - ease(.28, .75, cycle));
    ripple.style.transform = `translateX(${13 - 35 * cycle}%) scaleX(${.28 + cycle * 1.2})`;
  }

  // Space each bird along the same curve so the trailing wings also clear the tip.
  const birds = [...flock.children];
  const wingCycle = [1, 4, 0, 2, 5, 3];
  let flight = .48, passage = .36, crossingDuration;
  let width, height, reach, size, ceiling, period, brandLeft, boatWidth;
  function measure() {
    width = painting.clientWidth;
    brandLeft = brand.offsetLeft;
    boatWidth = crossing.offsetWidth;
    height = painting.clientHeight;
    size = parseFloat(getComputedStyle(flock).fontSize);
    ceiling = brand.offsetTop - size * .55 - 9;
    // At full flex the lowest needles are within .52 branch widths of the top.
    const limit = Math.max(0, (ceiling - size * .55 - 10) / .52);
    painting.style.setProperty('--limit', limit + 'px');
    reach = pine.getBoundingClientRect().width;
    // Preserve both positions when a split pane or a device changes width.
    const nextPeriod = Math.min(19, Math.max(11, 9 + width / 200));
    const nextDuration = width <= 660 ? 55 : 94;
    if (period) {
      flight += time / period - time / nextPeriod;
      passage += time / crossingDuration - time / nextDuration;
    }
    period = nextPeriod;
    crossingDuration = nextDuration;
  }

  function ease(start, end, x) {
    const u = Math.max(0, Math.min(1, (x - start) / (end - start)));
    return u * u * (3 - 2 * u);
  }

  function fly(time) {
    const distance = width + size * 5;
    const pass = reduce.matches ? .6 : time / period + flight;
    const lead = distance * (pass % 1) - size;
    birds.forEach((bird, i) => {
      const phase = time * 1.5 + i * 2.8;
      const x = lead - size * (i * 1.58 + .13 * Math.sin(phase));
      const offset = [0, .86, -.54][i] * size;
      // The flock glides on the descent, then climbs out with quick bursts of beats.
      const beat = time * (4.35 + i * .31) + .18 * Math.sin(4 * time + i) + i * .28;
      const burst = (beat % 8) < (x > reach ? 3 : 2);
      const pose = burst ? wingCycle[Math.floor((beat % 1) * 6)] : 3;
      bird.style.backgroundPositionX = pose * 20 + '%';
      function altitude(at) {
        const dip = ease(.1 * reach - size, .4 * reach - size, at);
        const climb = ease(.94 * reach + size * .5, width * .91 + size, at);
        const floor = reach * (.36 + .16 * dip) + size * .55 + 10;
        const wave = Math.sin(at * 6 / width + phase) * size * .21;
        const space = Math.max(0, ceiling - floor);
        const low = floor + space * .46 + Math.tanh((offset + wave) / Math.max(1, space * .43)) * space * .43;
        const exit = Math.max(height * .16, floor - .32 * (width - reach));
        const high = Math.min(ceiling, exit + offset + wave + Math.sin(Math.floor(pass) * 2.4) * height * .026);
        return low + (high - low) * climb;
      }
      const y = altitude(x);
      const bank = Math.atan2(altitude(x + 2) - altitude(x - 2), 4) * .62;
      bird.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${bank}rad)`;
    });
  }

  let frame, last, time = 0;
  function render(now) {
    // Skip redundant repaints on high-refresh displays.
    if (last && now - last < 15) {
      frame = requestAnimationFrame(render);
      return;
    }
    const dt = last ? Math.min(.05, (now - last) / 1000) : 0;
    last = now;
    time += dt;
    if (!width || !height) return;
    blow(time, dt);
    shed(time, dt);
    atmosphere(time);
    river(time);
    fly(time);
    frame = requestAnimationFrame(render);
  }

  function reset() {
    cancelAnimationFrame(frame);
    last = 0;
    measure();
    if (reduce.matches) {
      brand.classList.remove('sway');
      atmosphere(0);
      river(0);
      shed(0, 0);
      joints.forEach(j => {
        j.node.firstElementChild.style.opacity = 1;
        j.speed = j.angle = 0;
        j.node.removeAttribute('transform');
      });
    }
    if (width && height) {
      fly(reduce.matches ? 1.7 : time);
      flock.classList.add('ready');
    }
    if (!reduce.matches && !document.hidden) frame = requestAnimationFrame(render);
  }
  reduce.addEventListener('change', reset);
  document.addEventListener('visibilitychange', reset);
  const observer = new ResizeObserver(reset);
  observer.observe(painting);
  observer.observe(brand);
  reset();
})();
