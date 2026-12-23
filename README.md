# Book Page Collector for Safari

Save pages from a compatible web book reader as numbered PNGs. The Safari extension turns the reader’s pages and writes a ZIP after every 20 images by default. It saves the remaining pages at the end of the book or when you choose **Stop and save**.

<img src="docs/safari-popup.png" alt="Book Page Collector in Safari, showing the page count, ZIP count, and collection settings" width="280">

## Build and enable

Build the macOS app with Xcode 27. From the repository root, run the following commands to build and open the app.

```sh
xcodebuild -project 'Book Page Collector/Book Page Collector.xcodeproj' \
  -scheme 'Book Page Collector' -configuration Release \
  -destination 'generic/platform=macOS' -derivedDataPath build \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO \
  ARCHS='arm64 x86_64' build

open 'build/Build/Products/Release/Book Page Collector.app'
```

1. In Safari, open **Settings → Advanced** and turn on **Show features for web developers**.
2. In **Settings → Developer**, turn on **Allow unsigned extensions** for the local development build. Safari resets this setting when it quits.
3. In **Settings → Extensions**, enable **Book Page Collector** for your profile. [Apple’s Safari extension setup guide](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

## Collect pages

1. Open the reader at the first page or spread you want to save.
2. Click **Book Page Collector** in the toolbar. Allow access to the current tab if Safari asks, then choose the reader layout, page order, starting number, and ZIP size.
3. Click **Start collecting** and keep the reader tab visible. Reopen the popup to check progress or stop the run.

The extension saves files under `~/Downloads/Book Page Collector/`, with one folder per run. A default batch is named `pages_1-20.zip` and contains `page_001.png` through `page_020.png`. The starting number controls the filenames.

## Compatibility and recovery

- The extension supports BookReader-style pages that use `img.BRpageimage` for scans and `button.book_flip_next` to advance. Open the reader in the main tab and use images Safari allows the extension to read into a canvas.
- If collection stops while waiting for pages, check that **Reader layout** matches the reader’s one-page or two-page view. Two-page mode can accept a single page at a detected cover or at the end of the book.
- If ZIP creation fails, click **Retry saving ZIP**. If the tab reloads or closes, completed PNGs from the unfinished batch remain in the run’s **Unpacked Pages** folder.
