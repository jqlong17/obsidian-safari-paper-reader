import { Component, MarkdownRenderer, Notice, TFile, requestUrl } from "obsidian";
import { toBlob } from "html-to-image";
import type SafariPaperReaderPlugin from "./main";
import { enhanceTablesInContainer } from "./tableEnhancer";
import { enhanceTreeBlocksInContainer } from "./treeBlockRenderer";

interface SaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

const MAX_CANVAS_DIMENSION = 16000;

export async function exportNoteAsPng(
  plugin: SafariPaperReaderPlugin,
  file: TFile
): Promise<void> {
  const notice = new Notice("Rendering PNG image...", 0);
  const component = new Component();
  component.load();

  const hostEl = document.body.createDiv({ cls: "spr-export-host" });

  try {
    const markdown = await plugin.app.vault.cachedRead(file);
    const cache = plugin.app.metadataCache.getFileCache(file);
    const hasH1 = Boolean(cache?.headings?.some((h) => h.level === 1));
    const showTitle = !plugin.settings.smartHideInlineTitle || !hasH1;

    const includeFrame = plugin.settings.exportIncludeDeskFrame;
    const paperWidth = Math.max(560, plugin.settings.paperWidth);
    const padX = plugin.settings.paperPaddingX;

    const stageEl = hostEl.createDiv({
      cls: includeFrame ? "spr-export-stage has-frame" : "spr-export-stage"
    });
    stageEl.setCssProps({
      "--spr-export-paper-width": `${paperWidth}px`,
      "--spr-export-pad-x": `${padX}px`
    });

    const paperEl = stageEl.createDiv({
      cls: "spr-export-paper markdown-rendered"
    });

    if (showTitle) {
      const titleEl = paperEl.createDiv({ cls: "inline-title" });
      titleEl.setText(file.basename);
    }

    await MarkdownRenderer.render(
      plugin.app,
      markdown,
      paperEl,
      file.path,
      component
    );

    if (plugin.settings.beautifyTreeBlocks) {
      enhanceTreeBlocksInContainer(paperEl);
    }
    enhanceTablesInContainer(paperEl, plugin.app, {
      filePath: file.path,
      tableColumnWidths: plugin.settings.tableColumnWidths
    });

    // Wait for fonts, Mermaid/KaTeX microtasks, and image decoding
    await document.fonts.ready;
    await waitForImagesAndInline(paperEl);
    await nextFrame();
    await nextFrame();

    const rawWidth = Math.ceil(stageEl.scrollWidth);
    const rawHeight = Math.ceil(stageEl.scrollHeight);

    let pixelRatio = plugin.settings.exportScale;
    const maxEdge = Math.max(rawWidth, rawHeight);
    if (maxEdge * pixelRatio > MAX_CANVAS_DIMENSION) {
      pixelRatio = Math.max(1, Number((MAX_CANVAS_DIMENSION / maxEdge).toFixed(2)));
    }

    const blob = await toBlob(stageEl, {
      pixelRatio,
      width: rawWidth,
      height: rawHeight,
      cacheBust: false,
      skipAutoScale: true
    });

    if (!blob) {
      throw new Error("Failed to render PNG blob.");
    }

    const saved = await savePngBlob(blob, `${file.basename}.png`);
    notice.hide();
    if (saved) {
      new Notice(`Exported ${file.basename}.png (${pixelRatio}x)`);
    }
  } catch (err) {
    notice.hide();
    const message = err instanceof Error ? err.message : String(err);
    new Notice(`PNG export failed: ${message}`);
  } finally {
    component.unload();
    hostEl.remove();
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

async function waitForImagesAndInline(container: HTMLElement): Promise<void> {
  const imgs = Array.from(container.querySelectorAll<HTMLImageElement>("img"));
  await Promise.all(
    imgs.map(async (img) => {
      try {
        if (!img.complete) {
          await new Promise<void>((resolve) => {
            const done = () => resolve();
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", done, { once: true });
            window.setTimeout(done, 4000);
          });
        }
        if (typeof img.decode === "function") {
          await img.decode().catch(() => {});
        }
        if (!img.src || img.src.startsWith("data:")) return;

        const dataUrl = await imageToDataUrl(img);
        if (dataUrl) {
          img.src = dataUrl;
        }
      } catch {
        // Keep original image source if inlining is blocked
      }
    })
  );
}

async function imageToDataUrl(img: HTMLImageElement): Promise<string | null> {
  // Prefer direct canvas draw for already-decoded local app:// images
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    try {
      const canvas = createEl("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        return canvas.toDataURL("image/png");
      }
    } catch {
      // Fall through to requestUrl
    }
  }

  if (!/^https?:\/\//i.test(img.src)) {
    return null;
  }

  try {
    const resp = await requestUrl({ url: img.src });
    if (resp.status < 200 || resp.status >= 300) return null;
    const contentType =
      resp.headers["content-type"] ||
      resp.headers["Content-Type"] ||
      "image/png";
    const bytes = new Uint8Array(resp.arrayBuffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return `data:${contentType};base64,${window.btoa(binary)}`;
  } catch {
    return null;
  }
}

async function savePngBlob(blob: Blob, filename: string): Promise<boolean> {
  const pickerWin = window as SaveFilePickerWindow;
  if (typeof pickerWin.showSaveFilePicker === "function") {
    try {
      const handle = await pickerWin.showSaveFilePicker({
        suggestedName: filename,
        types: [
          {
            description: "PNG image",
            accept: { "image/png": [".png"] }
          }
        ]
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return false;
      }
      // Fall back to standard browser download if picker is unavailable in this Electron build
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.body.createEl("a", {
    attr: { href: url, download: filename }
  });
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
