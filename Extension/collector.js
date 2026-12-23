(() => {
  const extensionContext = browser.runtime.getURL("/");
  if (globalThis.bookPageCollector?.context === extensionContext) {
    return globalThis.bookPageCollector.command("collector-status");
  }

  const MIN_WAIT = 6000;
  const MAX_WAIT = 20000;
  const STABLE_WAIT = 2000;
  const POLL_INTERVAL = 500;
  const CAPTURE_TIMEOUT = 20000;
  const DISK_TIMEOUT = 30000;
  const CHUNK_SIZE = 256 * 1024;
  const IMAGE_SELECTOR = "img.BRpageimage";
  const NEXT_SELECTOR = "button.book_flip_next";
  const PREVIOUS_SELECTOR = "button.book_flip_prev";
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  let run;

  function command(type, settings) {
    switch (type) {
      case "collector-start":
        if (!run?.active && !run?.needsSave && document.querySelector(IMAGE_SELECTOR)) {
          const { start, batchSize, pagesPerSpread, order } = settings;
          run = {
            active: true, stopped: false, needsSave: false, captured: 0, archives: 0,
            start, batchSize, pagesPerSpread, order, nextNumber: start, firstPending: start,
            captureController: new AbortController(),
            message: "Waiting for the visible pages…"
          };
          void collect(run);
        }
        break;
      case "collector-stop":
        if (run?.active) {
          run.stopped = true;
          run.captureController.abort();
          run.message = "Stopping and saving captured pages…";
        }
        break;
      case "collector-save":
        if (run?.needsSave && !run.active) void finish(run);
        break;
    }
    return status();
  }

  globalThis.bookPageCollector = { context: extensionContext, command };

  function status() {
    return {
      ready: !!document.querySelector(IMAGE_SELECTOR),
      active: run?.active ?? false,
      stopped: run?.stopped ?? false,
      needsSave: run?.needsSave ?? false,
      captured: run?.captured ?? 0,
      archives: run?.archives ?? 0,
      pending: run ? run.nextNumber - run.firstPending : 0,
      batchSize: run?.batchSize,
      lastZip: run?.lastZip,
      folder: run?.folder,
      message: run?.message
    };
  }

  function disabled(button) {
    return button.disabled || button.getAttribute("aria-disabled") === "true";
  }

  function visibleImages(order) {
    const unique = new Map();
    for (const image of document.querySelectorAll(IMAGE_SELECTOR)) {
      const rect = image.getBoundingClientRect();
      const style = getComputedStyle(image);
      const source = image.currentSrc || image.src;
      if (!source || rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 ||
          rect.left >= innerWidth || rect.top >= innerHeight || style.visibility !== "visible") continue;

      unique.set(source, {
        image, source, left: rect.left, top: rect.top,
        width: image.naturalWidth, height: image.naturalHeight,
        loaded: image.complete && image.naturalWidth > 0 && image.naturalHeight > 0
      });
    }
    const direction = order === "rtl" ? -1 : 1;
    return [...unique.values()].sort((a, b) => direction * (a.left - b.left) || a.top - b.top);
  }

  function resolution(page) {
    return Math.max(page.width, page.height);
  }

  async function waitForSpread(current, processed, referenceResolution, retry) {
    const start = performance.now();
    let previous;
    let stableSince = start;

    while (!current.stopped) {
      const now = performance.now();
      const pages = visibleImages(current.order);
      const signature = JSON.stringify(pages.map(({ source, width, height }) => [source, width, height]));
      if (signature !== previous) {
        previous = signature;
        stableSince = now;
      }

      const elapsed = now - start;
      const next = document.querySelector(NEXT_SELECTOR);
      const previousButton = document.querySelector(PREVIOUS_SELECTOR);
      const cover = current.pagesPerSpread === 2 && pages.length === 1 &&
        (!next || disabled(next) || (current.captured === 0 && previousButton && disabled(previousButton)));
      const expected = pages.length === current.pagesPerSpread || (cover && elapsed >= MAX_WAIT);
      const ready = expected && pages.every(page => page.loaded && !processed.has(page.source));
      const quality = pages.every(page => resolution(page) >= referenceResolution * 0.85);

      if (ready && now - stableSince >= STABLE_WAIT && elapsed >= MIN_WAIT && (quality || elapsed >= MAX_WAIT)) {
        return pages;
      }
      if (elapsed >= MAX_WAIT) return null;

      current.message = retry > 0 ? `Waiting for the visible pages (retry ${retry} of 2)…` :
        "Waiting for the visible pages…";
      await sleep(POLL_INTERVAL);
    }
    return null;
  }

  async function withTimeout(promise, ms, errorMessage, signal) {
    let timer;
    let handleAbort;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(errorMessage)), ms);
        if (signal) {
          if (signal.aborted) reject(signal.reason);
          else {
            handleAbort = () => reject(signal.reason);
            signal.addEventListener("abort", handleAbort, { once: true });
          }
        }
      })]);
    } finally {
      clearTimeout(timer);
      if (handleAbort) signal.removeEventListener("abort", handleAbort);
    }
  }

  async function capture(page, signal) {
    signal.throwIfAborted();
    const canvas = typeof OffscreenCanvas === "function" ?
      new OffscreenCanvas(page.width, page.height) : document.createElement("canvas");
    canvas.width = page.width;
    canvas.height = page.height;
    try {
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Safari could not allocate a canvas for this page.");
      context.drawImage(page.image, 0, 0);
      const encoding = canvas.convertToBlob ?
        canvas.convertToBlob({ type: "image/png" }) :
        new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      const blob = await withTimeout(encoding, CAPTURE_TIMEOUT, "Safari timed out encoding a page as PNG.", signal);
      if (!blob?.size) throw new Error("Safari could not encode a visible page as PNG.");
      return blob;
    } catch (error) {
      if (error.name === "SecurityError") {
        throw new Error("Safari blocked reading the pixels of this image. Open a reader that permits image capture.");
      }
      throw error;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  async function disk(request) {
    const reply = await withTimeout(
      browser.runtime.sendMessage({ type: "collector-disk", request }),
      DISK_TIMEOUT, "The Mac ZIP writer did not respond."
    );
    if (!reply || reply.error) throw new Error(reply?.error || "Could not reach the Mac extension.");
    return reply;
  }

  function encodeChunk(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",", 2)[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function storePage(current, blob) {
    current.message = `Saving page ${current.nextNumber}…`;
    for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
      const data = await withTimeout(encodeChunk(blob.slice(offset, offset + CHUNK_SIZE)),
        DISK_TIMEOUT, "Safari timed out preparing a page for the Mac ZIP writer.");
      await disk({
        action: "write", folder: current.folder, number: current.nextNumber,
        offset, size: blob.size, data
      });
    }
    current.nextNumber++;
    current.captured++;
  }

  async function saveBatch(current) {
    const count = current.nextNumber - current.firstPending;
    if (!count) return;
    current.message = "Writing the ZIP archive…";
    const result = await disk({
      action: "zip", folder: current.folder, first: current.firstPending, count
    });
    current.firstPending += count;
    current.archives++;
    current.lastZip = result.name;
  }

  async function finish(current, problem) {
    current.active = true;
    try {
      await saveBatch(current);
      current.needsSave = false;
      current.message = problem || (current.stopped ? "Stopped. Captured pages are saved." : "Collection finished.");
    } catch (error) {
      current.needsSave = true;
      current.message = `Could not save the ZIP. ${error.message}`;
    } finally {
      current.active = false;
    }
  }

  async function collect(current) {
    const processed = new Set();
    let referenceResolution = 0;
    let problem;

    try {
      while (!current.stopped) {
        let pages;
        for (let retry = 0; retry < 3 && !current.stopped; retry++) {
          pages = await waitForSpread(current, processed, referenceResolution, retry);
          if (pages) break;
        }
        if (!pages) {
          if (!current.stopped) problem = "Stopped because the expected pages did not finish loading. Check the reader layout.";
          break;
        }
        referenceResolution ||= Math.min(...pages.map(resolution));
        const blobs = [];
        for (const page of pages) {
          current.message = `Encoding page ${current.nextNumber + blobs.length} as PNG…`;
          blobs.push(await capture(page, current.captureController.signal));
        }
        if (current.stopped) break;
        if (!current.folder) {
          current.message = "Opening the Downloads folder…";
          current.folder = (await disk({ action: "create" })).folder;
        }

        for (const blob of blobs) {
          await storePage(current, blob);
          if (current.nextNumber - current.firstPending === current.batchSize) await saveBatch(current);
        }
        for (const page of pages) processed.add(page.source);
        if (current.stopped) break;
        const next = document.querySelector(NEXT_SELECTOR);
        if (!next || disabled(next)) break;
        next.click();
      }
    } catch (error) {
      if (!(current.stopped && error.name === "AbortError")) {
        problem = `Collection stopped. ${error.message}`;
      }
    }

    await finish(current, problem);
  }

  return status();
})();
