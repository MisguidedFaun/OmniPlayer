'use strict';

// The picture of the offline screen: a sleeping moon, and a visitor who passes the time on it with small scenes.
// Everything can be poked, and the ship can be dragged.
(() => {
	const ARRIVES_AFTER = 15e3;
	const $ = id => NodeById(`offline-${id}`);
	const _svg = $('pic');
	const MOON = { x: 124, y: 89, r: 34 }; // the visitor walks on this circle, 0 degrees is its top
	const HOME = { x: 32, y: 34 };
	const HIDDEN = { x: 285, y: -25 };
	const _ship = { ...HIDDEN, tilt: 0, size: 1 };
	const _alien = { angle: -20, up: 0, size: 1, turn: 0, away: null };
	let _here = false, _arriving = false, _aboard = false, _dragged = false;
	let _scene = 0; // a new number ends the scene that is playing
	let _pokes = 0, _sleepy = 0, _last = '';

	const pick = list => list[Math.floor(Math.random() * list.length)];
	const mix = (a, b, t) => a + (b - a) * t;
	const smooth = t => t * t * (3 - 2 * t);
	const show = (el, on) => el.setAttribute('opacity', on ? 1 : 0);
	const place = (el, x, y, turn = 0, size = 1) => el.setAttribute('transform', `translate(${x} ${y}) rotate(${turn}) scale(${size})`);
	// Calls draw with 0 to 1. Rejects as soon as another scene has begun.
	function tween(ms, draw = () => {}, scene = _scene) {
		return new Promise((done, stop) => {
			let begun = 0;
			requestAnimationFrame(function step(now) {
				if (scene !== _scene && scene !== null) return stop('ended');
				begun ||= now;
				const t = Math.min((now - begun) / ms, 1);
				draw(t);
				t < 1 ? requestAnimationFrame(step) : done();
			});
		});
	}
	const free = (ms, draw) => tween(ms, draw, null); // goes on when a scene ends
	// A copy of one of the things that wait in the picture's defs.
	function add(name, parent = $('things')) {
		const el = $(`prop-${name}`).cloneNode(true);
		el.removeAttribute('id');
		parent.append(el);
		return el;
	}
	function addDot(color) {
		const el = add('dot');
		el.setAttribute('fill', color);
		return el;
	}

	function drawShip() {
		place($('ship'), _ship.x, _ship.y, _ship.tilt, _ship.size);
		look(_ship.x, _ship.y);
	}
	function spot(angle = _alien.angle, up = _alien.up) {
		const a = angle * Math.PI / 180;
		return { x: MOON.x + (MOON.r + up) * Math.sin(a), y: MOON.y - (MOON.r + up) * Math.cos(a) };
	}
	function drawAlien() {
		const { x, y } = _alien.away || spot();
		place($('alien'), x, y, (_alien.away ? 0 : _alien.angle) + _alien.turn, _alien.size);
	}
	function flyTo(x, y, ms, scene) {
		const from = { ..._ship };
		return tween(ms, t => {
			const s = smooth(t);
			_ship.x = mix(from.x, x, s);
			_ship.y = mix(from.y, y, s) - Math.sin(s * Math.PI) * 6;
			_ship.tilt = Math.sin(t * Math.PI) * Math.max(-16, Math.min(16, (x - from.x) / 5));
			_ship.size = mix(from.size, 1, s);
			drawShip();
		}, scene);
	}
	async function walkTo(angle) {
		const from = _alien.angle, steps = Math.max(1, Math.round(Math.abs(angle - from) / 9));
		$('alien').classList.toggle('left', angle < from);
		await tween(steps * 190, t => {
			_alien.angle = mix(from, angle, t);
			_alien.up = Math.abs(Math.sin(t * steps * Math.PI)) * 3;
			drawAlien();
		});
	}
	const hop = (height = 9, ms = 420) => tween(ms, t => { _alien.up = Math.sin(t * Math.PI) * height; drawAlien(); });
	const wave = (ms = 1500) => tween(ms, t => $('arm').setAttribute('transform', `rotate(${-35 + 35 * Math.cos(t * ms / 1500 * 6 * Math.PI)} 4 -6)`));
	const gaze = (x, y = 0) => $('pupils').setAttribute('transform', `translate(${x} ${y})`);
	function say(text) {
		const { x, y } = _alien.away || spot(_alien.angle, 32);
		const el = add('words');
		el.firstElementChild.textContent = text;
		free(1100, t => { place(el, x, y - 8 * t); el.setAttribute('opacity', Math.min(1, 3 - 3 * t)); }).then(() => el.remove());
	}

	// The moon
	function look(x, y) {
		const dx = x - 108, dy = y - 83, d = Math.hypot(dx, dy) || 1;
		$('eye').setAttribute('transform', `translate(${2.2 * dx / d} ${2.2 * dy / d})`);
	}
	function wake(ms = 1700) {
		clearTimeout(_sleepy);
		show($('awake'), true); show($('asleep'), false);
		$('mouth').setAttribute('d', 'M110 99q4-4 7-.5');
		_sleepy = setTimeout(() => {
			show($('awake'), false); show($('asleep'), true);
			$('mouth').setAttribute('d', 'M110 97q4 2.500 7-.5');
		}, ms);
	}
	const shake = () => free(650, t => $('moon').setAttribute('transform', `rotate(${Math.sin(t * 6 * Math.PI) * 9 * (1 - t)} 124 89)`));
	function poke() {
		wake(); shake(); dropFlag();
		_pokes++;
		if (!_here) {
			if (_pokes % 3 === 0) arrive();
		} else if (!_aboard) {
			if (_pokes % 3 === 0) play('fall'); else play('startle');
		}
	}
	function dropFlag() {
		const flag = document.querySelector('.offline-flag');
		if (flag) {
			flag.classList.remove('offline-flag');
			const { x, y, angle } = flag.dataset;
			free(900, t => { place(flag, +x - 26 * t, +y - 26 * t + 90 * t * t, +angle - 300 * t); show(flag, 1); flag.setAttribute('opacity', 1 - t * t); }).then(() => flag.remove());
		}
	}

	// The ship
	const beam = (on, scene) => tween(250, t => $('light').setAttribute('opacity', on ? t : 1 - t), scene);
	async function putDown() {
		await flyTo(MOON.x - 12, 24, 900);
		await beam(true);
		_alien.away = null; _alien.angle = -20; _alien.turn = 0; _aboard = false;
		show($('alien'), true); show($('passenger'), false);
		await tween(700, t => { _alien.up = 22 * (1 - t); _alien.size = mix(.3, 1, t); drawAlien(); });
		await beam(false);
	}
	async function arrive() {
		if (_here || _arriving) return;
		_arriving = true; _scene++;
		try {
			Object.assign(_ship, HIDDEN, { size: 1.5 });
			show($('ship'), true); show($('passenger'), true); _aboard = true;
			wake(6000);
			await flyTo(70, 20, 1500); await flyTo(172, 42, 900);
			await putDown();
			_here = true;
			await Promise.all([flyTo(HOME.x, HOME.y, 1100), wave()]);
		} catch (e) { if (e !== 'ended') throw e; }
		_here = true; _arriving = false;
		live();
	}
	const CARGO = [ 'cow', 'duck', 'sock', 'pizza' ];
	let _cargoOut = false;
	async function clickShip() {
		if (_arriving || _cargoOut) return;
		_cargoOut = true;
		await beam(true, null);
		const el = add(pick(CARGO));
		const put = (down, turn, size) => place(el, _ship.x, _ship.y + down, turn, size);
		await free(600, t => put(6 + 22 * t, 0, mix(.2, 1, t)));
		if (_here && !_aboard) { say(pick(['?', '!', '♥'])); }
		await free(1500, t => put(28 + Math.sin(t * 4 * Math.PI) * 2, Math.sin(t * 6 * Math.PI) * 14, 1));
		await free(500, t => put(28 - 22 * t, 0, mix(1, .2, t)));
		el.remove();
		await beam(false, null);
		_cargoOut = false;
	}
	async function dropShip() {
		_ship.tilt = 0; drawShip();
		const at = spot();
		if (_here && !_aboard && !_alien.away && Math.abs(_ship.x - at.x) < 22 && _ship.y < at.y - 12) {
			return play('ride');
		}
		play('lonely');
	}

	// The scenes
	const SCENES = {
		async wave() { await walkTo(pick([-45, -10])); await wave(); },
		async fish() {
			await walkTo(-62);
			const hand = { x: 78, y: 52 }, end = { x: 58, y: 47 };
			const rod = add('rod');
			const line = rod.querySelector('.line'), hook = rod.querySelector('.hook');
			const put = (y, x = 0) => { line.setAttribute('d', `M${end.x} ${end.y}Q${end.x + x} ${(end.y + y) / 2} ${end.x + x} ${y}`); place(hook, end.x + x, y); };
			try {
				await tween(900, t => put(mix(end.y, 116, smooth(t))));
				await tween(2200, t => put(116, Math.sin(t * 4 * Math.PI) * 2));
				say('!');
				const big = pick(['star', 'boot', 'z']);
				add(big, hook);
				await tween(700, t => put(116, Math.sin(t * 14 * Math.PI) * 3));
				await tween(1100, t => put(mix(116, 58, t), Math.sin(t * 6 * Math.PI) * 2));
				say(big === 'boot' ? '…' : '♥');
				await hop(); if (big !== 'boot') await hop();
				await tween(700);
			} finally { rod.remove(); }
		},
		async sign() {
			await walkTo(-28);
			const sign = add('sign', $('alien'));
			try {
				await tween(350, t => sign.setAttribute('transform', `translate(0 ${20 * (1 - t)}) scale(${t})`));
				for (const x of [-1, 1, -1, 1]) { gaze(x); await tween(550); }
				sign.querySelector('text').textContent = 'zzz'; gaze(0, .8);
				await tween(1500);
			} finally { sign.remove(); gaze(0); }
		},
		async nap() {
			await walkTo(-35);
			try {
				await tween(500, t => { _alien.turn = -75 * t; drawAlien(); });
				show($('lids'), true);
				for (let i = 0; i < 3; i++) {
					const el = add('snore');
					try { await tween(1000, t => { place(el, 84 - 8 * t, 50 - 14 * t, 0, .7 + t); el.setAttribute('opacity', 1 - t); }); } finally { el.remove(); }
				}
				wake(900); shake(); show($('lids'), false); say('!');
				await tween(300, t => { _alien.turn = -75 * (1 - t); _alien.up = Math.sin(t * Math.PI) * 12; drawAlien(); });
			} finally { show($('lids'), false); _alien.turn = 0; _alien.up = 0; drawAlien(); }
		},
		async flag() {
			if (document.querySelector('.offline-flag')) return SCENES.wave();
			await walkTo(-52);
			const { x, y } = spot(-40, -1);
			const flag = add('flag', $('flags'));
			flag.setAttribute('class', 'offline-flag'); Object.assign(flag.dataset, { x, y, angle: -40 });
			place(flag, x, y, -40);
			await free(400, t => place(flag, x, y - 10 * (1 - t), -40, mix(.3, 1, t)));
			wake(700); await hop(); await wave(1000);
		},
		async juggle() {
			await walkTo(-25);
			const at = spot(-25, 0), balls = [0, 1, 2].map(() => add('ball'));
			try {
				await tween(3200, t => balls.forEach((ball, i) => {
					const a = t * 3.2 + i / 3, f = a % 1, side = Math.floor(a) % 2 ? 1 : -1;
					place(ball, at.x - 6 + side * mix(-11, 11, f), at.y - 14 - 60 * f * (1 - f), a * 300);
				}));
				await tween(450, t => balls.forEach((ball, i) => place(ball, at.x - 7 + (i - 1) * 10 * t, at.y - 24 + (i === 1 ? 4 : 45 * t * t), 300 * t)));
				say('✶'); await hop(3, 250);
			} finally { balls.forEach(ball => ball.remove()); }
		},
		async startle() { say('!'); _alien.turn = 0; await hop(13, 450); await hop(5, 250); },
		// Falls off the moon, and the ship brings him back.
		async fall() {
			say('!');
			const from = spot();
			try {
				await tween(1000, t => { _alien.away = { x: from.x - 34 * t, y: from.y - 30 * t + 105 * t * t }; _alien.turn = -500 * t; drawAlien(); show($('alien'), 1); $('alien').setAttribute('opacity', t < .8 ? 1 : 5 - 5 * t); });
				wake(3000);
				await flyTo(60, 90, 900);
				_alien.turn = 0;
				await beam(true); show($('alien'), true);
				await tween(700, t => { _alien.away = { x: _ship.x, y: mix(140, _ship.y + 14, t) }; _alien.size = mix(1, .3, t); drawAlien(); });
			} finally { _alien.turn = 0; _alien.size = 1; }
			await board();
			await putDown(); say('♥');
			await flyTo(HOME.x, HOME.y, 1100);
		},
		// The ship was dropped above him.
		async ride() {
			await beam(true);
			const from = spot();
			await tween(700, t => { _alien.away = { x: mix(from.x, _ship.x, t), y: mix(from.y, _ship.y + 12, t) }; _alien.size = mix(1, .3, t); drawAlien(); });
			await board();
			await flyTo(190, 60, 800); await flyTo(150, 128, 700); await flyTo(56, 110, 800); await flyTo(62, 40, 700);
			await putDown(); say('♥');
			await flyTo(HOME.x, HOME.y, 1100);
		},
		// The ship was left somewhere else: he calls it back.
		async lonely() {
			if (!_here || _aboard) return;
			for (let i = 0; i < 2; i++) { say(i ? '!!' : '!'); await hop(); await wave(900); }
			await flyTo(HOME.x, HOME.y, 1300); say('♥');
		}
	};
	async function board() {
		show($('alien'), false); show($('passenger'), true); _aboard = true; _alien.size = 1;
		await beam(false);
	}
	// Whatever a scene that was cut short has left behind.
	function tidy() {
		_alien.up = _alien.turn = 0; _alien.size = 1;
		$('arm').removeAttribute('transform');
		$('light').setAttribute('opacity', 0);
		if (_here && !_aboard) { _alien.away = null; show($('alien'), true); drawAlien(); }
	}
	async function play(name) {
		if (_arriving) return;
		if (!_here) { await arrive(); }
		_scene++;
		await Promise.resolve(); // lets the scene before clean up
		tidy();
		try {
			if (_aboard) await putDown();
			await SCENES[name]();
			live();
		} catch (e) { if (e !== 'ended') throw e; }
	}
	// One small scene after another, with pauses, for as long as the picture is there.
	async function live() {
		const scene = ++_scene;
		tidy();
		try {
			while (true) {
				if (_aboard) await putDown();
				if (!_dragged && Math.hypot(_ship.x - HOME.x, _ship.y - HOME.y) > 3) await flyTo(HOME.x, HOME.y, 1000);
				await tween(2500 + Math.random() * 3500);
				_last = pick(['wave', 'fish', 'sign', 'nap', 'flag', 'juggle'].filter(name => name !== _last));
				await SCENES[_last]();
			}
		} catch (e) { if (e !== 'ended') throw e; }
	}

	// The Z's and the stars
	async function pop(z) {
		if (z.dataset.gone) return;
		z.dataset.gone = 1;
		const box = z.getBBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
		const size = s => z.setAttribute('transform', `translate(${x} ${y}) scale(${s}) translate(${-x} ${-y})`);
		const dots = [...Array(8).keys()].map(i => [addDot(i % 2 ? '#ffd76a' : '#cbb6ff'), i / 4 * Math.PI]);
		free(600, t => dots.forEach(([dot, a]) => { place(dot, x + 20 * t * Math.cos(a), y + 20 * t * Math.sin(a), 0, 1 - .7 * t); dot.setAttribute('opacity', 1 - t); })).then(() => dots.forEach(([dot]) => dot.remove()));
		await free(150, t => { size(1 + .6 * t); z.setAttribute('opacity', 1 - t); });
		await free(1500);
		await free(600, t => { size(t < .7 ? t / .7 * 1.2 : mix(1.2, 1, (t - .7) / .3)); z.setAttribute('opacity', 1); });
		delete z.dataset.gone;
	}
	function fallStar(star) {
		const x = star.firstElementChild.cx.baseVal.value, y = star.firstElementChild.cy.baseVal.value, right = x < 120 ? 1 : -1;
		free(700, t => { $('comet').setAttribute('transform', `translate(${x + right * 95 * t} ${y + 32 * t}) scale(${right} 1)`); $('comet').setAttribute('opacity', 1 - t); });
		free(2500, t => star.setAttribute('opacity', t < .8 ? 0 : 5 * t - 4));
	}

	$('moon').addEventListener('click', poke);
	$('alien').addEventListener('click', () => { if (_here && !_aboard) { say(pick(['♥', '?', '!', '♪'])); wave(700).catch(() => {}); } });
	for (const z of $('zs').children) z.addEventListener('click', () => pop(z));
	for (const star of $('stars').children) star.addEventListener('click', () => fallStar(star));
	let _grab = null;
	const point = e => new DOMPoint(e.clientX, e.clientY).matrixTransform(_svg.getScreenCTM().inverse());
	$('ship').addEventListener('pointerdown', e => {
		if (_arriving || !_here) return;
		e.preventDefault();
		$('ship').setPointerCapture(e.pointerId);
		const p = point(e);
		_grab = { x: _ship.x - p.x, y: _ship.y - p.y, from: p, moved: false };
	});
	$('ship').addEventListener('pointermove', e => {
		if (!_grab) return;
		const p = point(e);
		if (!_grab.moved && Math.hypot(p.x - _grab.from.x, p.y - _grab.from.y) > 4) {
			_grab.moved = _dragged = true;
			_scene++; Promise.resolve().then(tidy);
			gaze(0);
		}
		if (_grab.moved) {
			const x = p.x + _grab.x;
			_ship.tilt = mix(_ship.tilt, Math.max(-25, Math.min(25, (x - _ship.x) * 4)), .3);
			_ship.x = x; _ship.y = p.y + _grab.y;
			wake(1500); drawShip();
			for (const z of $('zs').children) {
				const box = z.getBBox();
				if (Math.hypot(box.x + box.width / 2 - _ship.x, box.y + box.height / 2 - _ship.y) < 14) pop(z);
			}
		}
	});
	for (const type of ['pointerup', 'pointercancel']) $('ship').addEventListener(type, () => {
		if (!_grab) return;
		const { moved } = _grab;
		_grab = null; _dragged = false;
		moved ? dropShip() : clickShip();
	});
	// The player's own clicks (pause, full screen) are for the rest of the screen.
	for (const type of [ 'pointerdown', 'mousedown', 'click', 'dblclick' ]) {
		_svg.addEventListener(type, e => e.stopPropagation());
	}
	// The visitor comes by itself after a while, and goes when the stream is back.
	let _nTimerArrival = 0;
	function leave() {
		clearTimeout(_nTimerArrival);
		_scene++;
		_here = _arriving = _aboard = _dragged = false;
		_grab = null;
		for (const id of [ 'ship', 'alien', 'light' ]) {
			show($(id), false);
		}
		$('flags').textContent = '';
	}
	m_Event.AddHandler('control-changedstate', nState => {
		leave();
		if (nState === STATE_FINISHING_BROADCAST && !m_Slow.isOn() && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
			_nTimerArrival = setTimeout(AddHandlerExceptions(arrive), ARRIVES_AFTER);
		}
	});
})();
