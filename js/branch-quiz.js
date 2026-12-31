(function () {
    var code = (new URLSearchParams(location.search).get('c') || '').trim().toUpperCase();
    var STORE = 'branch-quiz:' + code;
    var VIEWS = ['bq-loading', 'bq-message', 'bq-intro', 'bq-lobby', 'bq-quiz', 'bq-sending', 'bq-done'];

    var quiz = null;            // מצב החידון האחרון שהגיע מהשרת
    var questions = null;       // השאלות, בסדר המקורי שלהן
    var questionsVersion = '';
    var run = null;             // הנבחן וההתקדמות שלו, נשמר בטלפון
    var view = '';
    var lastPhase = '';
    var editing = false;
    var joining = false;
    var pollTimer = null;
    var polling = false;
    var pollFails = 0;
    var sending = false;
    var sendTries = 0;
    var sendTimer = null;
    var wakeLock = null;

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

    function show(id) {
        if (view === id) return;
        view = id;
        VIEWS.forEach(function (name) {
            $(name).hidden = name !== id;
        });
        $('bq-timer').hidden = id !== 'bq-quiz';
        if (id !== 'bq-quiz') $('bq-confirm').hidden = true;
        window.scrollTo(0, 0);
    }

    function message(icon, title, text, retry) {
        $('bq-message-icon').textContent = icon;
        $('bq-message-title').textContent = title;
        $('bq-message-text').textContent = text;
        $('bq-message-retry').hidden = !retry;
        show('bq-message');
    }

    function saveRun() {
        try {
            if (run) localStorage.setItem(STORE, JSON.stringify(run));
            else localStorage.removeItem(STORE);
        } catch (error) {}
    }

    function loadRun() {
        try {
            var saved = JSON.parse(localStorage.getItem(STORE) || 'null');
            if (saved && typeof saved === 'object' && saved.name && saved.phone) return saved;
        } catch (error) {}
        return null;
    }

    function newToken() {
        var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
        var bytes = window.crypto && crypto.getRandomValues ? crypto.getRandomValues(new Uint8Array(20)) : null;
        var out = '';
        for (var i = 0; i < 20; i++) {
            out += chars.charAt((bytes ? bytes[i] : Math.floor(Math.random() * 256)) % chars.length);
        }
        return out;
    }

    function phase() {
        return BQ.phase(quiz, BQ.now());
    }

    function durationText(seconds) {
        if (seconds % 60 === 0) {
            var minutes = seconds / 60;
            return minutes === 1 ? 'דקה אחת' : minutes + ' דקות';
        }
        return BQ.clock(seconds * 1000) + ' דקות';
    }

    function applyState(state) {
        if (!state || typeof state.live !== 'boolean') return;
        quiz = {
            name: state.name || 'חידון סניף',
            branch: state.branch || '',
            open: !!state.open,
            live: state.live,
            duration: Number(state.duration) || 300,
            shuffle: !!state.shuffle,
            startAt: Number(state.startAt) || 0,
            endAt: Number(state.endAt) || 0,
            round: Number(state.round) || 1,
            count: Number(state.count) || 0,
            qv: state.qv || ''
        };
        if (Array.isArray(state.questions)) {
            questions = state.questions;
            questionsVersion = quiz.qv;
        } else if (questions && questionsVersion !== quiz.qv) {
            questions = null;
            questionsVersion = '';
        }
        // במבחן חי בלי שעת התחלה השאלות עוד יכולות להשתנות, ולכן לא מחזיקים אותן בטלפון.
        if (quiz.live && !quiz.startAt) {
            questions = null;
            questionsVersion = '';
        }
        $('bq-title').textContent = quiz.name;
        $('bq-branch').textContent = quiz.branch;
        document.title = quiz.name + ' · אור ישראלי';
    }

    function load() {
        view = '';
        $('bq-loading-text').textContent = 'טוענים את החידון…';
        show('bq-loading');
        if (!code) {
            message('link_off', 'הקישור לא שלם', 'כדאי לבקש מהמדריך לשלוח שוב את הקישור לחידון.');
            return;
        }
        BQ.request('getBranchQuiz', { code: code }, 12000).then(function (result) {
            if (!result || result.error === 'not-found') {
                message('link_off', 'החידון לא נמצא', 'כדאי לבדוק שהקישור נכון, או לבקש מהמדריך קישור חדש.');
                return;
            }
            if (result.success === false) throw new Error(result.error || 'load failed');
            applyState(result);
            run = loadRun();
            lastPhase = phase();
            route();
            schedulePoll();
        }).catch(function () {
            message('wifi_off', 'לא הצלחנו לטעון', 'נראה שיש בעיה בחיבור לאינטרנט. כדאי לנסות שוב.', true);
        });
    }

    // מחליט איזה מסך להציג לפי מצב החידון, השעון המסונכרן ומה שהנבחן כבר עשה.
    function route() {
        if (!quiz) return;
        if (quiz.live) routeLive();
        else routeFree();
        paintClocks();
    }

    function routeFree() {
        if (run && run.finishedAt) {
            showSending();
            return;
        }
        if (!quiz.open || !questions) {
            message('lock', 'החידון סגור כרגע', 'החידון ייפתח כשהמדריך יפעיל אותו. אפשר לרענן את הדף בעוד רגע.', true);
            return;
        }
        if (run && run.started) {
            if (view !== 'bq-quiz') showQuiz();
            return;
        }
        if (view !== 'bq-intro') showIntro();
    }

    function routeLive() {
        // המנהל איפס את המבחן לסבב חדש: חוזרים להמתנה עם אותם פרטים.
        if (run && run.round !== quiz.round) {
            clearTimeout(sendTimer);
            sendTimer = null;
            run = { token: run.token || newToken(), name: run.name, branch: run.branch || '', phone: run.phone, round: quiz.round, joined: false, rejoin: true };
            saveRun();
        }
        if (run && run.submitted) {
            showDone();
            return;
        }
        if (run && run.finishedAt) {
            showSending();
            return;
        }
        var p = phase();
        if (!run || !run.joined) {
            if (run && run.rejoin && quiz.open && p !== 'ended') {
                $('bq-loading-text').textContent = 'מחברים אותך למבחן…';
                show('bq-loading');
                join({ token: run.token, name: run.name, branch: run.branch, phone: run.phone }, true);
                return;
            }
            if (p === 'ended') {
                message('timer_off', 'המבחן הסתיים', 'זמן המבחן עבר, ואי אפשר להצטרף אליו עכשיו.');
                return;
            }
            if (!quiz.open) {
                message('lock', 'המבחן סגור כרגע', 'הכניסה תיפתח כשהמנהל יפעיל את המבחן.', true);
                return;
            }
            if (view !== 'bq-intro') showIntro();
            return;
        }
        if (p === 'lobby' || p === 'countdown') {
            if (run.started) {
                // ההתחלה נדחתה או בוטלה אחרי שהטלפון כבר פתח את המבחן.
                run.started = false;
                run.order = null;
                run.answers = null;
                run.pos = 0;
                saveRun();
            }
            if (editing) return;
            if (view !== 'bq-lobby') showLobby();
            return;
        }
        editing = false;
        if (p === 'running') {
            if (!questions) {
                $('bq-loading-text').textContent = 'טוענים את השאלות…';
                show('bq-loading');
                pollSoon(1200);
                return;
            }
            if (view !== 'bq-quiz') showQuiz();
            return;
        }
        if (run.started) {
            timeUp();
            return;
        }
        message('timer_off', 'המבחן הסתיים', 'זמן המבחן עבר לפני שהתחלת לענות.');
    }

    function showIntro(blank) {
        var live = quiz.live;
        $('bq-intro-kicker').textContent = live ? 'ברוכים הבאים למבחן' : 'חידון מיוחד לסניף';
        $('bq-intro-title').textContent = quiz.name;
        $('bq-intro-count').textContent = quiz.count + ' שאלות אמריקאיות';
        $('bq-intro-time').textContent = live
            ? 'משך המבחן: ' + durationText(quiz.duration) + '. בשוויון בציון, מי שהגיש מהר יותר מנצח'
            : 'הזמן נמדד, ובשוויון בציון הזריז מנצח';
        $('bq-intro-sync').hidden = !live;
        $('bq-branch-field').hidden = !live;
        $('bq-intro-go-text').textContent = live ? 'כניסה למבחן' : 'מתחילים';
        if (blank) {
            $('bq-name').value = '';
            $('bq-phone').value = '';
        } else {
            var known = run;
            if (!known) {
                try {
                    var saved = JSON.parse(localStorage.getItem('userDetails') || 'null');
                    if (saved) known = { name: saved.userName, phone: saved.phone, branch: saved.branch };
                } catch (error) {}
            }
            if (known && !$('bq-name').value) $('bq-name').value = known.name || '';
            if (known && !$('bq-phone').value) $('bq-phone').value = String(known.phone || '').replace(/\D/g, '');
            if (known && live && !$('bq-branch-input').value) $('bq-branch-input').value = known.branch || '';
        }
        $('bq-intro-error').hidden = true;
        show('bq-intro');
    }

    function introError(text, field) {
        var error = $('bq-intro-error');
        error.textContent = text;
        error.hidden = false;
        if (field) $(field).focus();
    }

    function begin(event) {
        event.preventDefault();
        if (!quiz || joining) return;
        var name = $('bq-name').value.replace(/\s+/g, ' ').trim();
        var branch = $('bq-branch-input').value.replace(/\s+/g, ' ').trim();
        var phone = $('bq-phone').value.replace(/\D/g, '');
        if (name.length < 2) {
            introError('צריך לכתוב שם מלא.', 'bq-name');
            return;
        }
        if (quiz.live && branch.length < 2) {
            introError('צריך לכתוב את שם הסניף.', 'bq-branch-input');
            return;
        }
        if (!/^05\d{8}$/.test(phone)) {
            introError('מספר הטלפון צריך להיות 10 ספרות ולהתחיל ב-05.', 'bq-phone');
            return;
        }
        $('bq-intro-error').hidden = true;
        try {
            localStorage.setItem('userDetails', JSON.stringify({ userName: name, phone: phone, branch: quiz.live ? branch : quiz.branch }));
        } catch (err) {}
        keepAwake();
        if (quiz.live) {
            join({ token: run && run.token || newToken(), name: name, branch: branch, phone: phone }, false);
            return;
        }
        run = { token: newToken(), name: name, phone: phone, started: true, startedAt: Date.now() };
        startProgress();
        saveRun();
        showQuiz();
    }

    function join(details, silent) {
        if (joining) return;
        joining = true;
        var button = $('bq-intro-go');
        button.disabled = true;
        BQ.request('joinBranchQuiz', {
            code: code,
            token: details.token,
            userName: details.name,
            branch: details.branch,
            phone: details.phone
        }, 12000).then(function (result) {
            joining = false;
            button.disabled = false;
            if (result && result.state) applyState(result.state);
            var error = result && result.error;
            if (result && result.success) {
                run = { token: details.token, name: details.name, branch: details.branch, phone: details.phone, round: quiz.round, joined: true };
                editing = false;
            } else if (error === 'already-submitted') {
                run = { token: details.token, name: details.name, branch: details.branch, phone: details.phone, round: quiz.round, joined: true, submitted: true };
            } else if (error === 'ended' || error === 'closed' || error === 'not-found' || error === 'not-live') {
                run = null;
            } else {
                // פרטים שהשרת לא קיבל: מציגים את הטופס עם ההסבר.
                if (run && run.rejoin) run = null;
                saveRun();
                view = '';
                showIntro();
                introError(error || 'ההרשמה לא נקלטה. כדאי לנסות שוב.');
                return;
            }
            saveRun();
            lastPhase = phase();
            route();
            pollSoon(3000);
        }).catch(function () {
            joining = false;
            button.disabled = false;
            if (!silent) introError('אין חיבור לשרת כרגע. כדאי לנסות שוב.');
        });
    }

    function showLobby() {
        $('bq-lobby-who').textContent = run.name + ' · ' + run.branch;
        $('bq-lobby-count').textContent = quiz.count + ' שאלות אמריקאיות';
        $('bq-lobby-time').textContent = 'משך המבחן: ' + durationText(quiz.duration);
        show('bq-lobby');
        keepAwake();
    }

    // סדר השאלות של הנבחן. הערבוב נקבע לפי המזהה שלו, כך שרענון הדף לא משנה את הסדר.
    function seedFrom(text) {
        var hash = 2166136261;
        for (var i = 0; i < text.length; i++) {
            hash ^= text.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        return hash >>> 0;
    }

    function seededRandom(seed) {
        return function () {
            seed = (seed + 0x6D2B79F5) | 0;
            var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function startProgress() {
        var order = questions.map(function (q, index) { return index; });
        if (quiz.shuffle) {
            var random = seededRandom(seedFrom(run.token + ':' + (run.round || 0)));
            for (var i = order.length - 1; i > 0; i--) {
                var j = Math.floor(random() * (i + 1));
                var tmp = order[i];
                order[i] = order[j];
                order[j] = tmp;
            }
        }
        run.order = order;
        run.answers = order.map(function () { return null; });
        run.pos = 0;
    }

    function progressValid() {
        return Array.isArray(run.order) && Array.isArray(run.answers) &&
            run.order.length === questions.length && run.answers.length === questions.length;
    }

    function showQuiz() {
        if (!run.started || !progressValid()) {
            run.started = true;
            if (!quiz.live && !run.startedAt) run.startedAt = Date.now();
            startProgress();
            saveRun();
            // כל הטלפונים מתחילים באותו רגע, ולכן הבדיקה הראשונה מול השרת מפוזרת על כמה שניות.
            if (quiz.live) pollSoon(2000 + Math.random() * 6000);
        }
        show('bq-quiz');
        keepAwake();
        paintQuestion();
        paintClocks();
    }

    function elapsedSeconds() {
        return run && run.startedAt ? Math.max(0, Math.round((Date.now() - run.startedAt) / 1000)) : 0;
    }

    function paintQuestion() {
        var original = run.order[run.pos];
        var q = questions[original];
        var total = questions.length;
        var picked = run.answers[original];
        var answered = run.answers.filter(function (answer) { return answer !== null; }).length;
        $('bq-progress-fill').style.width = Math.round(answered / total * 100) + '%';
        $('bq-progress-text').textContent = 'שאלה ' + (run.pos + 1) + ' מתוך ' + total + ' · ענית על ' + answered;
        $('bq-question').innerHTML = '<p class="bq-question__n">שאלה ' + (run.pos + 1) + '</p><h2>' + escapeHtml(q.question) + '</h2>' +
            '<div class="bq-options" role="radiogroup">' + q.options.map(function (option, i) {
                var on = picked === i;
                return '<button type="button" class="bq-option' + (on ? ' is-on' : '') + '" role="radio" aria-checked="' + on + '" data-option="' + i + '"><span class="bq-option__mark" aria-hidden="true">' + String.fromCharCode(1488 + i) + '</span><span>' + escapeHtml(option) + '</span></button>';
            }).join('') + '</div>';
        $('bq-dots').innerHTML = run.order.map(function (index, i) {
            return '<button type="button" class="bq-dot' + (run.answers[index] !== null ? ' is-done' : '') + (i === run.pos ? ' is-on' : '') + '" data-go="' + i + '" aria-label="שאלה ' + (i + 1) + '"></button>';
        }).join('');
        var last = run.pos === total - 1;
        $('bq-prev').disabled = run.pos === 0;
        $('bq-next').hidden = last;
        $('bq-submit').hidden = !last && answered < total;
        var card = $('bq-question');
        card.classList.remove('is-enter');
        void card.offsetWidth;
        card.classList.add('is-enter');
    }

    function timeIsOver() {
        return quiz.live && BQ.now() >= quiz.endAt;
    }

    function go(position) {
        if (!run || view !== 'bq-quiz') return;
        run.pos = Math.max(0, Math.min(questions.length - 1, position));
        saveRun();
        paintQuestion();
    }

    function choose(i) {
        if (!run || view !== 'bq-quiz') return;
        if (timeIsOver()) {
            timeUp();
            return;
        }
        run.answers[run.order[run.pos]] = i;
        saveRun();
        paintQuestion();
        if (navigator.vibrate) navigator.vibrate(12);
        var next = run.pos + 1;
        if (next < questions.length) {
            var at = run.pos;
            setTimeout(function () {
                if (run && view === 'bq-quiz' && run.pos === at) go(next);
            }, 320);
        }
    }

    function confirmSubmit() {
        var missing = run.answers.filter(function (answer) { return answer === null; }).length;
        $('bq-confirm-text').textContent = missing
            ? (missing === 1 ? 'נשארה שאלה אחת בלי תשובה' : 'נשארו ' + missing + ' שאלות בלי תשובה') + '. להגיש בכל זאת?'
            : 'להגיש את החידון? אחרי ההגשה אי אפשר לשנות תשובות.';
        $('bq-confirm').hidden = false;
    }

    function submit() {
        $('bq-confirm').hidden = true;
        if (!run || run.finishedAt) return;
        if (quiz.live) {
            run.finishedAt = Math.round(Math.min(BQ.now(), quiz.endAt));
            run.auto = false;
        } else {
            run.finishedAt = Date.now();
            run.seconds = elapsedSeconds();
        }
        saveRun();
        showSending();
    }

    // הזמן נגמר: התשובות ננעלות ברגע הסיום ונשלחות כמות שהן. השליחה עצמה מפוזרת
    // על כמה שניות, כדי שכל הטלפונים לא יפנו לשרת באותה שנייה.
    function timeUp() {
        if (!run || run.submitted) return;
        if (!run.finishedAt) {
            run.finishedAt = quiz.endAt;
            run.auto = true;
            saveRun();
            sendTries = 0;
            clearTimeout(sendTimer);
            sendTimer = setTimeout(send, Math.random() * 10000);
        }
        showSending();
    }

    function showSending() {
        var auto = !!(run && run.auto);
        $('bq-sending-title').textContent = auto ? 'הזמן תם!' : 'שולחים את התשובות…';
        if (view !== 'bq-sending') {
            $('bq-sending-text').textContent = auto ? 'התשובות שלך נשמרו ונשלחות עכשיו. לא לסגור את הדף.' : 'עוד רגע. לא לסגור את הדף.';
            $('bq-sending-retry').hidden = true;
        }
        show('bq-sending');
        if (!sending && !sendTimer) sendTimer = setTimeout(send, 50);
    }

    function send() {
        sendTimer = null;
        if (sending || !run || run.submitted || !run.finishedAt) return;
        sending = true;
        sendTries++;
        var payload = {
            code: code,
            token: run.token,
            userName: run.name,
            phone: run.phone,
            a: (run.answers || []).map(function (answer) { return answer === null || answer === undefined ? -1 : answer; }).join(',')
        };
        if (quiz.live) {
            payload.branch = run.branch;
            payload.round = run.round;
            payload.finishedAt = Math.round(run.finishedAt);
            if (run.auto) payload.auto = 1;
        } else {
            payload.seconds = run.seconds || 0;
        }
        BQ.request('submitBranchQuiz', payload, 15000).then(function (result) {
            sending = false;
            if (result && result.success) {
                finish();
                return;
            }
            if (result && result.state) applyState(result.state);
            var error = result && result.error;
            if (error === 'extended' || error === 'not-started' || error === 'round') {
                // נוסף זמן, או שהמבחן נדחה או אופס: ההגשה מבוטלת וחוזרים למצב הנכון.
                delete run.finishedAt;
                delete run.auto;
                saveRun();
                sendTries = 0;
                lastPhase = phase();
                route();
                pollSoon(3000);
                return;
            }
            if (error === 'closed' || error === 'not-found') {
                run = null;
                saveRun();
                message('lock', 'החידון נסגר', 'המדריך סגר את החידון לפני שההגשה נקלטה.');
                return;
            }
            retrySend();
        }).catch(function () {
            sending = false;
            retrySend();
        });
    }

    function retrySend() {
        if (!run || !run.finishedAt) return;
        $('bq-sending-text').textContent = 'השליחה עוד לא הצליחה. התשובות שמורות בטלפון ואנחנו מנסים שוב (ניסיון ' + (sendTries + 1) + ').';
        $('bq-sending-retry').hidden = sendTries < 2;
        clearTimeout(sendTimer);
        sendTimer = setTimeout(send, Math.min(10000, 1500 * sendTries) + Math.random() * 1500);
    }

    function finish() {
        if (quiz.live) {
            run.submitted = true;
            delete run.answers;
            delete run.order;
            saveRun();
        }
        showDone();
        if (!quiz.live) {
            run = null;
            saveRun();
        }
    }

    function showDone() {
        if (view === 'bq-done') return;
        $('bq-done-text').textContent = 'תודה ' + (run ? run.name : '') + '! ' + (quiz.live ? 'התוצאות יוכרזו בהמשך.' : 'התוצאות יוכרזו בסניף.');
        $('bq-again').hidden = quiz.live;
        show('bq-done');
        releaseAwake();
    }

    function paintTimer() {
        var timer = $('bq-timer');
        if (timer.hidden) return;
        var label = timer.querySelector('b');
        if (!quiz.live) {
            var total = elapsedSeconds();
            label.textContent = Math.floor(total / 60) + ':' + (total % 60 < 10 ? '0' : '') + total % 60;
            return;
        }
        var left = quiz.endAt - BQ.now();
        label.textContent = BQ.clock(left);
        timer.classList.add('is-live');
        timer.classList.toggle('is-warn', left <= 60000 && left > 30000);
        timer.classList.toggle('is-danger', left <= 30000);
        timer.classList.toggle('is-final', left <= 10000);
    }

    function paintClocks() {
        if (!quiz) return;
        paintTimer();
        if (!quiz.live) return;
        var now = BQ.now();
        if (view === 'bq-lobby') {
            var counting = quiz.startAt > 0;
            var left = quiz.startAt - now;
            $('bq-wait-label').textContent = counting ? 'המבחן מתחיל בעוד' : 'ממתינים לפתיחת המבחן';
            $('bq-wait-clock').hidden = !counting;
            $('bq-wait-dots').hidden = counting;
            $('bq-wait').classList.toggle('is-counting', counting);
            $('bq-wait').classList.toggle('is-final', counting && left <= 10000);
            if (counting) $('bq-wait-clock').textContent = left <= 10000 ? String(Math.max(0, Math.ceil(left / 1000))) : BQ.clock(left);
        }
        if (view === 'bq-intro') {
            var running = phase() === 'running';
            $('bq-intro-running').hidden = !running;
            if (running) $('bq-intro-running').textContent = 'המבחן כבר התחיל. נותרו ' + BQ.clock(quiz.endAt - now) + ', ואפשר עדיין להצטרף.';
        }
    }

    function paintNet() {
        var offline = !!quiz && quiz.live && view !== 'bq-done' && (pollFails >= 2 || navigator.onLine === false);
        $('bq-net').hidden = !offline;
    }

    function tick() {
        if (!quiz) return;
        paintClocks();
        paintNet();
        if (!quiz.live) return;
        var p = phase();
        if (p !== lastPhase) {
            lastPhase = p;
            route();
        } else if (view === 'bq-quiz' && timeIsOver()) {
            timeUp();
        }
        // ברגעי ההתחלה והסיום לא מחכים לפעימה הבאה אלא מתזמנים בדיוק לרגע עצמו.
        var edge = p === 'countdown' ? quiz.startAt - BQ.now() : p === 'running' ? quiz.endAt - BQ.now() : 0;
        if (edge > 0 && edge < 400) setTimeout(tick, edge + 2);
    }

    // תדירות התשאול לפי המצב. בזמן ההמתנה כל טלפון בודק כל כחמש שניות,
    // ולכן כל שינוי שנכנס לתוקף עשר שניות קדימה מגיע לכולם לפני שהוא קורה.
    function pollDelay() {
        var p = phase();
        var base = 15000;
        if (view === 'bq-done' || view === 'bq-message') base = 15000;
        else if (view === 'bq-sending') base = 12000;
        else if (view === 'bq-intro') base = 8000;
        else if (p === 'lobby') base = 5000;
        else if (p === 'countdown') base = !questions && quiz.startAt - BQ.now() <= 20000 ? 2000 : 5000;
        else if (p === 'running') base = questions ? 10000 : 1500;
        return base * (0.85 + Math.random() * 0.3);
    }

    function schedulePoll() {
        clearTimeout(pollTimer);
        if (!quiz || !quiz.live) return;
        pollTimer = setTimeout(poll, pollDelay());
    }

    function pollSoon(delay) {
        if (!quiz || !quiz.live) return;
        clearTimeout(pollTimer);
        pollTimer = setTimeout(poll, delay);
    }

    function poll() {
        if (polling || !quiz || !quiz.live) return;
        polling = true;
        BQ.request('getBranchQuiz', { code: code, have: questionsVersion }, 9000).then(function (result) {
            if (!result || result.success !== true) throw new Error('poll failed');
            pollFails = 0;
            applyState(result);
            lastPhase = phase();
        }).catch(function () {
            pollFails++;
        }).then(function () {
            polling = false;
            schedulePoll();
            route();
            paintNet();
        });
    }

    // מונע מהמסך להיכבות בזמן ההמתנה והמבחן, בדפדפנים שתומכים בזה.
    function keepAwake() {
        if (!navigator.wakeLock || wakeLock || document.visibilityState !== 'visible') return;
        navigator.wakeLock.request('screen').then(function (lock) {
            wakeLock = lock;
            lock.addEventListener('release', function () { wakeLock = null; });
        }).catch(function () {});
    }

    function releaseAwake() {
        if (wakeLock) wakeLock.release().catch(function () {});
        wakeLock = null;
    }

    function loadBranches() {
        if (typeof fetchFromAPI !== 'function') return;
        fetchFromAPI('getBranches').then(function (result) {
            var names = result && Array.isArray(result.data) ? result.data : [];
            var seen = {};
            $('bq-branches').innerHTML = names.filter(function (name) {
                var key = String(name || '').trim();
                if (!key || seen[key]) return false;
                seen[key] = true;
                return true;
            }).map(function (name) {
                return '<option value="' + escapeHtml(String(name).trim()) + '">';
            }).join('');
        }).catch(function () {});
    }

    document.addEventListener('DOMContentLoaded', function () {
        $('bq-intro').addEventListener('submit', begin);
        $('bq-phone').addEventListener('input', function (event) {
            event.target.value = event.target.value.replace(/\D/g, '').slice(0, 10);
        });
        $('bq-question').addEventListener('click', function (event) {
            var option = event.target.closest('[data-option]');
            if (option) choose(Number(option.getAttribute('data-option')));
        });
        $('bq-dots').addEventListener('click', function (event) {
            var dot = event.target.closest('[data-go]');
            if (dot) go(Number(dot.getAttribute('data-go')));
        });
        $('bq-prev').addEventListener('click', function () { go(run.pos - 1); });
        $('bq-next').addEventListener('click', function () { go(run.pos + 1); });
        $('bq-submit').addEventListener('click', confirmSubmit);
        $('bq-confirm-cancel').addEventListener('click', function () { $('bq-confirm').hidden = true; });
        $('bq-confirm-ok').addEventListener('click', submit);
        $('bq-message-retry').addEventListener('click', load);
        $('bq-again').addEventListener('click', function () { showIntro(true); });
        $('bq-lobby-edit').addEventListener('click', function () {
            editing = true;
            showIntro();
        });
        $('bq-sending-retry').addEventListener('click', function () {
            clearTimeout(sendTimer);
            send();
        });
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState !== 'visible') return;
            tick();
            pollSoon(150);
            if (view === 'bq-lobby' || view === 'bq-quiz') keepAwake();
        });
        window.addEventListener('online', function () {
            pollSoon(150);
            if (view === 'bq-sending' && !sending) {
                clearTimeout(sendTimer);
                send();
            }
        });
        setInterval(tick, 250);
        loadBranches();
        load();
    });
})();
