/* Pause / Play + scrubber for animated GIF figures.
   The GIF is decoded into individual frames (browser ImageDecoder when available,
   otherwise a small built-in GIF89a/LZW decoder). Frames are drawn onto the
   <canvas> laid over the image, so playback can be paused on the exact frame,
   resumed from it, and scrubbed with the range slider. If decoding fails, the
   original canvas frame-freeze behaviour on the live GIF is kept.
   Day / night: an animation <img> may carry data-light-src and data-dark-src.
   The frames are decoded from the source matching prefers-color-scheme, and
   when the scheme changes while the page is open the matching GIF is decoded
   and swapped in, keeping the current frame index and play/pause state. */
(function () {
    'use strict';

    /* ---------- GIF fallback decoder ---------- */
    function lzwDecode(minCodeSize, data, expected) {
        var clear = 1 << minCodeSize, end = clear + 1;
        var codeSize = minCodeSize + 1, dict, next;
        function reset() {
            dict = new Array(clear);
            for (var i = 0; i < clear; i++) dict[i] = [i];
            next = end + 1;
            codeSize = minCodeSize + 1;
        }
        reset();
        var out = new Uint8Array(expected > 0 ? expected : 4096);
        var o = 0, bitPos = 0, prev = null;
        var totalBits = data.length * 8;
        function push(arr) {
            if (o + arr.length > out.length) {
                var bigger = new Uint8Array(Math.max(out.length * 2, o + arr.length));
                bigger.set(out);
                out = bigger;
            }
            for (var k = 0; k < arr.length; k++) out[o++] = arr[k];
        }
        while (bitPos + codeSize <= totalBits) {
            var code = 0;
            for (var b = 0; b < codeSize; b++) {
                var bit = (data[bitPos >> 3] >> (bitPos & 7)) & 1;
                code |= bit << b;
                bitPos++;
            }
            if (code === clear) { reset(); prev = null; continue; }
            if (code === end) break;
            var entry;
            if (code < next && dict[code]) {
                entry = dict[code];
                if (prev) {
                    dict[next++] = prev.concat(entry[0]);
                    if (next === (1 << codeSize) && codeSize < 12) codeSize++;
                }
            } else if (prev) {
                entry = prev.concat(prev[0]);
                dict[next++] = entry;
                if (next === (1 << codeSize) && codeSize < 12) codeSize++;
            } else {
                break;
            }
            push(entry);
            prev = entry;
            if (expected > 0 && o >= expected) break;
        }
        return out.subarray(0, o);
    }

    function deinterlace(idx, w, h) {
        var out = new Uint8Array(idx.length);
        var starts = [0, 4, 2, 1], steps = [8, 8, 4, 2], row = 0;
        for (var p = 0; p < 4; p++) {
            for (var y = starts[p]; y < h; y += steps[p]) {
                out.set(idx.subarray(row * w, row * w + w), y * w);
                row++;
            }
        }
        return out;
    }

    function decodeGifJS(buf) {
        var d = new Uint8Array(buf), p = 0;
        var sig = String.fromCharCode(d[0], d[1], d[2], d[3], d[4], d[5]);
        if (sig !== 'GIF87a' && sig !== 'GIF89a') throw new Error('not a GIF');
        p = 6;
        var width = d[p] | (d[p + 1] << 8), height = d[p + 2] | (d[p + 3] << 8);
        var packed = d[p + 4];
        p += 7;
        function readTable(n) {
            var t = d.subarray(p, p + n * 3);
            p += n * 3;
            return t;
        }
        var gct = (packed & 0x80) ? readTable(2 << (packed & 7)) : null;
        function subBlocks() {
            var parts = [], len = 0;
            while (d[p] !== 0) { parts.push(d.subarray(p + 1, p + 1 + d[p])); len += d[p]; p += d[p] + 1; }
            p++;
            var all = new Uint8Array(len), o = 0;
            parts.forEach(function (s) { all.set(s, o); o += s.length; });
            return all;
        }
        var frames = [], gce = null;
        while (p < d.length) {
            var b = d[p++];
            if (b === 0x3B) break;
            if (b === 0x21) {
                var label = d[p++];
                if (label === 0xF9) {
                    var size = d[p];
                    var f = d[p + 1];
                    gce = {
                        disposal: (f >> 2) & 7,
                        transparent: (f & 1) ? d[p + 4] : -1,
                        delay: (d[p + 2] | (d[p + 3] << 8)) * 10
                    };
                    p += size + 2;
                } else {
                    subBlocks();
                }
                continue;
            }
            if (b !== 0x2C) continue;
            var left = d[p] | (d[p + 1] << 8), top = d[p + 2] | (d[p + 3] << 8);
            var w = d[p + 4] | (d[p + 5] << 8), h = d[p + 6] | (d[p + 7] << 8);
            var ip = d[p + 8];
            p += 9;
            var lct = (ip & 0x80) ? readTable(2 << (ip & 7)) : gct;
            var minCode = d[p++];
            var data = subBlocks();
            var idx = lzwDecode(minCode, data, w * h);
            if (ip & 0x40) idx = deinterlace(idx, w, h);
            frames.push({
                left: left, top: top, w: w, h: h, idx: idx, table: lct,
                disposal: gce ? gce.disposal : 0,
                transparent: gce ? gce.transparent : -1,
                delay: gce ? gce.delay : 100
            });
            gce = null;
        }
        // Composite frames onto the logical screen, honouring disposal methods.
        var screen = new Uint8ClampedArray(width * height * 4);
        var result = [];
        var prevDisposal = 0, saved = null, prevRect = null;
        frames.forEach(function (fr) {
            if (prevRect) {
                if (prevDisposal === 2) {
                    for (var y = prevRect.top; y < prevRect.top + prevRect.h; y++) {
                        for (var x = prevRect.left; x < prevRect.left + prevRect.w; x++) {
                            if (x < width && y < height) screen[(y * width + x) * 4 + 3] = 0;
                        }
                    }
                } else if (prevDisposal === 3 && saved) {
                    screen.set(saved);
                }
            }
            if (fr.disposal === 3) saved = screen.slice();
            for (var yy = 0; yy < fr.h; yy++) {
                for (var xx = 0; xx < fr.w; xx++) {
                    var ci = fr.idx[yy * fr.w + xx];
                    if (ci === fr.transparent || !fr.table) continue;
                    var X = fr.left + xx, Y = fr.top + yy;
                    if (X >= width || Y >= height) continue;
                    var o = (Y * width + X) * 4;
                    screen[o] = fr.table[ci * 3];
                    screen[o + 1] = fr.table[ci * 3 + 1];
                    screen[o + 2] = fr.table[ci * 3 + 2];
                    screen[o + 3] = 255;
                }
            }
            var c = document.createElement('canvas');
            c.width = width; c.height = height;
            c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(screen), width, height), 0, 0);
            result.push({ image: c, delay: fr.delay });
            prevDisposal = fr.disposal;
            prevRect = fr;
        });
        return result;
    }

    async function decodeGifNative(buf) {
        var dec = new ImageDecoder({ data: buf, type: 'image/gif' });
        await dec.tracks.ready;
        var track = dec.tracks.selectedTrack;
        var n = track ? track.frameCount : 1;
        var frames = [];
        for (var i = 0; i < n; i++) {
            var r = await dec.decode({ frameIndex: i, completeFramesOnly: true });
            var vf = r.image;
            var c = document.createElement('canvas');
            c.width = vf.displayWidth; c.height = vf.displayHeight;
            c.getContext('2d').drawImage(vf, 0, 0);
            var dur = vf.duration ? vf.duration / 1000 : 100;
            vf.close();
            frames.push({ image: c, delay: dur });
        }
        dec.close();
        return frames;
    }

    async function decodeGif(url) {
        var res = await fetch(url);
        if (!res.ok) throw new Error('fetch ' + res.status);
        var buf = await res.arrayBuffer();
        if (typeof ImageDecoder !== 'undefined') {
            try {
                var f = await decodeGifNative(buf);
                if (f.length) return f;
            } catch (e) { /* fall through to JS decoder */ }
        }
        return decodeGifJS(buf);
    }

    function normDelay(ms) { return (!ms || ms < 20) ? 100 : ms; }

    var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    function prefersDark() { return !!(darkQuery && darkQuery.matches); }
    function themedSrc(img) {
        var dark = img.getAttribute('data-dark-src');
        var light = img.getAttribute('data-light-src');
        if (prefersDark() && dark) return dark;
        if (!prefersDark() && light) return light;
        return img.currentSrc || img.getAttribute('src') || img.src;
    }
    var themeListeners = [];
    function onThemeChange() {
        themeListeners.forEach(function (fn) { fn(); });
    }
    if (darkQuery) {
        if (darkQuery.addEventListener) darkQuery.addEventListener('change', onThemeChange);
        else if (darkQuery.addListener) darkQuery.addListener(onThemeChange);
    }

    /* ---------- Per-figure controller ---------- */
    function setup(fig) {
        var img = fig.querySelector('.anim-stage img');
        var canvas = fig.querySelector('.anim-stage canvas.anim-freeze');
        var btn = fig.querySelector('.anim-toggle');
        var scrub = fig.querySelector('.anim-scrub');
        if (!img || !canvas || !btn) return;
        var label = btn.querySelector('.anim-toggle-label');
        var name = fig.getAttribute('data-anim') || 'animation';
        var ctx = canvas.getContext('2d');

        var frames = null, cum = [], total = 0;
        var index = 0, playing = true, elapsed = 0, lastTs = 0, raf = 0;
        var scrubbing = false, resumeAfterScrub = false;
        var loadedSrc = null, loadSeq = 0, started = false, failed = false;

        function sizeCanvas() {
            var w = img.clientWidth, h = img.clientHeight;
            var dpr = window.devicePixelRatio || 1;
            var nw = frames ? frames[0].image.width : (img.naturalWidth || w);
            var nh = frames ? frames[0].image.height : (img.naturalHeight || h);
            canvas.width = Math.max(1, Math.round(Math.min(nw, w * dpr * 2)));
            canvas.height = Math.max(1, Math.round(canvas.width * (nh / nw)));
            canvas.style.width = w + 'px';
            canvas.style.height = h + 'px';
        }

        function setButton(isPlaying) {
            btn.setAttribute('aria-pressed', isPlaying ? 'false' : 'true');
            btn.setAttribute('aria-label', (isPlaying ? 'Pause ' : 'Play ') + name + ' animation');
            if (label) label.textContent = isPlaying ? 'Pause' : 'Play';
            fig.classList.toggle('is-paused', !isPlaying);
        }

        function updateScrub() {
            if (!scrub || !frames) return;
            var t = cum[index] + Math.min(elapsed, normDelay(frames[index].delay));
            var v = total ? t / total : 0;
            if (!scrubbing) scrub.value = String(Math.round(v * 1000));
            scrub.style.setProperty('--p', (v * 100).toFixed(2) + '%');
        }

        function draw() {
            if (!frames) return;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(frames[index].image, 0, 0, canvas.width, canvas.height);
            updateScrub();
        }

        function tick(ts) {
            raf = 0;
            if (!playing || !frames) return;
            if (!lastTs) lastTs = ts;
            elapsed += ts - lastTs;
            lastTs = ts;
            var guard = 0;
            while (elapsed >= normDelay(frames[index].delay) && guard++ < frames.length * 2) {
                elapsed -= normDelay(frames[index].delay);
                index = (index + 1) % frames.length;
            }
            draw();
            raf = requestAnimationFrame(tick);
        }

        function startLoop() {
            if (raf) cancelAnimationFrame(raf);
            lastTs = 0;
            raf = requestAnimationFrame(tick);
        }

        function pause() {
            if (!frames) return legacyPause();
            playing = false;
            if (raf) cancelAnimationFrame(raf);
            raf = 0;
            setButton(false);
            draw();
        }

        function play() {
            if (!frames) return legacyPlay();
            playing = true;
            setButton(true);
            startLoop();
        }

        function seekTime(t) {
            var i = 0;
            while (i < frames.length - 1 && cum[i + 1] <= t) i++;
            index = i;
            elapsed = Math.max(0, t - cum[i]);
            draw();
        }

        /* Legacy fallback: freeze the live GIF on a canvas. */
        function legacyPause() {
            sizeCanvas();
            try { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); } catch (e) { return; }
            canvas.hidden = false;
            playing = false;
            setButton(false);
        }
        function legacyPlay() {
            canvas.hidden = true;
            playing = true;
            setButton(true);
        }

        btn.addEventListener('click', function () {
            if (playing) pause(); else play();
        });

        if (scrub) {
            scrub.addEventListener('pointerdown', function () {
                if (!frames) return;
                scrubbing = true;
                resumeAfterScrub = playing;
                if (playing) { playing = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
            });
            scrub.addEventListener('input', function () {
                if (!frames) return;
                if (!scrubbing) { resumeAfterScrub = playing; playing = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
                seekTime((Number(scrub.value) / 1000) * total);
                setButton(false);
            });
            var endScrub = function () {
                if (!frames || !scrubbing) return;
                scrubbing = false;
                if (resumeAfterScrub) play();
                else { setButton(false); updateScrub(); }
            };
            scrub.addEventListener('pointerup', endScrub);
            scrub.addEventListener('pointercancel', endScrub);
            scrub.addEventListener('change', endScrub);
        }

        window.addEventListener('resize', function () {
            if (!frames) { if (!playing) sizeCanvas(); return; }
            sizeCanvas();
            draw();
        });

        function setFrames(f) {
            frames = f;
            cum = [];
            total = 0;
            f.forEach(function (fr) { cum.push(total); total += normDelay(fr.delay); });
        }

        function begin() {
            started = true;
            var seq = ++loadSeq;
            var url = themedSrc(img);
            decodeGif(url).then(function (f) {
                if (seq !== loadSeq) return;
                if (!f || f.length < 2) throw new Error('single frame');
                setFrames(f);
                loadedSrc = url;
                fig.setAttribute('data-anim-src', url);
                var ready = function () {
                    sizeCanvas();
                    canvas.hidden = false;
                    if (scrub) scrub.disabled = false;
                    fig.classList.add('anim-decoded');
                    draw();
                    if (playing) startLoop();
                };
                if (img.complete && img.clientWidth) ready();
                else img.addEventListener('load', ready, { once: true });
            }).catch(function () {
                if (seq !== loadSeq) return;
                frames = null;
                failed = true;
                if (scrub) scrub.hidden = true;
            });
        }

        /* Day / night switch: decode the matching GIF and swap it in, keeping
           the current frame index, position within that frame, and play/pause. */
        function swapTheme() {
            if (!started) return; /* begin() will pick the current theme */
            var url = themedSrc(img);
            if (frames && url === loadedSrc) { loadSeq++; return; } /* also cancels a pending swap to the other theme */
            if (!frames && failed) {
                /* Live-GIF fallback: the <picture> source swaps the <img> itself;
                   refresh a frozen canvas once the new image has loaded. */
                if (!playing && !canvas.hidden) {
                    var refresh = function () { if (!playing) legacyPause(); };
                    if (img.complete) setTimeout(refresh, 0);
                    img.addEventListener('load', refresh, { once: true });
                }
                return;
            }
            if (!frames) return; /* initial decode still running; handled below */
            var seq = ++loadSeq;
            decodeGif(url).then(function (f) {
                if (seq !== loadSeq) return;
                if (!f || f.length < 2) throw new Error('single frame');
                setFrames(f);
                loadedSrc = url;
                if (index >= frames.length) index = frames.length - 1;
                if (elapsed >= normDelay(frames[index].delay)) elapsed = 0;
                fig.setAttribute('data-anim-src', url);
                sizeCanvas();
                draw();
                if (playing && !raf) startLoop();
            }).catch(function () { /* keep showing the current frames */ });
        }
        themeListeners.push(function () {
            if (started && !frames && !failed) {
                /* Theme changed while the first decode was in flight: if it
                   loaded the other theme, swap once it lands. */
                var waitSeq = loadSeq;
                var check = function () {
                    if (frames && loadedSrc !== themedSrc(img)) swapTheme();
                    else if (!frames && !failed && loadSeq === waitSeq) setTimeout(check, 50);
                };
                setTimeout(check, 50);
                return;
            }
            swapTheme();
        });
        if (img.loading === 'lazy' && 'IntersectionObserver' in window) {
            var io = new IntersectionObserver(function (entries) {
                if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); begin(); }
            }, { rootMargin: '600px 0px' });
            io.observe(fig);
        } else {
            begin();
        }
    }

    function init() {
        document.querySelectorAll('figure.figure-anim').forEach(setup);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
