// Inspect deterrent (all pages). This only discourages casual use of the browser's developer
// tools; it cannot prevent it (the browser menu or a saved copy still work). Real protection
// is server-side: sign-in, role-scoped lead filtering and the secret-protected Sheet sync.
(() => {
  const editable = el => !!(el && el.closest && el.closest('input, textarea, select, [contenteditable="true"]'));
  // Right-click menu (keeps it inside form fields so paste/spell-check still work).
  document.addEventListener('contextmenu', e => { if (!editable(e.target)) e.preventDefault(); });
  // Developer-tools and view-source shortcuts.
  document.addEventListener('keydown', e => {
    const k = (e.key || '').toLowerCase(), mod = e.ctrlKey || e.metaKey;
    const blocked =
      e.key === 'F12' ||
      (mod && e.shiftKey && ['i', 'j', 'c', 'k'].includes(k)) ||   // Ctrl/Cmd+Shift+I/J/C/K
      (e.metaKey && e.altKey && ['i', 'j', 'c', 'u'].includes(k)) || // Cmd+Option+I/J/C/U (Mac)
      (mod && !e.shiftKey && k === 'u');                            // View source
    if (blocked) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  // Discourage dragging images/QR out of the page (not inside form fields).
  document.addEventListener('dragstart', e => { if (e.target && e.target.tagName === 'IMG') e.preventDefault(); });
})();
