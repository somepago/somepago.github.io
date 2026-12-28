/* Pause / Play for animated GIF figures.
   Pausing draws the GIF's current frame onto a <canvas> laid over the image, so the
   visible frame freezes. Playing hides the canvas and shows the live GIF again. */
(function () {
    function setup(fig) {
        var img = fig.querySelector('.anim-stage img');
        var canvas = fig.querySelector('.anim-stage canvas.anim-freeze');
        var btn = fig.querySelector('.anim-toggle');
        if (!img || !canvas || !btn) return;
        var label = btn.querySelector('.anim-toggle-label');
        var state = fig.querySelector('.anim-state-text');
        var name = fig.getAttribute('data-anim') || 'animation';

        function sizeCanvas() {
            var w = img.clientWidth, h = img.clientHeight;
            var dpr = window.devicePixelRatio || 1;
            var nw = img.naturalWidth || w, nh = img.naturalHeight || h;
            // Keep the frozen frame sharp: back the canvas with the GIF's native pixels.
            canvas.width = Math.max(1, Math.round(Math.min(nw, w * dpr * 2)));
            canvas.height = Math.max(1, Math.round(canvas.width * (nh / nw)));
            canvas.style.width = w + 'px';
            canvas.style.height = h + 'px';
        }

        function pause() {
            sizeCanvas();
            var ctx = canvas.getContext('2d');
            try {
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            } catch (e) {
                return;
            }
            canvas.hidden = false;
            fig.classList.add('is-paused');
            btn.setAttribute('aria-pressed', 'true');
            btn.setAttribute('aria-label', 'Play ' + name + ' animation');
            if (label) label.textContent = 'Play animation';
            if (state) state.textContent = 'Paused';
        }

        function play() {
            canvas.hidden = true;
            fig.classList.remove('is-paused');
            btn.setAttribute('aria-pressed', 'false');
            btn.setAttribute('aria-label', 'Pause ' + name + ' animation');
            if (label) label.textContent = 'Pause animation';
            if (state) state.textContent = 'Playing';
        }

        btn.addEventListener('click', function () {
            if (btn.getAttribute('aria-pressed') === 'true') play();
            else pause();
        });

        window.addEventListener('resize', function () {
            if (btn.getAttribute('aria-pressed') === 'true') sizeCanvas();
        });
    }

    function init() {
        document.querySelectorAll('figure.figure-anim').forEach(setup);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
