<div align="center">

<img src="icons/128.png" width="96" alt="Sefirah Translate icon">

# Sefirah Translate

### Manga & Webtoon Translate

**Read manga, manhwa and webtoons in your own language, right on the page.**

A Chrome extension that finds the text inside comic images, translates it with Google Gemini, and draws the translation back into the speech balloons. You bring your own Gemini API key.

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest_V3-4285F4?logo=googlechrome&logoColor=white)
![Gemini API](https://img.shields.io/badge/Powered_by-Gemini_API-8E75B2?logo=googlegemini&logoColor=white)
![No build step](https://img.shields.io/badge/build-none-2f7d5b)
![Version](https://img.shields.io/badge/version-0.2.0-555)

</div>

## Why

Many series are never translated into the language you read best, and ordinary page translators cannot read text that is part of an image. This project aims to fix that: add a Gemini API key, open a chapter, and read it in Turkish or another language.

> **Language status:** version 0.2.0 translates **English → Turkish**. A language picker is not built in yet, but you can switch the target language with a small code edit. See [Using another language](#using-another-language).

## Features

- **In-place translation.** Lettering is replaced inside the original balloon; the artwork around it is left alone.
- **More than speech balloons.** Handles thoughts, narration, captions, system windows, signs and sound effects.
- **Translates as you scroll.** Upcoming panels are prepared before you reach them.
- **Consistent wording.** Recent lines and a running glossary are sent as context, so ranks, skills and places keep the same name.
- **Page text too.** Titles, author notes and comments can also be translated.
- **One-click original.** Switch between the translation and the original at any time.
- **Cost control.** Daily request limit, token count, estimated cost and a local cache that avoids paying twice for the same image.
- **No dependencies.** Plain JavaScript, no build step, no tracking and no server in between.

## Installation

1. Click **Code → Download ZIP** on this page and extract it, or clone the repository.
2. Open `chrome://extensions` in Chrome (version 120 or newer).
3. Turn on **Developer mode** in the top right corner.
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Pin the extension from the puzzle icon in the toolbar. It appears there as **Webtoon Çevirmen**.

## Adding your Gemini API key

1. Create a key in [Google AI Studio](https://aistudio.google.com/apikey).
2. Open the extension and go to **Ayarlar** (Settings).
3. Paste the key and click **Kaydet** (Save).
4. Click **Anahtarı dene** (Test key) to check it. This uses one request.

## Usage

Open a chapter, click the extension icon and press **Türkçeye Çevir** (Translate to Turkish). Nothing is sent until you press it.

The interface is currently in Turkish:

| Button or setting | Meaning |
|---|---|
| Türkçeye Çevir | Start translating |
| Orijinali Göster | Show the original |
| Durdur | Stop |
| Kaydırdıkça otomatik çevir | Keep translating while scrolling |
| Sayfadaki yazıları da çevir | Also translate text on the page |
| Türkçe metin boyutu | Translated text size |
| Günlük istek sınırı | Daily request limit |
| Önbellek → Temizle | Clear the cache |

An **orange dot** next to a translation means the model was not fully sure what it read. Hover over it to see the original text.

## Supported sites

| Site | Support |
|---|---|
| webtoons.com | Dedicated adapter |
| Other readers | Generic adapter that looks for the main column of large images. Results vary. |

Sites that block access to their image files will not work, and the extension does not try to get around that.

## Using another language

1. In [`src/background/prompt.js`](src/background/prompt.js), change the target language and the Turkish-specific rules in `IMAGE_SYSTEM` and `TEXT_SYSTEM`, then increase `PROMPT_VERSION`.
2. In [`src/background/service-worker.js`](src/background/service-worker.js), change `LANG` so cached translations stay separate.
3. Word splitting in [`src/content/geometry.js`](src/content/geometry.js) follows Turkish syllable rules. Adjust `syllables` if your language needs different ones.

To translate **from** a language other than English, change the source language in the same prompts. Page text detection in `src/content/pagetext.js` also expects Latin letters.

## Privacy and your API key

- Images, and page text if enabled, go directly from your browser to the Google Gemini API. Google's terms apply to that data.
- By default the key is kept only until Chrome closes.
- If you choose to remember it, the key is stored **unencrypted** in your Chrome profile.
- The key is never passed to the web page.
- Never commit your API key or share it in an issue.

## How it works

1. A site adapter finds the comic images and splits long strips into chunks.
2. Gemini returns the text, its translation and its approximate position as JSON.
3. The extension locates the actual letter pixels and fills them with the background colour.
4. The translation is fitted to the free space and drawn on a layer above the image.

```
src/
├── background/   Gemini client, prompts, settings, cache
├── content/      Site adapters, text removal, layout, rendering
└── popup/        Extension popup
```

## Known limitations

- This is an early version. Translation quality and speed depend on Gemini.
- Small or stylised lettering can be missed.
- Curved and slanted sound effects are redrawn as straight text.
- The original typeface is not imitated.

## Contributing

Bug reports and pull requests are welcome. Useful areas to help with are a language picker, an English interface and adapters for more sites. To add a site, use [`webtoons.js`](src/content/adapters/webtoons.js) as a starting point and add your file to the `FILES` list in [`popup.js`](src/popup/popup.js), before `generic.js`.

## Disclaimer

This is an unofficial project, not affiliated with Google, WEBTOON or any publisher. It is intended for personal reading. Please support the creators and respect the terms of the sites you use.
