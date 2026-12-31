// חלק משותף לדף הנבחנים, לתצוגת המקרן ולפאנל הניהול של חידון הסניף:
// בקשות לשרת עם הגבלת זמן, שעון מסונכרן לשעון השרת, וקוד QR שנוצר במחשב עצמו.
(function () {
    var best = null;

    // כל תשובה מהשרת נושאת את שעת השרת. ההפרש מחושב לפי אמצע זמן הבקשה,
    // והדגימה עם זמן ההליכה-חזרה הקצר ביותר היא המדויקת ביותר, ולכן היא שנשמרת.
    // אם דגימה חדשה סותרת את הקודמת מעבר לטווח הטעות, שעון המכשיר הוזז ומתחילים מחדש.
    function sample(sentAt, gotAt, serverNow) {
        if (typeof serverNow !== 'number' || !isFinite(serverNow)) return;
        var rtt = gotAt - sentAt;
        if (rtt < 0 || rtt > 15000) return;
        var offset = serverNow - (sentAt + gotAt) / 2;
        var jumped = best && Math.abs(offset - best.offset) > (rtt + best.rtt) / 2 + 400;
        if (!best || jumped || rtt <= best.rtt) best = { offset: offset, rtt: rtt };
    }

    function now() {
        return Date.now() + (best ? best.offset : 0);
    }

    function url(action, data, callback) {
        var target = new URL(CONFIG.api.url);
        target.searchParams.append('action', action);
        if (callback) target.searchParams.append('callback', callback);
        if (data) target.searchParams.append('data', encodeURIComponent(JSON.stringify(data)));
        target.searchParams.append('nc', Date.now() + '' + Math.floor(Math.random() * 1000));
        return target.toString();
    }

    function viaFetch(action, data, timeout) {
        var controller = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, timeout) : null;
        var sentAt = Date.now();
        return fetch(url(action, data), {
            method: 'GET',
            credentials: 'omit',
            cache: 'no-store',
            signal: controller ? controller.signal : undefined
        }).then(function (response) {
            return response.text();
        }).then(function (text) {
            var gotAt = Date.now();
            var trimmed = String(text || '').trim();
            if (!trimmed || trimmed.charAt(0) === '<') throw new Error('bad response');
            var json = JSON.parse(trimmed);
            sample(sentAt, gotAt, json && (json.now || (json.state && json.state.now)));
            return json;
        }).finally(function () {
            if (timer) clearTimeout(timer);
        });
    }

    function viaScript(action, data, timeout) {
        return new Promise(function (resolve, reject) {
            var callback = 'shabbatCb' + Date.now() + Math.floor(Math.random() * 100000);
            var script = document.createElement('script');
            var sentAt = Date.now();
            var timer = setTimeout(fail, timeout);
            function cleanup() {
                clearTimeout(timer);
                window[callback] = function () {};
                if (script.parentNode) script.parentNode.removeChild(script);
            }
            function fail() {
                cleanup();
                reject(new Error('no response'));
            }
            window[callback] = function (json) {
                var gotAt = Date.now();
                cleanup();
                sample(sentAt, gotAt, json && (json.now || (json.state && json.state.now)));
                resolve(json);
            };
            script.onerror = fail;
            script.src = url(action, data, callback);
            document.head.appendChild(script);
        });
    }

    function request(action, data, timeout) {
        timeout = timeout || 12000;
        return viaFetch(action, data, timeout).catch(function () {
            return viaScript(action, data, timeout);
        });
    }

    // זמן שנותר, מעוגל כלפי מעלה: מציג 0:01 עד הרגע האחרון ו-0:00 רק כשהזמן באמת נגמר.
    function clock(ms) {
        var total = Math.max(0, Math.ceil(ms / 1000));
        var hours = Math.floor(total / 3600);
        var minutes = Math.floor((total % 3600) / 60);
        var seconds = total % 60;
        var tail = (seconds < 10 ? '0' : '') + seconds;
        if (hours) return hours + ':' + (minutes < 10 ? '0' : '') + minutes + ':' + tail;
        return minutes + ':' + tail;
    }

    function phase(state, at) {
        if (!state || !state.live) return 'free';
        if (!state.startAt) return 'lobby';
        if (at < state.startAt) return 'countdown';
        if (at < state.endAt) return 'running';
        return 'ended';
    }

    function qrMarkup(text, size) {
        if (typeof qrcode === 'function') {
            try {
                var code = qrcode(0, 'M');
                code.addData(text);
                code.make();
                return code.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
            } catch (error) {}
        }
        return '<img src="https://api.qrserver.com/v1/create-qr-code/?margin=0&size=' + size + 'x' + size + '&data=' + encodeURIComponent(text) + '" alt="">';
    }

    window.BQ = {
        request: request,
        sample: sample,
        now: now,
        clock: clock,
        phase: phase,
        qrMarkup: qrMarkup,
        synced: function () { return !!best; },
        precision: function () { return best ? Math.round(best.rtt / 2) : null; }
    };
})();
