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
	let _house = null, _houseAge = 0;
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
	const PASSING = ['words', 'flash', 'snore', 'shot', 'mini', 'meteor'];
	// A copy of one of the things that wait in the picture's defs.
	function add(name, parent = $('things')) {
		const el = $(`prop-${name}`).cloneNode(true);
		el.removeAttribute('id');
		if (PASSING.includes(name)) place(el, -999, 0); // until the first frame says where
		parent.append(el);
		return el;
	}
	function addDot(color) {
		const el = add('dot');
		el.setAttribute('fill', color);
		return el;
	}

	function spark(x, y) {
		const el = add('flash');
		free(220, t => { place(el, x, y, 60 * t, .7 * (1 - t)); }).then(() => el.remove());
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
	const shake = () => free(650, t => {
		for (const id of ['moon', 'flags']) $(id).setAttribute('transform', `rotate(${Math.sin(t * 6 * Math.PI) * 9 * (1 - t)} 124 89)`);
	});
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
	const DAILY = ['wave', 'fish', 'sign', 'nap', 'flag', 'juggle', 'relief', 'pests', 'house', 'famous', 'army'];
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
		// Turns his back and waters the stars, until the moon catches him at it.
		async relief() {
			await walkTo(-58);
			for (const x of [-1, 1]) { gaze(x); await tween(450); }
			gaze(0);
			const back = add('back', $('alien'));
			const { x, y } = spot(-58, 4);
			const arc = add('arc'), line = arc.firstElementChild;
			// Shows the part of the arc from one end to the other.
			const pour = (from, to, sway = 0) => {
				line.setAttribute('d', `M${x - 5} ${y}Q${x - 19 + sway} ${y - 11} ${x - 25 + sway} 139`);
				line.setAttribute('stroke-dasharray', `0 ${from} ${Math.max(to - from, 0)} 2`);
				show(arc, to > from);
			};
			$('arm').setAttribute('transform', 'rotate(95 4 -6)');
			pour(0, 0);
			try {
				await tween(700);
				await tween(600, t => pour(0, t * t));
				say('♪');
				await tween(1500, t => pour(0, 1, Math.sin(t * 4 * Math.PI) * 2));
				say('♫');
				await tween(900, t => pour(0, 1, Math.sin(t * 2 * Math.PI) * 2));
				wake(4200); look(x, y);
				await tween(500, t => pour(0, 1));
				say('!');
				await tween(550, t => pour(t, 1));
				await tween(450, t => { _alien.turn = Math.sin(t * 8 * Math.PI) * 5; drawAlien(); });
				back.remove(); $('arm').removeAttribute('transform');
				await hop(6, 300);
				for (const to of [1, -1, 1]) { gaze(to); await tween(350); }
				gaze(0); await wave(1000);
			} finally { arc.remove(); back.remove(); gaze(0); _alien.turn = 0; }
		},
		// Tiny ships bother him. He hits two of them, and his own ship takes the last one away.
		async pests() {
			await walkTo(-15);
			const head = spot(-15, 15), minis = [0, 1, 2].map(i => ({ el: add('mini'), i, x: 250, y: 20 }));
			const shots = new Set();
			const around = (mini, time) => ({
				x: head.x + Math.cos(time * 3.1 + mini.i * 2.1) * (22 + 4 * Math.sin(time * 5 + mini.i)),
				y: head.y + Math.sin(time * 4.3 + mini.i * 2.1) * 13 - 3
			});
			let time = 0;
			// Everybody who is left flies around his head.
			const buzz = async (ms, draw = () => {}) => {
				const from = time;
				await tween(ms, t => {
					time = from + t * ms / 1e3;
					for (const mini of minis) {
						const to = around(mini, time), old = mini.x, near = Math.min(1, time / 1.3);
						mini.x = mix(250 - 30 * mini.i, to.x, smooth(near)); mini.y = mix(10 + 14 * mini.i, to.y, smooth(near));
						place(mini.el, mini.x, mini.y, Math.max(-22, Math.min(22, (mini.x - old) * 9)));
					}
					gaze(Math.cos(time * 9), Math.sin(time * 7) * .7);
					draw(t);
				});
			};
			const shoot = async mini => {
				const shot = add('shot'), { x, y } = mini, turn = Math.atan2(head.y - y, head.x - x) * 180 / Math.PI;
				shots.add(shot);
				await buzz(200, t => place(shot, mix(x, head.x, t), mix(y, head.y, t), turn));
				shot.remove();
				await buzz(280, t => { _alien.up = Math.sin(t * Math.PI) * 5; _alien.turn = Math.sin(t * 4 * Math.PI) * 9; drawAlien(); });
			};
			const swat = t => $('arm').setAttribute('transform', `rotate(${-50 + 60 * Math.cos(t * 6 * Math.PI)} 4 -6)`);
			try {
				await buzz(1300); say('?');
				await buzz(500); await shoot(minis[0]); say('!');
				await buzz(300); await shoot(minis[1]);
				for (let i = 0; i < 2; i++) {
					await buzz(900, swat);
					const mini = minis.pop(), right = mini.x > head.x ? 1 : -1, { x, y } = mini;
					say('✶');
					free(900, t => { place(mini.el, x + right * 90 * t, y - 45 * t + 60 * t * t, 900 * t); mini.el.setAttribute('opacity', 1 - t * t); }).then(() => mini.el.remove());
				}
				await buzz(400); await shoot(minis[0]); say('!!');
				const last = minis[0];
				await Promise.all([ buzz(1000, swat), flyTo(head.x - 22, 22, 1000) ]);
				minis.length = 0;
				await beam(true);
				const { x, y } = last;
				await tween(700, t => { place(last.el, mix(x, _ship.x, smooth(t)), mix(y, _ship.y + 8, t), 720 * t, mix(1, .2, t)); });
				last.el.remove();
				await beam(false);
				gaze(0); say('♥'); await hop();
				await flyTo(HOME.x, HOME.y, 1000);
				await wave(900);
			} finally {
				minis.forEach(({el}) => el.remove()); shots.forEach(shot => shot.remove());
				gaze(0); _alien.turn = 0;
			}
		},
		// Builds a house next to the place where his ship puts him down. It stays for some scenes.
		async house() {
			if (_house) return SCENES.wave();
			await walkTo(-26);
			const hammer = add('hammer', $('arm')), house = add('house', $('flags'));
			const { x, y } = spot(5, 1), parts = [...house.querySelectorAll('.part')];
			place(house, x, y, 5);
			parts.forEach(part => show(part, false));
			const order = [1, 2, 3, 0, 4];
			$('alien').classList.remove('left');
			try {
				for (const i of order) {
					const part = parts[i];
					let done = 0;
					await tween(1100, t => {
						const f = Math.min(1, t / .35);
						part.setAttribute('transform', `translate(0 ${-16 * (1 - smooth(f))})`); part.setAttribute('opacity', f);
						const hit = t < .35 ? 0 : Math.abs(Math.sin((t - .35) / .65 * 3 * Math.PI));
						$('arm').setAttribute('transform', `rotate(${45 * hit} 4 -6)`);
						if (t >= .35 && Math.floor((t - .35) / .65 * 3) >= done && done < 3) { done++; spark(x - 10, y - 4 - 3 * order.indexOf(i)); }
					});
				}
				_house = house; _houseAge = 0;
			} finally { hammer.remove(); $('arm').removeAttribute('transform'); if (_house !== house) house.remove(); }
			await hop(); await hop(); say('♥');
			// Tries it out.
			await tween(500);
			await walkTo(3);
			await tween(350, t => { _alien.size = 1 - .6 * t; $('alien').setAttribute('opacity', 1 - t); drawAlien(); });
			try {
				show(house.querySelector('.lit'), true);
				for (let i = 0; i < 3; i++) {
					const el = add('snore');
					try { await tween(900, t => { place(el, x + 8 + 6 * t, y - 22 - 14 * t, 0, .7 + t); el.setAttribute('opacity', 1 - t); }); } finally { el.remove(); }
				}
				await tween(350, t => { _alien.size = .4 + .6 * t; $('alien').setAttribute('opacity', t); drawAlien(); });
			} finally { _alien.size = 1; }
			await walkTo(-22);
		},
		// How the house goes: a stone from space hits it, or the moon has to sneeze.
		async meteor() {
			if (!_house) return SCENES.wave();
			await walkTo(-38); gaze(1, -.8);
			const house = _house, { x, y } = spot(5, 8), meteor = add('meteor');
			try {
				say('!');
				await tween(1100, t => place(meteor, mix(262, x, t * t), mix(-50, y, t * t)));
				_house = null;
				wake(3500); shake();
				for (const part of house.querySelectorAll('.part')) {
					const right = Math.random() * 2 - .7, turn = Math.random() * 700 - 350, up = 30 + 30 * Math.random();
					free(1300, t => { part.setAttribute('transform', `translate(${right * 70 * t} ${-up * t * 2 + 150 * t * t}) rotate(${turn * t})`); part.setAttribute('opacity', 1 - t * t); });
				}
				for (let i = 0; i < 3; i++) spark(x + 8 * (i - 1), y);
				free(1400).then(() => house.remove());
				meteor.remove();
				await hop(14, 500);
				await tween(700);
				say('…'); gaze(0, .8);
				await tween(1500);
			} finally { meteor.remove(); gaze(0); }
		},
		async sneeze() {
			if (!_house) return SCENES.wave();
			await walkTo(-42);
			const house = _house, tilt = deg => $('moon').setAttribute('transform', `rotate(${deg} 124 89)`);
			wake(1200);
			try {
				for (const deg of [-3, -6]) { await tween(500, t => tilt(deg * smooth(t))); say('?'); await tween(300, t => tilt(deg * (1 - t))); }
				await tween(700, t => tilt(-11 * smooth(t)));
				const el = add('words'); el.firstElementChild.textContent = 'ACHOO!';
				free(1500, t => { place(el, 88 - 12 * t, 112 + 6 * t, -8, 1 + .3 * t); el.setAttribute('opacity', Math.min(1, 3 - 3 * t)); }).then(() => el.remove());
				_house = null;
				const at = spot(5, 1);
				free(2600, t => { place(house, at.x + 130 * t, at.y - 90 * Math.sin(t * 2.4) * t - 20 * t, 5 + 520 * t, 1 - .5 * t); house.setAttribute('opacity', Math.min(1, 4 - 4 * t)); }).then(() => house.remove());
				await Promise.all([ tween(500, t => tilt(mix(-11, 9, smooth(t)))), hop(16, 700) ]);
				await tween(400, t => tilt(9 * (1 - t)));
				say('!');
				await walkTo(-28); gaze(1, -.6);
				await tween(1200);
				say('…');
				await tween(900);
			} finally { $('moon').removeAttribute('transform'); gaze(0); }
		},
		// People on the ground have noticed him, and television comes to film him.
		async famous() {
			await walkTo(-30);
			const news = add('news'), part = name => news.querySelector(`.${name}`);
			const put = (name, x, y = 144) => place(part(name), x, y);
			const light = (target, on) => {
				part('spot').setAttribute('d', `M80 122L${target.x - 13} ${target.y - 13}H${target.x + 13}Z`);
				part('spot').setAttribute('opacity', .32 * on);
			};
			const flash = () => {
				const el = add('flash'), [x, y] = pick([ [52, 128], [176, 127], [168, 126], [41, 131] ]);
				free(260, t => { place(el, x, y, 40 * t, 1.3 - t); el.setAttribute('opacity', 1 - t); }).then(() => el.remove());
			};
			// Flashes at irregular times while something else goes on.
			let next = 0;
			const filmed = async (ms, draw = () => {}) => { let last = 0; await tween(ms, t => { draw(t); next -= t * ms - last; last = t * ms; if (next < 0) { next = 150 + Math.random() * 450; flash(); } }); };
			const walkers = (name, from, to, t, x = mix(from, to, t)) => put(name, x, 144 - Math.abs(Math.sin(t * 9 * Math.PI)) * 1.800);
			put('van', -40); put('crew', -60); put('crowd', 250); put('banner', 0, -40);
			try {
				await tween(1500, t => walkers('crowd', 250, 164, t)); say('?');
				await tween(1500, t => { put('van', mix(-40, 80, smooth(t))); });
				await tween(1300, t => walkers('crew', -60, 20, t));
				await tween(350, t => light(spot(-30, 8), t)); say('!'); await filmed(700);
				await filmed(700, t => put('banner', 0, mix(-40, 0, smooth(t))));
				// He likes it.
				await filmed(1500, t => $('arm').setAttribute('transform', `rotate(${-35 + 35 * Math.cos(t * 6 * Math.PI)} 4 -6)`));
				say('♥');
				for (const turn of [-16, 16]) await filmed(800, t => { _alien.turn = turn * Math.sin(Math.min(1, t * 1.4) * Math.PI); _alien.up = Math.sin(t * Math.PI) * 4; drawAlien(); });
				await filmed(900, t => { _alien.turn = 360 * smooth(t); _alien.up = Math.sin(t * Math.PI) * 15; drawAlien(); });
				_alien.turn = 0; say('✶');
				await filmed(900);
				// The light slips down to the moon's face.
				const from = spot(-30, 8);
				await filmed(900, t => light({ x: mix(from.x, 106, t), y: mix(from.y, 90, t) }, 1));
				wake(5200); look(80, 140); shake(); 
				const el = add('words'); el.firstElementChild.textContent = '!?';
				free(1100, t => { place(el, 88, 92 - 8 * t); el.setAttribute('opacity', Math.min(1, 3 - 3 * t)); }).then(() => el.remove());
				await tween(900);
				light({ x: 106, y: 90 }, 0);
				await tween(1900, t => { walkers('crew', 20, -60, t); walkers('crowd', 164, 250, t); put('van', mix(80, -40, t * t)); put('banner', 0, mix(0, -40, t)); });
				for (const x of [-1, 1]) { gaze(x); await tween(400); }
				await wave(900);
			} finally { news.remove(); _alien.turn = 0; _alien.up = 0; gaze(0); $('arm').removeAttribute('transform'); }
		},
		// The army comes for him too, until he tells them that he means no harm.
		async army() {
			await walkTo(-30);
			const army = add('army'), part = name => army.querySelector(`.${name}`), aim = part('aim');
			const roll = (name, from, to, t) => place(part(name), mix(from, to, smooth(t)), 143 - Math.abs(Math.sin(t * 16 * Math.PI)) * .5);
			const stomp = (from, to, t) => place(part('robot'), mix(from, to, t), 143 - Math.abs(Math.sin(t * 6 * Math.PI)) * 3, Math.sin(t * 6 * Math.PI) * 5);
			const tremble = ms => tween(ms, t => { _alien.turn = Math.sin(t * ms / 1e3 * 22 * Math.PI) * 4; drawAlien(); });
			const PARTS = { tank: [-40, 26], tank2: [-90, 66], truck: [270, 190] };
			for (const [name, [x]] of Object.entries(PARTS)) roll(name, x, x, 0);
			stomp(260, 260, 0);
			let sign = null;
			try {
				await tween(2200, t => { for (const [name, [from, to]] of Object.entries(PARTS)) roll(name, from, to, t); gaze(Math.sin(t * 4 * Math.PI), .7); });
				say('?');
				await tween(1700, t => stomp(260, 156, t));
				// Everybody takes aim.
				const at = spot(-30, 8);
				aim.setAttribute('d', `M41 122L${at.x} ${at.y}M81 122L${at.x} ${at.y}M169 120L${at.x} ${at.y}`);
				await tween(900, t => { aim.setAttribute('opacity', t * 9 % 2 < 1 ? 0 : .9); place(part('rockets'), 12, -9, 28 + 22 * t); });
				show(aim, true);
				say('!!'); await hop(13, 400);
				await tremble(1500);
				_alien.turn = 0;
				sign = add('peace', $('alien'));
				await tween(450, t => sign.setAttribute('transform', `translate(-3 -4) rotate(30) translate(0 ${20 * (1 - t)}) scale(${t})`));
				await tremble(1100); _alien.turn = 0; drawAlien();
				show(aim, false);
				part('eye').setAttribute('fill', '#4dff8e');
				await tween(700, t => place(part('rockets'), 12, -9, 50 - 22 * t));
				for (const x of [41, 81, 156]) {
					const el = add('words'); el.firstElementChild.textContent = '♥';
					free(1500, t => { place(el, x, 118 - 14 * t); el.setAttribute('opacity', Math.min(1, 3 - 3 * t)); }).then(() => el.remove());
				}
				await tween(1300);
				await tween(2300, t => { for (const [name, [from, to]] of Object.entries(PARTS)) roll(name, to, from, t); stomp(156, 262, t); });
				sign.remove();
				await wave(1200);
				say('♥');
			} finally { army.remove(); if (sign) sign.remove(); _alien.turn = 0; gaze(0); }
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
				// A house stays for a few scenes.
				_last = _house && ++_houseAge > 4 ? pick(['meteor', 'sneeze']) : pick(DAILY.filter(name => name !== _last && !(name === 'house' && _house)));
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
		_house = null;
	}
	m_Event.AddHandler('control-changedstate', nState => {
		leave();
		if (nState === STATE_FINISHING_BROADCAST && !m_Slow.isOn() && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
			_nTimerArrival = setTimeout(AddHandlerExceptions(arrive), ARRIVES_AFTER);
		}
	});
})();
