# Translating the app

English is the source language, German comes from `po/de.po`. The move is not finished: `js/texte.js`,
`js/ansichtstexte.js`, `js/schreiben.js`, `js/dateien.js`, `js/bearbeiten.js`, `js/absenden.js`, `js/eintrag.js`,
`js/welt.js`, `js/karten.js`, `js/ansichten.js`, `js/mehr.js`, `js/anmelden.js`, `js/anmeldung.js`,
`js/uebersicht.js`, `js/ablauf.js`, `js/abnahme.js`, `js/adressen.js`, `js/erfassen.js` and the clock offset in
`js/erzeugen.js` are in the catalogue, other modules only partly, and `js/i18n.js` keeps the app German until all
texts are.

What the write layer puts into the data files (`Antwort …`, `Abnahme Runde …`, `Erledigt in der App`) is data as
the post tool writes it and stays German.

## Add or change a text

1. Write `t('Not sent yet: {waiting}', { waiting })` or `tn('1 file', '{n} files', n)` with plain single-quoted literals.
2. Add the `msgid` and its `msgstr` to `po/de.po`.
3. Run `make catalog` and commit `po/de.po` and `js/catalog-de.js` together.
4. Run `node --test tests/i18n.test.mjs`.

Commands, options and keys stay English in every language.

## Remaining work

1. Move the texts of the other modules, `index.html`, `manifest.webmanifest` and the push notification in `js/swlogik.js`.
   Among them are the error texts of `js/urteil.js`, `js/senden.js`, `js/abgleich.js` and `js/anhaenge.js` and the kinds of
   `js/pruefen.js` end up in these messages too. Decimal numbers, dates and plural words belong to this step.
2. Switch `LANGUAGE` in `js/i18n.js` to `pickLanguage(globalThis.navigator?.languages)`, set `lang` on the page
   to match, and set `APP_LANGUAGE = 'de'` in the tests, the preview and the path test that expect German.
3. Translate `README.md` and `docs/` to English and keep the German pages as `README.de.md` and `docs/de/`.
