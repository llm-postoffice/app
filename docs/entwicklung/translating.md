# Translating the app

English is the source language, German comes from `po/de.po`. The move is not finished: only `js/texte.js` uses the
catalogue, and `js/i18n.js` keeps the app German until all texts do.

## Add or change a text

1. Write `t('Not sent yet: {waiting}', { waiting })` or `tn('1 file', '{n} files', n)` with plain single-quoted literals.
2. Add the `msgid` and its `msgstr` to `po/de.po`.
3. Run `make catalog` and commit `po/de.po` and `js/catalog-de.js` together.
4. Run `node --test tests/i18n.test.mjs`.

Commands, options and keys stay English in every language.

## Remaining work

1. Move the texts of the other modules, `index.html`, `manifest.webmanifest` and the push notification in `js/swlogik.js`.
   `js/ansichtstexte.js` is the next largest block. Decimal numbers, dates and plural words belong to this step.
2. Switch `LANGUAGE` in `js/i18n.js` to `pickLanguage(globalThis.navigator?.languages)`, set `lang` on the page
   to match, and set `APP_LANGUAGE = 'de'` in the tests, the preview and the path test that expect German.
3. Translate `README.md` and `docs/` to English and keep the German pages as `README.de.md` and `docs/de/`.
