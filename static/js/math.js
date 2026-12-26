/* Render LaTeX written as \( ... \) (inline) and $$ ... $$ (display) with KaTeX. */
(function () {
    function render() {
        if (!window.renderMathInElement) return;
        renderMathInElement(document.body, {
            delimiters: [
                { left: '$$', right: '$$', display: true },
                { left: '\\(', right: '\\)', display: false }
            ],
            ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
            throwOnError: false
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
    else render();
})();
