// תצוגת המקרן של המבחן החי: קוד כניסה, שמות המחוברים, שעון עד ההתחלה,
// שעון עד הסיום ושמות המגישים. בלי ציונים ובלי טלפונים.
(function () {
    var params = new URLSearchParams(location.search);
    var code = (params.get('c') || '').trim().toUpperCase();
    var key = (params.get('k') || '').trim();
    var RING = 2 * Math.PI * 90;

    var state = null;
    var joined = [];
    var done = [];
    var shownPhase = '';
    var halted = false;
    var polling = false;
    var fails = 0;
    var listMode = '';
    var listKeys = [];
    var lastCount = -1;
    var lastTotal = -1;
    var flashTimer = null;
    var idleTimer = null;

    function $(id) {
        return document.getElementById(id);
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function cover(text, loading) {
        $('ps-cover-text').textContent = text;
        $('ps-cover-spinner').hidden = !loading;
        $('ps-cover').classList.remove('is-off');
    }

    function pollDelay() {
        if (!state) return 3000;
        var now = BQ.now();
        var phase = BQ.phase(state, now);
        if (phase === 'free') return 6000;
        if (phase === 'ended') return now - state.endAt < 120000 ? 3000 : 10000;
        return 3000;
    }

    function poll() {
        if (polling || halted) return;
        polling = true;
        BQ.request('getBranchQuizScreen', { code: code, key: key }, 9000).then(function (result) {
            if (result && (result.error === 'forbidden' || result.error === 'not-found')) {
                halted = true;
                cover(result.error === 'forbidden'
                    ? 'הקישור לתצוגת המקרן לא תקין. פותחים אותו מחדש מפאנל הניהול, בכפתור "תצוגת מקרן".'
                    : 'המבחן לא נמצא. פותחים את התצוגה מחדש מפאנל הניהול.', false);
                return;
            }
            if (!result || result.success !== true) throw new Error('poll failed');
            fails = 0;
            state = result;
            joined = Array.isArray(result.joined) ? result.joined : [];
            done = Array.isArray(result.done) ? result.done : [];
            $('ps-cover').classList.add('is-off');
            render();
        }).catch(function () {
            fails++;
        }).then(function () {
            polling = false;
            $('ps-net').classList.toggle('is-on', fails >= 2);
            if (!halted) setTimeout(poll, pollDelay());
        });
    }

    function flash(title, text, duration) {
        var box = $('ps-go');
        clearTimeout(flashTimer);
        $('ps-go-title').textContent = title;
        $('ps-go-text').textContent = text;
        box.classList.remove('is-leaving');
        box.hidden = false;
        flashTimer = setTimeout(function () {
            box.classList.add('is-leaving');
            flashTimer = setTimeout(function () { box.hidden = true; }, 700);
        }, duration);
    }

    // מתאים את גודל השמות לכמות, ואם הם עדיין גולשים מהלוח מצופף עוד.
    function fitNames() {
        var box = $('ps-names');
        var count = listKeys.length;
        var density = count <= 10 ? 1 : count <= 21 ? 2 : count <= 33 ? 3 : count <= 52 ? 4 : count <= 75 ? 5 : count <= 108 ? 6 : 7;
        box.dataset.density = density;
        while (density < 7 && box.scrollHeight > box.clientHeight + 2) {
            density++;
            box.dataset.density = density;
        }
    }

    function paintNames(list, mode) {
        var box = $('ps-names');
        var keys = list.map(function (item) { return item[0] + '\u0001' + item[1]; });
        var grows = mode === listMode && keys.length >= listKeys.length && listKeys.every(function (known, i) { return known === keys[i]; });
        if (!grows) {
            box.innerHTML = '';
            listKeys = [];
        }
        var fresh = list.slice(listKeys.length);
        var animate = grows && fresh.length <= 12;
        fresh.forEach(function (item, i) {
            var li = document.createElement('li');
            li.innerHTML = '<b>' + escapeHtml(item[0]) + '</b>' + (item[1] ? '<small>' + escapeHtml(item[1]) + '</small>' : '');
            if (animate) {
                li.className = 'is-new';
                li.style.animationDelay = (i * 90) + 'ms';
            }
            box.appendChild(li);
        });
        box.dataset.mode = mode;
        listKeys = keys;
        listMode = mode;
        fitNames();
    }

    function render() {
        var phase = BQ.phase(state, BQ.now());
        var previous = shownPhase;
        shownPhase = phase;
        document.body.dataset.phase = phase;
        $('ps-title').textContent = state.name || '';
        document.title = (state.name || 'מבחן') + ' · תצוגת מקרן';
        $('ps-pill-text').textContent = {
            free: 'החידון פתוח',
            lobby: 'ההרשמה פתוחה · המבחן ייפתח בקרוב',
            countdown: 'מתחילים מיד',
            running: 'המבחן בעיצומו',
            ended: 'המבחן הסתיים'
        }[phase];

        var submitted = phase === 'running' || phase === 'ended' || phase === 'free';
        var list = submitted ? done : joined;
        var total = Math.max(joined.length, done.length);
        $('ps-board-title').textContent = submitted ? 'הגישו את המבחן' : 'מחוברים וממתינים למבחן';
        $('ps-board-of').textContent = submitted && state.live && total ? 'מתוך ' + total : 'נבחנים';
        $('ps-empty').textContent = list.length ? '' : (submitted
            ? 'כאן יופיעו שמות המגישים, לפי סדר ההגשה'
            : 'סורקים את הקוד ומצטרפים. השמות יופיעו כאן');
        var counter = $('ps-board-count');
        if (list.length !== lastTotal) {
            counter.textContent = list.length;
            if (lastTotal >= 0 && list.length > lastTotal) {
                counter.classList.remove('is-bump');
                void counter.offsetWidth;
                counter.classList.add('is-bump');
            }
            lastTotal = list.length;
        }
        paintNames(list, submitted ? 'done' : 'joined');
        $('ps-wish').textContent = phase === 'ended' ? 'תודה לכל המשתתפים' : 'בהצלחה מרובה!';

        if (previous === 'countdown' && phase === 'running') flash('המבחן נפתח!', 'בהצלחה מרובה', 5000);
        if (previous === 'running' && phase === 'ended') flash('הזמן תם!', 'המבחן הסתיים', 4500);
        paintClock();
    }

    function paintClock() {
        if (!state) return;
        var now = BQ.now();
        var phase = BQ.phase(state, now);
        if (phase !== shownPhase) {
            lastTotal = -1;
            render();
            return;
        }
        var body = document.body;
        var urgency = 'calm';
        var counting = false;
        if (phase === 'countdown') {
            var until = state.startAt - now;
            $('ps-clock-label').textContent = 'המבחן מתחיל בעוד';
            $('ps-clock-time').textContent = BQ.clock(until);
            $('ps-clock-sub').textContent = '';
            if (until <= 10000) {
                counting = true;
                var n = Math.max(1, Math.ceil(until / 1000));
                if (n !== lastCount) {
                    lastCount = n;
                    var digit = $('ps-count-n');
                    digit.textContent = n;
                    digit.classList.remove('is-tick');
                    void digit.offsetWidth;
                    digit.classList.add('is-tick');
                }
            }
        } else if (phase === 'running') {
            var length = Math.max(1, state.endAt - state.startAt);
            var left = Math.max(0, state.endAt - now);
            $('ps-clock-label').textContent = 'הזמן שנותר';
            $('ps-clock-time').textContent = BQ.clock(left);
            $('ps-clock-sub').textContent = 'מתוך ' + BQ.clock(length);
            $('ps-ring-bar').style.strokeDashoffset = RING * (1 - Math.min(1, left / length));
            body.dataset.long = left >= 3600000 ? 'true' : 'false';
            // לקראת הסוף השעון עובר לכתום, אחר כך לאדום, ובעשר השניות האחרונות פועם.
            if (left <= 10000) urgency = 'final';
            else if (left <= Math.min(30000, length * 0.15)) urgency = 'danger';
            else if (left <= Math.min(60000, length * 0.3)) urgency = 'warn';
        } else if (phase === 'ended') {
            $('ps-clock-label').textContent = '';
            $('ps-clock-time').textContent = 'הזמן תם';
            $('ps-clock-sub').textContent = '';
            $('ps-ring-bar').style.strokeDashoffset = RING;
        }
        if (!counting) lastCount = -1;
        $('ps-count').hidden = !counting;
        body.dataset.urgency = urgency;
    }

    function toggleFull() {
        if (document.fullscreenElement) {
            if (document.exitFullscreen) document.exitFullscreen();
        } else if (document.documentElement.requestFullscreen) {
            document.documentElement.requestFullscreen().catch(function () {});
        }
    }

    function wake() {
        document.body.classList.add('is-active');
        clearTimeout(idleTimer);
        idleTimer = setTimeout(function () { document.body.classList.remove('is-active'); }, 3000);
    }

    document.addEventListener('DOMContentLoaded', function () {
        $('ps-ring-bar').style.strokeDasharray = RING;
        $('ps-full').addEventListener('click', toggleFull);
        document.addEventListener('fullscreenchange', function () {
            $('ps-full').textContent = document.fullscreenElement ? 'יציאה ממסך מלא' : 'מסך מלא';
        });
        document.addEventListener('mousemove', wake);
        document.addEventListener('keydown', function (event) {
            if (event.key === 'f' || event.key === 'F' || event.key === 'כ') toggleFull();
        });
        window.addEventListener('resize', fitNames);
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') paintClock();
        });
        wake();

        if (!code || !key) {
            cover('הקישור לתצוגת המקרן לא שלם. פותחים אותו מפאנל הניהול, בכפתור "תצוגת מקרן".', false);
            return;
        }
        var joinUrl = new URL('branch-quiz.html?c=' + encodeURIComponent(code), location.href).href;
        $('ps-qr').innerHTML = BQ.qrMarkup(joinUrl, 800);
        $('ps-url').textContent = joinUrl.replace(/^https?:\/\//, '');
        cover('טוענים את התצוגה…', true);
        setInterval(paintClock, 100);
        poll();
    });
})();
