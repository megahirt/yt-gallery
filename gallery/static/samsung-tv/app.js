/*
 * The gallery's TV mode for Samsung TVs (Tizen). It repeats the site's TV
 * screens (src/lib/components/tv) in JavaScript that a 2018 Samsung TV can
 * run (Tizen 4.0, about Chrome 56): no modules, optional chaining, object
 * spread, padStart or scroll options.
 *
 * The remote: arrows move the highlight, OK opens or plays and pauses, Back
 * returns to the videos (and leaves the app from the home screen). While a
 * video plays, Left/Right and the remote's rewind and fast-forward skip 10 s.
 * Search, at the top left, opens the TV's keyboard. Below it, "By
 * collection" and "By date" choose what the list and the videos are grouped by.
 */
(function () {
	'use strict';

	// The two buttons that choose the view, from the top.
	var VIEWS = [['collection', 'By collection'], ['date', 'By date']];
	var COLUMNS = 4;
	var EXPAND_AFTER_MS = 3000;
	// `autoplay=1` often leaves the player loaded but not playing on a TV, so
	// ask it to play until the video is moving.
	var START_RETRY_MS = 1000;
	var START_TRIES = 20;
	// How long the time stays up after playing starts or the remote skips.
	var SHOW_TIME_MS = 4000;
	// A reported position this far from where we expected means a skip.
	var JUMP_S = 2;
	var SEEK_S = 10;
	var YOUTUBE = ['https://www.youtube.com', 'https://www.youtube-nocookie.com'];
	var MEMORY_KEY = 'tvMemory';
	// A row of a collection starts with this many cards and grows by as many.
	var ROW_STEP = 8;
	// How much of the cards beside the highlighted one stays in view.
	var PEEK = 60;

	// As KINDS in src/lib/collections.ts: id, heading, name in the left list.
	var KINDS = [
		['trip', 'Trips & vacations', 'Trips'],
		['series', 'Series & shows', 'Series'],
		['person', 'Growing up', 'Growing up'],
		['celebration', 'Holidays & celebrations', 'Holidays'],
		['family', 'Family & friends', 'Family'],
		['dvd', 'Family DVDs', 'DVDs'],
		['adventure', 'Sports & adventures', 'Adventures'],
		['faith', 'Faith & ministry', 'Faith'],
		['home', 'Home & how-to', 'Home'],
		['health', 'Health journey', 'Health'],
		['work', 'Work & projects', 'Work'],
		['other', 'More collections', 'More'],
		['playlist', 'YouTube playlists', 'Playlists']
	];

	var KEY = {
		LEFT: 37,
		UP: 38,
		RIGHT: 39,
		DOWN: 40,
		ENTER: 13,
		BACK: 10009, // Samsung remote's Back / Return
		ESCAPE: 27, // Back, when testing on a computer
		BACKSPACE: 8,
		SPACE: 32,
		PLAY_PAUSE: 10252,
		PLAY: 415,
		PAUSE: 19,
		STOP: 413,
		FAST_FORWARD: 417,
		REWIND: 412,
		DONE: 65376, // Done on the TV's on-screen keyboard
		CANCEL: 65385 // Cancel on the TV's on-screen keyboard
	};

	// ---------- Helpers ----------

	function el(tag, className, text) {
		var node = document.createElement(tag);
		if (className) node.className = className;
		if (text !== undefined && text !== null) node.textContent = text;
		return node;
	}

	function two(n) {
		return (n < 10 ? '0' : '') + n;
	}

	function clock(seconds) {
		var s = Math.floor(seconds);
		var h = Math.floor(s / 3600);
		var m = Math.floor((s % 3600) / 60);
		return h ? h + ':' + two(m) + ':' + two(s % 60) : m + ':' + two(s % 60);
	}

	function parseDuration(text) {
		if (!text) return 0;
		var total = 0;
		var parts = text.split(':');
		for (var i = 0; i < parts.length; i++) {
			var n = Number(parts[i]);
			if (!isFinite(n)) return 0;
			total = total * 60 + n;
		}
		return total;
	}

	function storageGet(key) {
		try {
			return sessionStorage.getItem(key);
		} catch (e) {
			return null;
		}
	}

	function storageSet(key, value) {
		try {
			sessionStorage.setItem(key, value);
		} catch (e) {
			// The memory just changes on each visit.
		}
	}

	// ---------- Dates (as in src/lib/dates.ts) ----------

	// A recording date is a calendar day stored as midnight UTC: read it in UTC.
	// precision 'year' or 'month' shows only what is known ("2009", "July 2009").
	function formatFilmed(iso, long, precision) {
		var date = new Date(iso);
		if (precision === 'year') return String(date.getUTCFullYear());
		if (precision === 'month') {
			return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
		}
		return date.toLocaleDateString('en-US', {
			month: long ? 'long' : 'short',
			day: 'numeric',
			year: 'numeric',
			timeZone: 'UTC'
		});
	}

	function formatUploaded(iso, long) {
		return new Date(iso).toLocaleDateString('en-US', {
			month: long ? 'long' : 'short',
			day: 'numeric',
			year: 'numeric'
		});
	}

	function formatVideoDate(video, long) {
		return video.videoDate ? formatFilmed(video.videoDate, long, video.date_precision) : formatUploaded(video.uploadDate, long);
	}

	function videoYear(video) {
		return video.videoDate
			? new Date(video.videoDate).getUTCFullYear()
			: new Date(video.uploadDate).getFullYear();
	}

	function videoTime(video) {
		return new Date(video.videoDate || video.uploadDate).getTime();
	}

	function thumbnailUrl(video) {
		var t = video.thumbnails || {};
		var pick = t.standard || t.high || t.medium || t['default'];
		return pick ? pick.url : null;
	}

	// ---------- Grouping and memories (src/lib/tv-groups.ts, memories.ts) ----------

	function groupByYear(videos) {
		var byYear = {};
		var years = [];
		videos.forEach(function (video) {
			var year = videoYear(video);
			if (!byYear[year]) {
				byYear[year] = [];
				years.push(year);
			}
			byYear[year].push(video);
		});
		years.sort(function (a, b) {
			return b - a;
		});
		return years.map(function (year) {
			return {
				year: year,
				videos: byYear[year].slice().sort(function (a, b) {
					return videoTime(b) - videoTime(a);
				})
			};
		});
	}

	// Collections by kind (src/lib/collections.ts): [{ kind, collections }]
	function groupByKind(videos) {
		var byId = {};
		var all = [];
		videos.forEach(function (video) {
			(video.playlists || []).forEach(function (ref) {
				var c = byId[ref.id];
				if (!c) {
					c = byId[ref.id] = { title: ref.title, kind: ref.kind || 'playlist', members: [] };
					all.push(c);
				}
				c.members.push({ video: video, position: typeof ref.position === 'number' ? ref.position : 1e9 });
			});
		});
		all.forEach(function (c) {
			c.members.sort(function (a, b) {
				return a.position - b.position || videoTime(a.video) - videoTime(b.video);
			});
			c.videos = c.members.map(function (m) {
				return m.video;
			});
			var years = c.videos.map(videoYear);
			c.first = Math.min.apply(null, years);
			c.last = Math.max.apply(null, years);
		});
		var known = KINDS.map(function (k) {
			return k[0];
		});
		return KINDS.map(function (k) {
			var list = all.filter(function (c) {
				return c.kind === k[0] || (k[0] === 'other' && known.indexOf(c.kind) < 0);
			});
			list.sort(function (a, b) {
				var byYear = k[0] === 'trip' ? b.last - a.last || b.first - a.first : 0;
				return byYear || a.title.localeCompare(b.title);
			});
			return { kind: k, collections: list };
		}).filter(function (g) {
			return g.collections.length;
		});
	}

	function yearsAgoLabel(video, now) {
		var years = now.getFullYear() - videoYear(video);
		if (years <= 0) return 'Earlier this year';
		return years === 1 ? '1 year ago' : years + ' years ago';
	}

	// "On this day" matches first, then the rest in a shuffled order.
	function buildMemories(videos) {
		var now = new Date();
		var onThisDay = [];
		var others = [];
		videos.forEach(function (video) {
			var filmed = video.videoDate ? new Date(video.videoDate) : null;
			if (
				filmed &&
				(video.date_precision || 'day') === 'day' &&
				filmed.getUTCMonth() === now.getMonth() &&
				filmed.getUTCDate() === now.getDate() &&
				filmed.getUTCFullYear() < now.getFullYear()
			) {
				onThisDay.push({ video: video, eyebrow: 'On this day · ' + yearsAgoLabel(video, now) });
			} else {
				others.push({ video: video, eyebrow: 'Remember this? · ' + yearsAgoLabel(video, now) });
			}
		});
		for (var i = others.length - 1; i > 0; i--) {
			var j = Math.floor(Math.random() * (i + 1));
			var swap = others[i];
			others[i] = others[j];
			others[j] = swap;
		}
		return onThisDay.concat(others);
	}

	// ---------- Search (src/lib/voice-search.ts) ----------

	var FILLER = ['a', 'an', 'the', 'at', 'in', 'on', 'of', 'and', 'to', 'for', 'with', 'from', 'my', 'our'];

	function plain(text) {
		return String(text || '')
			.toLowerCase()
			.replace(/[\u2018\u2019]/g, "'");
	}

	// Lowercase search words, without filler words (no \p{L} in this engine).
	function searchWords(phrase) {
		var words = plain(phrase)
			.replace(/[^a-z0-9'\u00c0-\u024f]+/g, ' ')
			.split(/\s+/)
			.map(function (w) {
				return w.replace(/^'+|'+$/g, '');
			})
			.filter(function (w) {
				return w && FILLER.indexOf(w) < 0;
			});
		return words.length ? words : [plain(phrase).trim()];
	}

	// Every word appears in the title, description, tags or collection names.
	// `names` are the collection names to look in, if not all of the video's.
	function matches(video, words, names) {
		var fields = [video.title, video.description]
			.concat(video.tags || [])
			.concat(
				names ||
					(video.playlists || []).map(function (p) {
						return p.title;
					})
			)
			.map(plain);
		return words.every(function (w) {
			return fields.some(function (f) {
				return f.indexOf(w) >= 0;
			});
		});
	}

	function memoryMeta(video) {
		var date = formatVideoDate(video);
		return video.playlists && video.playlists.length ? date + ' · ' + video.playlists[0].title : date;
	}

	// ---------- State ----------

	var homeEl = document.getElementById('home');
	var videoEl = document.getElementById('video');
	var scrollEl = document.getElementById('scroll');
	var yearsEl = document.getElementById('years');
	var messageEl = document.getElementById('message');

	var allVideos = [];
	var query = '';
	var searchButtonEl = null;
	var phoneButtonEl = null;
	var clearEl = null; // while there is a search
	var searchBoxEl = document.getElementById('search-box');
	var searchInput = document.getElementById('search-input');
	var view = 'collection'; // or 'date'
	var viewButtons = [];
	// The list on the left (years or kinds of collection) and its headings.
	var yearButtons = [];
	var headings = [];
	// The videos, down the page: { strip, row, videos, el }. `strip` is its
	// place in the list on the left; `row` is true for one sideways line (a
	// collection), false for a grid (a year); `at` is the card a row was left at.
	var groups = [];
	var cards = []; // [group][index] -> element
	var memories = [];
	var memoryIndex = 0;
	var memoryMainEl = null;
	var memoryAnotherEl = null;
	var returnTo = {}; // place in the left list -> { g, i }, for Right from there

	// What is highlighted: { zone: 'search' | 'phone' | 'clear' | 'view' | 'year' | 'memory' | 'another' | 'card', g, i }
	var focus = null;
	var focusedEl = null;

	// ---------- Focus ----------

	function elementFor(f) {
		if (!f) return null;
		if (f.zone === 'search') return searchButtonEl;
		if (f.zone === 'phone') return phoneButtonEl;
		if (f.zone === 'clear') return clearEl;
		if (f.zone === 'view') return viewButtons[f.g];
		if (f.zone === 'year') return yearButtons[f.g];
		if (f.zone === 'memory') return memoryMainEl;
		if (f.zone === 'another') return memoryAnotherEl;
		if (f.zone === 'card') return cards[f.g] && cards[f.g][f.i];
		return null;
	}

	function setFocus(f) {
		var target = elementFor(f);
		if (!target) return false;
		if (focusedEl) focusedEl.classList.remove('focused');
		focus = f;
		focusedEl = target;
		target.classList.add('focused');
		if (f.zone === 'card') {
			if (groups[f.g].row) followRow(f.g, f.i);
			reveal(target);
			loadImagesNear();
		} else if (f.zone === 'memory' || f.zone === 'another' || f.zone === 'search' || f.zone === 'phone' || f.zone === 'clear' || f.zone === 'view') {
			setScroll(0);
		} else if (f.zone === 'year') {
			scrollToYear(f.g);
			yearButtons[f.g].scrollIntoView(false);
		}
		updateCurrentYear();
		return true;
	}

	function top(node) {
		return node.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop;
	}

	function setScroll(y) {
		scrollEl.scrollTop = Math.max(0, y);
	}

	// Keep a card fully on screen, with room for its highlight.
	function reveal(node) {
		var margin = 24;
		var y = top(node);
		var bottom = y + node.offsetHeight;
		var view = scrollEl.clientHeight;
		// Above a row is its collection's name: show that too.
		var above = focus && focus.zone === 'card' && groups[focus.g].row ? 70 : margin;
		if (y - above < scrollEl.scrollTop) setScroll(y - above);
		else if (bottom + margin > scrollEl.scrollTop + view) setScroll(bottom + margin - view);
	}

	// Remember the place in a row, add cards before its end is in sight, and
	// scroll it so that a piece of the cards on both sides shows.
	function followRow(g, i) {
		var group = groups[g];
		group.at = i;
		if (i >= cards[g].length - 4) growRow(g);
		var cell = cards[g][i].parentNode;
		var line = group.el;
		var start = cell.offsetLeft;
		var end = start + cell.offsetWidth;
		if (start - PEEK < line.scrollLeft) line.scrollLeft = Math.max(0, start - PEEK);
		else if (end + PEEK > line.scrollLeft + line.clientWidth) line.scrollLeft = end + PEEK - line.clientWidth;
	}

	function growRow(g) {
		var group = groups[g];
		var have = cards[g].length;
		group.videos.slice(have, have + ROW_STEP).forEach(function (video) {
			cards[g].push(addCard(group.el, video));
		});
	}

	function scrollToYear(g) {
		// The newest year goes back to the very top, so "Remember this?" shows.
		if (g === 0) setScroll(0);
		else setScroll(top(headings[g]) - 8);
	}

	// The current year is the last one whose heading has reached the top.
	function updateCurrentYear() {
		var current = 0;
		for (var g = 0; g < headings.length; g++) {
			if (top(headings[g]) - scrollEl.scrollTop <= 40) current = g;
		}
		// Among the rows, go by the highlight: they are scrolled less far up.
		if (view === 'collection' && focus) {
			if (focus.zone === 'card') current = groups[focus.g].strip;
			else if (focus.zone === 'year') current = focus.g;
		}
		yearButtons.forEach(function (button, g) {
			button.classList.toggle('current', g === current);
		});
	}

	// ---------- Home screen ----------

	function cardEl(video) {
		var card = el('div', 'card');
		var thumb = el('div', 'thumb');
		var url = thumbnailUrl(video);
		if (url) {
			var img = el('img');
			img.alt = '';
			img.setAttribute('data-src', url);
			thumb.appendChild(img);
		}
		if (video.duration) thumb.appendChild(el('span', 'duration', video.duration));
		card.appendChild(thumb);
		card.appendChild(el('div', 'card-title', video.title));
		card.appendChild(el('div', 'card-date', formatVideoDate(video)));
		return card;
	}

	function addCard(parent, video) {
		var cell = el('div', 'cell');
		var card = cardEl(video);
		cell.appendChild(card);
		parent.appendChild(cell);
		return card;
	}

	// Load thumbnails on and near the screen only (no loading="lazy" here).
	function loadImagesNear() {
		var from = scrollEl.scrollTop - scrollEl.clientHeight;
		var to = scrollEl.scrollTop + scrollEl.clientHeight * 2;
		var imgs = scrollEl.querySelectorAll('img[data-src]');
		for (var k = 0; k < imgs.length; k++) {
			var y = top(imgs[k]);
			var x = imgs[k].getBoundingClientRect().left;
			if (y > from && y < to && x < window.innerWidth * 1.5) {
				imgs[k].src = imgs[k].getAttribute('data-src');
				imgs[k].removeAttribute('data-src');
			}
		}
	}

	function renderMemory() {
		var section = el('section', 'memory');
		var memory = memories[memoryIndex];
		memoryMainEl = el('div', 'memory-main');
		var thumb = el('div', 'memory-thumb');
		var url = thumbnailUrl(memory.video);
		if (url) {
			var img = el('img');
			img.alt = '';
			img.src = url;
			thumb.appendChild(img);
		}
		var play = el('span', 'memory-play');
		play.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
		thumb.appendChild(play);
		if (memory.video.duration) thumb.appendChild(el('span', 'duration', memory.video.duration));
		var body = el('div', 'memory-body');
		body.appendChild(el('p', 'memory-eyebrow', memory.eyebrow));
		body.appendChild(el('h2', 'memory-title', memory.video.title));
		body.appendChild(el('p', 'memory-meta', memoryMeta(memory.video)));
		memoryMainEl.appendChild(thumb);
		memoryMainEl.appendChild(body);
		section.appendChild(memoryMainEl);
		memoryAnotherEl = null;
		if (memories.length > 1) {
			memoryAnotherEl = el('div', 'memory-another', 'Another memory');
			section.appendChild(memoryAnotherEl);
		}
		return section;
	}

	function showMemory(index) {
		var old = scrollEl.querySelector('.memory');
		memoryIndex = index;
		storageSet(MEMORY_KEY, memories[index].video.id);
		var fresh = renderMemory();
		if (old) scrollEl.replaceChild(fresh, old);
		else scrollEl.insertBefore(fresh, scrollEl.firstChild);
	}

	// Starts a part of the page: its place in the left list and its heading.
	function addHeading(label, heading) {
		var button = el('div', 'year' + (view === 'collection' ? ' kind' : ''), label);
		yearsEl.appendChild(button);
		yearButtons.push(button);
		var node = el('h2', 'year-heading', heading);
		scrollEl.appendChild(node);
		headings.push(node);
	}

	function addGroup(videos, row) {
		var node = el('div', row ? 'row-cards' : 'grid');
		groups.push({ strip: yearButtons.length - 1, row: row, videos: videos, el: node, at: 0 });
		cards.push(
			videos.slice(0, row ? ROW_STEP : videos.length).map(function (video) {
				return addCard(node, video);
			})
		);
		scrollEl.appendChild(node);
	}

	function renderYears(videos) {
		groupByYear(videos).forEach(function (group) {
			addHeading(String(group.year), String(group.year));
			addGroup(group.videos, false);
		});
	}

	// As src/lib/tv-rows.ts: with search words, a row keeps the videos that
	// match by themselves or together with the collection's name.
	function renderCollections(videos, words) {
		var placed = {};
		groupByKind(videos).forEach(function (kind) {
			var started = false;
			kind.collections.forEach(function (c) {
				var found = c.videos.filter(function (v) {
					return !words || matches(v, words, [c.title]);
				});
				if (!found.length) return;
				if (!started) addHeading(kind.kind[2], kind.kind[1]);
				started = true;
				found.forEach(function (v) {
					placed[v.id] = true;
				});
				var title = el('h3', 'row-title', c.title);
				title.appendChild(el('span', '', found.length + (found.length === 1 ? ' video' : ' videos')));
				scrollEl.appendChild(title);
				addGroup(found, true);
			});
		});
		var loose = videos.filter(function (v) {
			return !placed[v.id];
		});
		if (loose.length) {
			addHeading('Others', words ? 'More videos' : 'Not in a collection');
			addGroup(
				loose.sort(function (a, b) {
					return videoTime(b) - videoTime(a);
				}),
				false
			);
		}
	}

	function setView(next) {
		view = next;
		try {
			localStorage.setItem(viewKey(), next);
		} catch (e) {
			// The choice lasts until the app is closed.
		}
		renderHome();
		setFocus({ zone: 'view', g: next === VIEWS[0][0] ? 0 : 1 });
		loadImagesNear();
	}

	// All sites share one domain, and so one localStorage.
	function viewKey() {
		return 'view:' + siteBase;
	}

	function renderHome() {
		var videos = allVideos;
		var words = null;
		if (query) {
			words = searchWords(query);
			videos = allVideos.filter(function (v) {
				return matches(v, words);
			});
		}
		groups = [];
		memories = query ? [] : buildMemories(videos);
		memoryMainEl = null;
		memoryAnotherEl = null;
		clearEl = null;
		returnTo = {};
		scrollEl.innerHTML = '';
		yearsEl.innerHTML = '';
		yearButtons = [];
		headings = [];
		cards = [];
		setScroll(0);

		searchButtonEl = el('div', 'search');
		searchButtonEl.innerHTML =
			'<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>';
		searchButtonEl.appendChild(document.createTextNode('Search'));
		yearsEl.appendChild(searchButtonEl);
		phoneButtonEl = el('div', 'search');
		phoneButtonEl.innerHTML =
			'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/></svg>';
		phoneButtonEl.appendChild(document.createTextNode('Phone'));
		yearsEl.appendChild(phoneButtonEl);
		var views = el('div', 'views');
		viewButtons = VIEWS.map(function (v) {
			var button = el('div', 'view' + (view === v[0] ? ' chosen' : ''), v[1]);
			views.appendChild(button);
			return button;
		});
		yearsEl.appendChild(views);

		if (query) {
			var results = el('div', 'results');
			results.appendChild(
				el('h1', '', (videos.length ? 'Results for \u201c' : 'No videos found for \u201c') + query + '\u201d')
			);
			clearEl = el('div', 'clear', '\u2715 Clear search');
			results.appendChild(clearEl);
			scrollEl.appendChild(results);
		}

		if (memories.length) {
			// Keep the same memory for the whole visit, until "Another memory".
			var stored = storageGet(MEMORY_KEY);
			var index = 0;
			for (var m = 0; m < memories.length; m++) {
				if (memories[m].video.id === stored) index = m;
			}
			showMemory(index);
		}

		if (view === 'collection') renderCollections(videos, words);
		else renderYears(videos);

		if (!groups.length) {
			if (!query) {
				messageEl.textContent = 'No videos found.';
				scrollEl.appendChild(messageEl);
			}
			setFocus({ zone: clearEl ? 'clear' : 'search' });
			return;
		}
		setFocus(memories.length ? { zone: 'memory' } : { zone: 'card', g: 0, i: 0 });
		loadImagesNear();
	}

	// Up or Down into another group: a row where it was left, a grid in the
	// same column of its first (or, coming from below, last) line.
	function enterGroup(g, col, fromBelow) {
		var last = cards[g].length - 1;
		if (groups[g].row) return setFocus({ zone: 'card', g: g, i: groups[g].at });
		var start = fromBelow ? Math.floor(last / COLUMNS) * COLUMNS : 0;
		return setFocus({ zone: 'card', g: g, i: Math.min(start + col, last) });
	}

	// Right from the top of the left list.
	function enterVideos() {
		if (memoryMainEl) setFocus({ zone: 'memory' });
		else if (cards.length) enterGroup(0, 0, false);
		else if (clearEl) setFocus({ zone: 'clear' });
	}

	// Right or OK on a year or kind: back to the card Left was pressed on, or
	// else its first videos.
	function enterFromList(strip) {
		var back = returnTo[strip];
		delete returnTo[strip];
		if (back) return setFocus({ zone: 'card', g: back.g, i: back.i });
		for (var g = 0; g < groups.length; g++) {
			if (groups[g].strip === strip) return enterGroup(g, 0, false);
		}
	}

	function moveHome(dir) {
		var f = focus;
		if (!f) return;
		if (f.zone === 'card') {
			var list = cards[f.g];
			var isRow = groups[f.g].row;
			var columns = isRow ? list.length : COLUMNS;
			var col = f.i % columns;
			var row = Math.floor(f.i / columns);
			var lastRow = Math.floor((list.length - 1) / columns);
			if (dir === 'left') {
				if (col > 0) setFocus({ zone: 'card', g: f.g, i: f.i - 1 });
				else {
					returnTo[groups[f.g].strip] = { g: f.g, i: f.i };
					setFocus({ zone: 'year', g: groups[f.g].strip });
				}
			} else if (dir === 'right') {
				if (col < columns - 1 && f.i + 1 < list.length) setFocus({ zone: 'card', g: f.g, i: f.i + 1 });
			} else if (dir === 'down') {
				if (row < lastRow) setFocus({ zone: 'card', g: f.g, i: Math.min(f.i + columns, list.length - 1) });
				else if (f.g + 1 < cards.length) enterGroup(f.g + 1, isRow ? 0 : col, false);
			} else if (dir === 'up') {
				if (row > 0) setFocus({ zone: 'card', g: f.g, i: f.i - columns });
				else if (f.g > 0) enterGroup(f.g - 1, isRow ? 0 : col, true);
				else if (memoryMainEl) setFocus({ zone: 'memory' });
				else if (clearEl) setFocus({ zone: 'clear' });
			}
		} else if (f.zone === 'clear') {
			if (dir === 'down' && cards.length) enterGroup(0, 0, false);
			else if (dir === 'left') setFocus(yearButtons.length ? { zone: 'year', g: 0 } : { zone: 'search' });
		} else if (f.zone === 'search') {
			if (dir === 'down') setFocus({ zone: 'phone' });
			else if (dir === 'right') enterVideos();
		} else if (f.zone === 'phone') {
			if (dir === 'up') setFocus({ zone: 'search' });
			else if (dir === 'down') setFocus({ zone: 'view', g: 0 });
			else if (dir === 'right') enterVideos();
		} else if (f.zone === 'view') {
			if (dir === 'up') setFocus(f.g > 0 ? { zone: 'view', g: 0 } : { zone: 'phone' });
			else if (dir === 'down' && f.g === 0) setFocus({ zone: 'view', g: 1 });
			else if (dir === 'down' && yearButtons.length) setFocus({ zone: 'year', g: 0 });
			else if (dir === 'right') enterVideos();
		} else if (f.zone === 'year') {
			if (dir === 'up') setFocus(f.g > 0 ? { zone: 'year', g: f.g - 1 } : { zone: 'view', g: 1 });
			else if (dir === 'down' && f.g + 1 < yearButtons.length) setFocus({ zone: 'year', g: f.g + 1 });
			else if (dir === 'right') {
				if (returnTo[f.g] === undefined && f.g === 0 && memoryMainEl) setFocus({ zone: 'memory' });
				else enterFromList(f.g);
			}
		} else if (f.zone === 'memory') {
			if (dir === 'right' && memoryAnotherEl) setFocus({ zone: 'another' });
			else if (dir === 'down') enterGroup(0, 0, false);
			else if (dir === 'left') setFocus({ zone: 'year', g: 0 });
		} else if (f.zone === 'another') {
			if (dir === 'left') setFocus({ zone: 'memory' });
			else if (dir === 'down') enterGroup(0, COLUMNS - 1, false);
		}
	}

	function enterHome() {
		var f = focus;
		if (!f) return;
		if (f.zone === 'search') openSearch();
		else if (f.zone === 'phone') openPhone();
		else if (f.zone === 'clear') search('');
		else if (f.zone === 'view') setView(VIEWS[f.g][0]);
		else if (f.zone === 'card') openVideo(groups[f.g].videos[f.i]);
		else if (f.zone === 'memory') openVideo(memories[memoryIndex].video);
		else if (f.zone === 'another') {
			showMemory((memoryIndex + 1) % memories.length);
			setFocus({ zone: 'another' });
		} else if (f.zone === 'year') {
			enterFromList(f.g);
		}
	}

	// The TV's on-screen keyboard comes up for the box; on many Samsung TVs
	// the remote's mic button also types what you say into it.
	function openSearch() {
		searchBoxEl.hidden = false;
		searchInput.value = query;
		searchInput.focus();
	}

	function closeSearch() {
		searchInput.blur();
		searchBoxEl.hidden = true;
		document.body.focus();
	}

	function search(text) {
		closeSearch();
		query = text.replace(/^\s+|\s+$/g, '');
		renderHome();
		loadImagesNear();
	}

	// ---------- Video screen (src/lib/components/tv/TvVideo.svelte) ----------

	var player = null;

	function sendCommand(func, args) {
		if (!player || !player.frame.contentWindow) return;
		player.frame.contentWindow.postMessage(
			JSON.stringify({ event: 'command', func: func, args: args || [], id: 'page', channel: 'widget' }),
			'*'
		);
	}

	// cc_load_policy=0 is only a hint, so unload the captions whenever playing starts.
	function hideCaptions() {
		sendCommand('unloadModule', ['captions']);
		sendCommand('unloadModule', ['cc']);
	}

	function position() {
		var p = player;
		var t = p.time;
		if (p.state === 1 && p.at) t += (Date.now() - p.at) / 1000;
		var d = p.duration;
		return d ? Math.min(Math.max(t, 0), d) : Math.max(t, 0);
	}

	function revealTime() {
		player.showTimeUntil = Date.now() + SHOW_TIME_MS;
		drawPlayer();
	}

	function drawPlayer() {
		var p = player;
		if (!p) return;
		var started = p.started;
		var state = started ? p.state : -1;
		p.cover.className = 'cover' + (state === -1 || state === 0 ? ' dark' : state === 2 ? ' paused' : '');
		p.coverThumb.hidden = !((!started || p.state === 0) && p.coverThumb.src);
		p.pauseIcon.hidden = !(started && p.state === 2);
		var showTime = p.state !== 1 || Date.now() < p.showTimeUntil;
		p.progress.className = 'progress' + (showTime ? '' : ' quiet');
		var now = position();
		p.times.hidden = !p.duration;
		p.timeNow.textContent = clock(now);
		p.timeTotal.textContent = clock(p.duration);
		p.fill.style.width = p.duration ? (now / p.duration) * 100 + '%' : '0%';
		videoEl.classList.toggle('expanded', p.expanded);
	}

	function playerInfo(data) {
		var msg = data;
		if (typeof data === 'string') {
			try {
				msg = JSON.parse(data);
			} catch (e) {
				return null;
			}
		}
		if (!msg || typeof msg !== 'object') return null;
		if (msg.event === 'onStateChange' && typeof msg.info === 'number') {
			return { state: msg.info, time: null, duration: null };
		}
		if ((msg.event === 'infoDelivery' || msg.event === 'initialDelivery') && msg.info && typeof msg.info === 'object') {
			var info = msg.info;
			return {
				state: typeof info.playerState === 'number' ? info.playerState : null,
				time: typeof info.currentTime === 'number' ? info.currentTime : null,
				duration: typeof info.duration === 'number' && info.duration > 0 ? info.duration : null
			};
		}
		return null;
	}

	function onPlayerState(state) {
		var p = player;
		var was = p.state;
		p.state = state;
		if (was !== state) tellPhone();
		if (state === 1) {
			p.started = true;
			if (was !== 1) revealTime();
			hideCaptions();
			if (!p.expandTimer && !p.expanded) {
				p.expandTimer = setTimeout(function () {
					p.expandTimer = null;
					p.expanded = true;
					drawPlayer();
				}, EXPAND_AFTER_MS);
			}
		} else if (state === 2 || state === 0) {
			clearTimeout(p.expandTimer);
			p.expandTimer = null;
			p.expanded = false;
		}
		drawPlayer();
	}

	function onPlayerTime(time, duration) {
		var p = player;
		if (duration) p.duration = duration;
		if (time === null) return;
		// It is moving: from here on a pause is the viewer's.
		if (time > 0.5) clearInterval(p.starter);
		var jumped = Math.abs(time - position()) > JUMP_S;
		if (jumped) p.showTimeUntil = Date.now() + SHOW_TIME_MS;
		p.time = time;
		p.at = Date.now();
		if (jumped) tellPhone();
		drawPlayer();
	}

	window.addEventListener('message', function (e) {
		if (!player || e.source !== player.frame.contentWindow || YOUTUBE.indexOf(e.origin) < 0) return;
		player.heard = true;
		var info = playerInfo(e.data);
		if (!info) return;
		if (info.time !== null || info.duration !== null) onPlayerTime(info.time, info.duration);
		if (info.state !== null) onPlayerState(info.state);
	});

	function openVideo(video) {
		closeVideo();
		videoEl.innerHTML = '';
		videoEl.className = 'video';

		var box = el('div', 'player-box');
		var frameBox = el('div', 'player');
		var frame = el('iframe');
		frame.setAttribute('allow', 'autoplay');
		frame.setAttribute('tabindex', '-1');
		frame.title = video.title;
		// YouTube's own controls, logo, info cards and related videos are off;
		// the remote drives the player and this page draws the progress.
		frame.src =
			'https://www.youtube-nocookie.com/embed/' +
			encodeURIComponent(video.id) +
			'?autoplay=1&enablejsapi=1&cc_load_policy=0&controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3&playsinline=1&origin=' +
			encodeURIComponent(location.origin);
		frameBox.appendChild(frame);

		var cover = el('div', 'cover dark');
		var coverThumb = el('img', 'cover-thumb');
		coverThumb.alt = '';
		var url = thumbnailUrl(video);
		if (url) coverThumb.src = url;
		var pauseIcon = el('span', 'pause-icon');
		pauseIcon.appendChild(el('i'));
		pauseIcon.appendChild(el('i'));
		var progress = el('div', 'progress');
		var times = el('div', 'times');
		var timeNow = el('span');
		var timeTotal = el('span');
		times.appendChild(timeNow);
		times.appendChild(timeTotal);
		var track = el('div', 'track');
		var fill = el('div', 'fill');
		track.appendChild(fill);
		progress.appendChild(times);
		progress.appendChild(track);
		cover.appendChild(coverThumb);
		cover.appendChild(pauseIcon);
		cover.appendChild(progress);
		frameBox.appendChild(cover);
		box.appendChild(frameBox);
		videoEl.appendChild(box);

		var details = el('div', 'details');
		details.appendChild(el('h1', 'title', video.title));
		var meta = video.videoDate
			? 'Filmed ' + formatFilmed(video.videoDate, true, video.date_precision)
			: 'Uploaded ' + formatUploaded(video.uploadDate, true);
		if (video.duration) meta += ' · ' + video.duration;
		details.appendChild(el('div', 'meta', meta));
		var playlists = video.playlists || [];
		var tags = video.tags || [];
		if (playlists.length || tags.length) {
			var tagBox = el('div', 'tags');
			playlists.forEach(function (p) {
				tagBox.appendChild(el('span', 'tag accent', p.title));
			});
			tags.forEach(function (t) {
				tagBox.appendChild(el('span', 'tag', '#' + t));
			});
			details.appendChild(tagBox);
		}
		if (video.description) details.appendChild(el('p', 'description', video.description));
		videoEl.appendChild(details);

		player = {
			video: video,
			frame: frame,
			cover: cover,
			coverThumb: coverThumb,
			pauseIcon: pauseIcon,
			progress: progress,
			times: times,
			timeNow: timeNow,
			timeTotal: timeTotal,
			fill: fill,
			state: -1, // -1 not started, 0 ended, 1 playing, 2 paused, 3 buffering
			started: false,
			time: 0,
			at: 0,
			duration: parseDuration(video.duration),
			showTimeUntil: 0,
			expanded: false,
			expandTimer: null,
			heard: false,
			listenTimer: null,
			starter: null,
			ticker: null
		};
		var p = player;

		// Ask the embed to start sending events; retry until it answers.
		var tries = 0;
		function listen() {
			if (player !== p || p.heard || tries >= 20) return;
			tries++;
			if (frame.contentWindow) {
				frame.contentWindow.postMessage(
					JSON.stringify({ event: 'listening', id: 'page', channel: 'widget' }),
					'*'
				);
			}
			p.listenTimer = setTimeout(listen, 500);
		}
		frame.addEventListener('load', function () {
			clearTimeout(p.listenTimer);
			p.heard = false;
			tries = 0;
			listen();
			// Keep the remote's keys on this page, not in the player.
			setTimeout(function () {
				document.body.focus();
			}, 0);
		});

		var startTries = 0;
		p.starter = setInterval(function () {
			if (p.state !== 1) sendCommand('playVideo');
			if (++startTries >= START_TRIES) clearInterval(p.starter);
		}, START_RETRY_MS);
		// Move the progress between the player's reports.
		p.ticker = setInterval(function () {
			if (p.state === 1) drawPlayer();
		}, 250);

		homeEl.hidden = true;
		videoEl.hidden = false;
		drawPlayer();
		tellPhone();
	}

	function closeVideo() {
		if (!player) return;
		clearInterval(player.starter);
		clearInterval(player.ticker);
		clearTimeout(player.expandTimer);
		clearTimeout(player.listenTimer);
		player.frame.src = 'about:blank';
		player = null;
		videoEl.hidden = true;
		videoEl.innerHTML = '';
		homeEl.hidden = false;
		// The grid was hidden, so put the highlighted card back on screen.
		if (focus) setFocus(focus);
		loadImagesNear();
		tellPhone();
	}

	function togglePlay() {
		if (!player) return;
		sendCommand(player.state === 1 || player.state === 3 ? 'pauseVideo' : 'playVideo');
	}

	function seek(seconds) {
		var p = player;
		if (!p) return;
		var to = position() + seconds;
		if (p.duration) to = Math.min(to, p.duration - 1);
		to = Math.max(0, to);
		sendCommand('seekTo', [to, true]);
		p.time = to;
		p.at = Date.now();
		revealTime();
		tellPhone();
	}

	// ---------- Phones (src/lib/tv-remote.svelte.ts and TvPhone.svelte) ----------

	// A phone linked with a code can play videos here. The TV keeps one question
	// open with the server, which answers when a phone wants something. A TV that
	// was never linked asks nothing.
	var TV_API = 'https://hirtfamily.net/play-on-tv.php';
	var CODE_LASTS_MS = 9 * 60 * 1000;
	var RETRY_MS = 5000;
	var MAX_RETRY_MS = 60000;
	var phoneEl = document.getElementById('phone');
	var phoneTimer = null;
	var upNext = []; // videos
	var question = null; // the open request, or the wait before the next one
	var obeyed = [];
	var connected = false; // a phone plays its videos here now

	function tvKey(create) {
		try {
			var key = localStorage.getItem('tvKey');
			if (!key && create) {
				key = '';
				var bytes = window.crypto.getRandomValues(new Uint8Array(16));
				for (var i = 0; i < bytes.length; i++) key += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
				localStorage.setItem('tvKey', key);
			}
			return key;
		} catch (e) {
			return null;
		}
	}

	function post(request, done, fail) {
		var xhr = new XMLHttpRequest();
		request.tv = tvKey();
		xhr.open('POST', TV_API);
		xhr.setRequestHeader('Content-Type', 'application/json');
		xhr.onload = function () {
			var answer = null;
			try {
				answer = JSON.parse(xhr.responseText);
			} catch (e) {
				// Handled as a failure.
			}
			if (xhr.status === 200 && answer) done(answer);
			else fail();
		};
		xhr.onerror = fail;
		xhr.send(JSON.stringify(request));
		return xhr;
	}

	function listen(got, retry) {
		if (document.hidden || !tvKey()) {
			question = null;
			return;
		}
		var mine = { xhr: null, timer: null };
		question = mine;
		mine.xhr = post(
			{ action: 'tv-wait', got: got, connected: connected },
			function (answer) {
				if (question !== mine) return;
				connected = !!answer.connected;
				document.getElementById('connected').hidden = !connected;
				document.body.classList.toggle('connected', connected);
				answer.commands.forEach(function (command) {
					if (obeyed.indexOf(command.id) >= 0) return;
					obeyed = obeyed.slice(-50).concat(command.id);
					obey(command);
				});
				listen(
					answer.commands.map(function (c) {
						return c.id;
					}),
					RETRY_MS
				);
			},
			function () {
				if (question !== mine) return;
				mine.timer = setTimeout(function () {
					listen([], Math.min(retry * 2, MAX_RETRY_MS));
				}, retry);
			}
		);
	}

	function startListening() {
		if (question) return;
		listen([], RETRY_MS);
		tellPhone();
	}

	function stopListening() {
		var old = question;
		question = null;
		if (!old) return;
		clearTimeout(old.timer);
		old.xhr.abort();
	}

	function findVideo(id) {
		return allVideos.filter(function (v) {
			return v.id === id;
		})[0];
	}

	function show(video) {
		if (!video) return;
		closePhone();
		if (player && player.video === video) {
			seek(-1e9);
			sendCommand('playVideo');
		} else openVideo(video);
	}

	function obey(command) {
		if (command.do === 'linked') phoneLinked();
		else if (command.do === 'play') show(findVideo(command.videoId));
		else if (command.do === 'queue') {
			var video = findVideo(command.videoId);
			if (video && player && player.state !== 0) upNext.push(video);
			else show(video);
			tellPhone();
		} else if (command.do === 'next') show(upNext.shift());
		else if (command.do === 'pause') sendCommand('pauseVideo');
		else if (command.do === 'resume') sendCommand('playVideo');
		else if (command.do === 'skip') seek(command.by || 0);
		else if (command.do === 'seek' && player) seek(command.to - position());
	}

	// Tell what is on whenever that changes, a moment later so that several
	// changes at once are told as one.
	var tellTimer = null;
	function tellPhone() {
		if (player && player.state === 0 && upNext.length) {
			var next = upNext.shift();
			setTimeout(function () {
				show(next);
			}, 0);
			return;
		}
		if (!question) return;
		clearTimeout(tellTimer);
		tellTimer = setTimeout(function () {
			var names = { 0: 'ended', 1: 'playing', 2: 'paused' };
			var state = player && {
				videoId: player.video.id,
				title: player.video.title,
				is: names[player.state] || 'loading',
				time: position(),
				duration: player.duration,
				queued: upNext.length
			};
			post({ action: 'tv-state', state: state }, function () {}, function () {});
		}, 100);
	}

	function openPhone() {
		phoneEl.innerHTML = '';
		var box = el('div', 'phone-box');
		box.appendChild(el('h2', '', 'Play from your phone'));
		box.appendChild(el('p', '', 'On your phone, open a video in the gallery, tap the TV button and type this code:'));
		var codeEl = el('p', 'phone-code', '\u00b7\u00b7\u00b7 \u00b7\u00b7\u00b7');
		box.appendChild(codeEl);
		box.appendChild(el('p', 'phone-note', 'Once for each phone. Press Back to close.'));
		phoneEl.appendChild(box);
		phoneEl.hidden = false;
		var getCode = function () {
			if (!tvKey(true)) {
				codeEl.textContent = 'This TV can\u2019t remember a phone.';
				return;
			}
			post(
				{ action: 'tv-code' },
				function (answer) {
					if (phoneEl.hidden) return;
					codeEl.className = 'phone-code';
					codeEl.textContent = answer.code.slice(0, 3) + ' ' + answer.code.slice(3);
					startListening();
				},
				function () {
					codeEl.className = '';
					codeEl.textContent = 'Could not get a code. Try again later.';
				}
			);
		};
		getCode();
		clearInterval(phoneTimer);
		phoneTimer = setInterval(getCode, CODE_LASTS_MS);
	}

	function phoneLinked() {
		if (phoneEl.hidden) return;
		clearInterval(phoneTimer);
		phoneEl.querySelector('.phone-box').innerHTML = '<h2>Your phone is linked</h2><p class="phone-note">Press Back to close.</p>';
	}

	function closePhone() {
		clearInterval(phoneTimer);
		phoneEl.hidden = true;
	}

	document.addEventListener('visibilitychange', function () {
		if (document.hidden) stopListening();
		else if (tvKey()) startListening();
	});

	// ---------- Remote ----------

	function exitApp() {
		try {
			window.tizen.application.getCurrentApplication().exit();
		} catch (e) {
			// Not in the Samsung app (a computer browser): nothing to leave.
		}
	}

	function registerMediaKeys() {
		var input = window.tizen && window.tizen.tvinputdevice;
		if (!input) return;
		['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind'].forEach(
			function (name) {
				try {
					input.registerKey(name);
				} catch (e) {
					// This TV has no such key.
				}
			}
		);
	}

	document.addEventListener(
		'keydown',
		function (e) {
			var code = e.keyCode;
			var handled = true;
			if (document.activeElement === searchInput) {
				// The keyboard's own keys type; Done searches, Back or Cancel closes.
				if (code === KEY.ENTER || code === KEY.DONE) search(searchInput.value);
				else if (code === KEY.BACK || code === KEY.ESCAPE || code === KEY.CANCEL) closeSearch();
				else return;
				e.preventDefault();
				return;
			}
			if (!phoneEl.hidden) {
				closePhone();
				e.preventDefault();
				return;
			}
			if (player) {
				if (code === KEY.LEFT || code === KEY.REWIND) seek(-SEEK_S);
				else if (code === KEY.RIGHT || code === KEY.FAST_FORWARD) seek(SEEK_S);
				else if (code === KEY.ENTER || code === KEY.SPACE || code === KEY.PLAY_PAUSE) togglePlay();
				else if (code === KEY.PLAY) sendCommand('playVideo');
				else if (code === KEY.PAUSE) sendCommand('pauseVideo');
				else if (code === KEY.UP || code === KEY.DOWN) revealTime();
				else if (code === KEY.BACK || code === KEY.ESCAPE || code === KEY.BACKSPACE || code === KEY.STOP) {
					upNext = [];
					closeVideo();
				} else handled = false;
			} else {
				if (code === KEY.LEFT) moveHome('left');
				else if (code === KEY.RIGHT) moveHome('right');
				else if (code === KEY.UP) moveHome('up');
				else if (code === KEY.DOWN) moveHome('down');
				else if (code === KEY.ENTER) enterHome();
				else if (code === KEY.BACK && query) search('');
				else if (code === KEY.BACK) exitApp();
				else handled = false;
			}
			if (handled) e.preventDefault();
		},
		true
	);

	// If the player takes focus, the remote's keys go to YouTube: take it back.
	window.addEventListener('blur', function () {
		setTimeout(function () {
			if (document.activeElement && document.activeElement.tagName === 'IFRAME') {
				document.activeElement.blur();
				document.body.focus();
			}
		}, 0);
	});

	scrollEl.addEventListener('scroll', function () {
		updateCurrentYear();
		loadImagesNear();
	});

	// ---------- Start ----------

	function showError(text) {
		messageEl.textContent = text;
		messageEl.className = 'message error';
	}

	function getJSON(url, done, fail) {
		var xhr = new XMLHttpRequest();
		xhr.open('GET', url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now());
		xhr.onload = function () {
			if (xhr.status !== 200) return fail('HTTP ' + xhr.status);
			try {
				done(JSON.parse(xhr.responseText));
			} catch (e) {
				fail(String(e));
			}
		};
		xhr.onerror = function () {
			fail('network error');
		};
		xhr.send();
	}

	// This page sits in each site's folder (/<site>/samsung-tv/).
	var siteBase = location.pathname.replace(/\/samsung-tv\/.*$/, '');

	// The site's name. Its own manifest has it, so no list of sites is needed.
	getJSON(
		siteBase + '/manifest.webmanifest',
		function (manifest) {
			var name = manifest.name || 'Videos';
			document.getElementById('site-name').textContent = name;
			document.title = name;
		},
		function () {
			document.getElementById('site-name').textContent = 'Videos';
		}
	);

	try {
		if (localStorage.getItem(viewKey()) === 'date') view = 'date';
	} catch (e) {
		// Start by collection.
	}

	registerMediaKeys();
	document.body.focus();
	getJSON(
		siteBase + '/videos.json',
		function (videos) {
			allVideos = videos;
			renderHome();
			loadImagesNear();
			if (tvKey()) startListening();
		},
		function (why) {
			showError('Could not load the videos (' + why + ').');
		}
	);
})();
