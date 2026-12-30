/* global Zotero, Wordbook */
// Interface translations. The keys are the Russian texts (the original language of the interface);
// Wordbook.t(key, [args]) returns the text in the language chosen in Settings → Wordbook → «Язык интерфейса»
// (English by default). "{0}", "{1}" in a text are replaced by args. A missing translation falls back to English, then to the key.
// The tables are in i18n-data.js: key -> [en, zh, de, fr, es, pt]  (Russian is the key itself).

Object.assign(Wordbook, {
  UI_LANGS: ["en", "zh", "de", "fr", "es", "pt", "ru"],
  _I18N_INDEX: { en: 0, zh: 1, de: 2, fr: 3, es: 4, pt: 5 },

  uiLang() {
    let v = "en";
    try {
      v = String(this.getPref("uiLang") || "en");
    } catch (e) {
      // the pref is not available yet
    }
    return this.UI_LANGS.includes(v) ? v : "en";
  },

  t(key, args) {
    let out = key;
    const lang = this.uiLang();
    if (lang !== "ru") {
      const row = this._TR && this._TR[key];
      const i = this._I18N_INDEX[lang];
      out = (row && (row[i] || row[0])) || key;
    }
    if (args) out = out.replace(/\{(\d+)\}/g, (m, n) => (args[n] === undefined ? m : String(args[n])));
    return out;
  },

  // Translates the static texts of an XUL/XHTML document (labels, values, placeholders, titles and text nodes).
  // The original (Russian) text is remembered on the node, so the language can be switched back and forth.
  translateDOM(root) {
    const doc = root.ownerDocument || root;
    const CY = /[А-Яа-яё]/;
    const norm = (s) => String(s).replace(/\s+/g, " ").trim();
    for (const el of root.querySelectorAll("*")) {
      if (el.closest("[data-wb-native]")) continue; // language names in their own languages
      for (const a of ["label", "value", "placeholder", "title"]) {
        if (!el.hasAttribute(a)) continue;
        const stored = el.getAttribute("data-wb-" + a);
        const key = stored !== null ? stored : norm(el.getAttribute(a));
        if (!CY.test(key)) continue;
        el.setAttribute("data-wb-" + a, key);
        el.setAttribute(a, this.t(key));
      }
    }
    const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    for (const n of nodes) {
      if (n.parentNode && (/^(script|style)$/i.test(n.parentNode.localName || "") || n.parentNode.closest?.("[data-wb-native]"))) continue;
      const key = n._wbKey || norm(n.nodeValue);
      if (!CY.test(key)) continue;
      n._wbKey = key;
      n.nodeValue = this.t(key);
    }
  },
});
