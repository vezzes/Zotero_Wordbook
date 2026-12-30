/* global Zotero, Services, Wordbook:true */
// Core: the global Wordbook object, settings, utilities, a simple event bus.
// The other modules (Store, Translator, Highlighter, Reader, Anki, UI) append
// themselves to this object from their own files (see the list in bootstrap.js).

Wordbook = {
  id: null,
  version: null,
  rootURI: null,
  _listeners: {},

  async init({ id, version, rootURI }) {
    Object.assign(this, { id, version, rootURI });
    await this.Store.init(); // 1. data
    this._firstRun();
    await this.Dict.init(); //   the dictionary loaded by the user (StarDict)
    await this.Packs.init(); //  offline dictionary packs downloaded by the user
    Zotero.Wordbook = this; //   access from the settings pane
    // The interface language: relabel the menu and tell the open windows
    this._langObservers = [
      Zotero.Prefs.registerObserver("wordbook.uiLang", () => {
        this.UI.relabel();
        this.emit("ui-lang-changed");
      }),
    ];
    // The languages can also be changed in the settings pane (not only with setLang): reload the pack and redraw
    this._langObservers.push(...["wordbook.sourceLang", "wordbook.targetLang"].map((k) =>
      Zotero.Prefs.registerObserver(k, () => {
        this.Packs.prepare();
        this.emit("words-changed");
      })
    ));
    this.Highlighter.init(); // 2. highlighting (builds a regex from the dictionary)
    this.Reader.init(); //      3. subscription to the Zotero reader
  },

  // First start after a fresh install: the interface is English; the translation pair follows the Zotero
  // language (book language: English, or German when Zotero itself is in English). An existing installation
  // (it already has words) keeps its settings, and its interface stays Russian.
  _firstRun() {
    try {
      const has = (k) => Services.prefs.prefHasUserValue("extensions.zotero.wordbook." + k);
      const fresh = this.Store.all().length === 0;
      if (!has("uiLang") && !fresh) this.setPref("uiLang", "ru");
      if (!fresh || has("sourceLang") || has("targetLang") || has("firstRunDone")) return;
      const loc = String(Zotero.locale || "en").toLowerCase().slice(0, 2);
      const dst = this.LANGS[loc] ? loc : "en";
      this.setPref("targetLang", dst);
      this.setPref("sourceLang", dst === "en" ? "de" : "en");
      this.setPref("firstRunDone", true);
    } catch (e) {
      this.log("firstRun: " + e);
    }
  },

  shutdown() {
    for (const o of this._langObservers || []) Zotero.Prefs.unregisterObserver(o);
    delete Zotero.Wordbook;
    this.Reader.shutdown();
    this.Highlighter.shutdown();
    this.Packs.shutdown();
    this.Store.shutdown();
    this._listeners = {};
  },

  // ---------- settings ----------
  getPref(key) {
    return Zotero.Prefs.get("wordbook." + key); // => extensions.zotero.wordbook.<key>
  },
  setPref(key, value) {
    return Zotero.Prefs.set("wordbook." + key, value);
  },

  // ---------- languages ----------
  // Book language (src) and translation language (dst): any two of the seven languages below.
  //   name   — the name in the interface (Russian), prompt — the name for translation models,
  //   google / ms — language codes of Google Translate and Microsoft Translator,
  //   sample — a word and a sentence for the «Check connection» button in the settings.
  LANGS: {
    en: { name: "Английский", short: "EN", prompt: "English", google: "en", ms: "en", sample: ["break the ice", "She told a joke to break the ice at the meeting."] },
    zh: { name: "Китайский", short: "ZH", prompt: "Chinese (Simplified, Mandarin)", google: "zh-CN", ms: "zh-Hans", sample: ["打破僵局", "他讲了个笑话来打破会议上的僵局。"] },
    de: { name: "Немецкий", short: "DE", prompt: "German", google: "de", ms: "de", sample: ["das Eis brechen", "Er erzählte einen Witz, um das Eis zu brechen."] },
    fr: { name: "Французский", short: "FR", prompt: "French", google: "fr", ms: "fr", sample: ["briser la glace", "Il a raconté une blague pour briser la glace."] },
    es: { name: "Испанский", short: "ES", prompt: "Spanish", google: "es", ms: "es", sample: ["romper el hielo", "Contó un chiste para romper el hielo."] },
    pt: { name: "Португальский", short: "PT", prompt: "Portuguese", google: "pt", ms: "pt", sample: ["quebrar o gelo", "Ele contou uma piada para quebrar o gelo."] },
    ru: { name: "Русский", short: "RU", prompt: "Russian", google: "ru", ms: "ru", sample: ["разбить лёд", "Он рассказал шутку, чтобы разбить лёд."] },
  },
  langs() {
    let src = String(this.getPref("sourceLang") || "en");
    let dst = String(this.getPref("targetLang") || "ru");
    if (!this.LANGS[src]) src = "en";
    if (!this.LANGS[dst]) dst = "ru";
    if (src === dst) dst = src === "ru" ? "en" : "ru";
    return { src, dst };
  },
  // Change the book / translation language (if the same language is chosen, the two languages are swapped)
  setLang(which, value) {
    const cur = this.langs();
    if (!this.LANGS[value]) return;
    if (which === "src") {
      this.setPref("sourceLang", value);
      this.setPref("targetLang", cur.dst === value ? cur.src : cur.dst);
    } else {
      this.setPref("targetLang", value);
      this.setPref("sourceLang", cur.src === value ? cur.dst : cur.src);
    }
    this.Packs.prepare(); // the offline dictionary of the new pair is loaded (and announces itself)
    this.emit("words-changed"); // the highlight depends on the book language
  },

  // ---------- events ----------
  // A single event is used: "words-changed" (the dictionary changed -> redraw the highlight)
  on(evt, fn) {
    (this._listeners[evt] ||= new Set()).add(fn);
  },
  off(evt, fn) {
    this._listeners[evt]?.delete(fn);
  },
  emit(evt, data) {
    for (const fn of this._listeners[evt] || []) {
      try {
        fn(data);
      } catch (e) {
        this.log("listener error: " + e);
      }
    }
  },

  // ---------- utilities ----------
  log(msg) {
    Zotero.debug("[Wordbook] " + msg);
  },

  uuid() {
    return Services.uuid.generateUUID().toString().slice(1, -1);
  },

  // Word key: without case, extra spaces and punctuation at the edges
  normalize(text) {
    return String(text ?? "")
      .normalize("NFKC")
      .replace(/[‘’ʼ]/g, "'")
      .replace(/[­​]/g, "") // soft hyphen, zero-width space
      .replace(/\s+/g, " ")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
      .toLowerCase();
  },

  // Whether the selection qualifies as a "word or expression"
  isCandidate(text) {
    const key = this.normalize(text);
    if (!key || key.length > 80 || !/\p{L}/u.test(key)) return false;
    // Chinese has no spaces between words: the limit is on the number of characters
    if (this.langs().src === "zh") return key.length <= 16;
    return key.split(" ").length <= (this.getPref("maxSelectionWords") || 6);
  },

  // A long selection (a sentence, a paragraph) is translated as a whole. Anything longer — we ask to select less.
  MAX_PASSAGE: 8000,

  // Selection text from a PDF -> readable text: joins hyphenated line breaks («trans-\nlation»), lines into paragraphs
  cleanPassage(text) {
    return String(text ?? "")
      .replace(/\r\n?/g, "\n")
      .replace(/(\p{L})[-\u00AD]\n\s*(?=\p{Ll})/gu, "$1")
      .replace(/[\u00AD\u200B]/g, "")
      .replace(/[ \t\f\v\u00A0]+/g, " ")
      .replace(/ ?\n ?/g, "\n")
      .replace(/\n{2,}/g, "\u0000")
      .replace(/\n/g, " ")
      .replace(/\u0000/g, "\n\n")
      .trim();
  },

  // debounce without the global setTimeout (its presence is not guaranteed in the bootstrap scope)
  debounce(fn, ms) {
    let gen = 0;
    return (...args) => {
      const g = ++gen;
      Zotero.Promise.delay(ms).then(() => {
        if (g === gen) fn(...args);
      });
    };
  },

  notify(text, isError = false) {
    const pw = new Zotero.ProgressWindow({ closeOnClick: true });
    pw.changeHeadline("Wordbook");
    pw.addDescription(text);
    pw.show();
    pw.startCloseTimer(isError ? 8000 : 4000);
  },
};
