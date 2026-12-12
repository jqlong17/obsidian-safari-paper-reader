import { MarkdownView, Plugin, TFile } from "obsidian";
import { OutlinePopoverManager } from "./outlinePopover";
import { PaperEdgeResizer } from "./paperResizer";
import { exportNoteAsPng } from "./pngExporter";
import {
  DEFAULT_SETTINGS,
  SafariPaperReaderSettingTab,
  SafariPaperReaderSettings
} from "./settings";

export default class SafariPaperReaderPlugin extends Plugin {
  settings: SafariPaperReaderSettings = { ...DEFAULT_SETTINGS };
  private resizer: PaperEdgeResizer | null = null;
  private outlineManager: OutlinePopoverManager | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.outlineManager = new OutlinePopoverManager(this);
    this.resizer = new PaperEdgeResizer(this, () => {
      this.outlineManager?.repositionAll();
    });

    this.addSettingTab(new SafariPaperReaderSettingTab(this.app, this));

    this.addCommand({
      id: "toggle-paper-mode",
      name: "Toggle paper reader mode",
      callback: async () => {
        this.settings.enabled = !this.settings.enabled;
        await this.saveSettings();
      }
    });

    this.addCommand({
      id: "toggle-outline-popover",
      name: "Toggle outline popover",
      callback: () => {
        this.outlineManager?.toggleActiveLeafPopover();
      }
    });

    this.addCommand({
      id: "reset-paper-width",
      name: "Reset paper width",
      callback: async () => {
        this.settings.paperWidth = DEFAULT_SETTINGS.paperWidth;
        await this.saveSettings();
        this.outlineManager?.repositionAll();
      }
    });

    this.addCommand({
      id: "export-to-png",
      name: "Export current note to PNG",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        if (!file) return false;
        if (!checking) {
          void exportNoteAsPng(this, file);
        }
        return true;
      }
    });

    // Place "Export to PNG..." right below "Export to PDF" inside the note's "action" menu section
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        menu.addItem((item) => {
          item
            .setSection("action")
            .setTitle("Export to PNG...")
            .setIcon("image-down")
            .onClick(() => {
              void exportNoteAsPng(this, file);
            });
        });
      })
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => this.refreshLeafStates())
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => this.refreshLeafStates())
    );
    this.registerEvent(
      this.app.workspace.on("file-open", () => this.refreshLeafStates())
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", () => this.refreshLeafStates())
    );

    this.applyAll();
    this.app.workspace.onLayoutReady(() => {
      this.refreshLeafStates();
    });
  }

  onunload(): void {
    this.resizer?.destroy();
    this.resizer = null;

    this.outlineManager?.destroy();
    this.outlineManager = null;

    document.body.removeClass(
      "spr-enabled",
      "spr-tone-warm",
      "spr-smart-inline-title",
      "spr-hide-properties",
      "spr-hide-status-bar"
    );

    const vars = [
      "--spr-paper-width",
      "--spr-paper-pad-x",
      "--spr-font-size",
      "--spr-line-height"
    ];
    for (const v of vars) {
      document.body.style.removeProperty(v);
    }

    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof MarkdownView) {
        leaf.view.containerEl.removeClass("spr-has-h1");
      }
    });
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<SafariPaperReaderSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded ?? {});
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.applyAll();
  }

  applyCssVariables(): void {
    document.body.style.setProperty("--spr-paper-width", `${this.settings.paperWidth}px`);
    document.body.style.setProperty("--spr-paper-pad-x", `${this.settings.paperPaddingX}px`);
    document.body.style.setProperty("--spr-font-size", `${this.settings.fontSize}px`);
    document.body.style.setProperty("--spr-line-height", `${this.settings.lineHeight}`);
  }

  private applyAll(): void {
    const s = this.settings;
    document.body.toggleClass("spr-enabled", s.enabled);
    document.body.toggleClass("spr-tone-warm", s.enabled && s.paperTone === "warm");
    document.body.toggleClass("spr-smart-inline-title", s.enabled && s.smartHideInlineTitle);
    document.body.toggleClass("spr-hide-properties", s.enabled && s.hidePropertiesInDocument);
    document.body.toggleClass("spr-hide-status-bar", s.enabled && s.hideStatusBar);

    this.applyCssVariables();
    this.refreshLeafStates();
  }

  private refreshLeafStates(): void {
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (!(leaf.view instanceof MarkdownView)) return;
      const file = leaf.view.file;
      const cache = file ? this.app.metadataCache.getFileCache(file) : null;
      const hasH1 = Boolean(cache?.headings?.some((h) => h.level === 1));
      leaf.view.containerEl.toggleClass("spr-has-h1", hasH1);
    });

    this.outlineManager?.syncAllLeaves();
    window.requestAnimationFrame(() => {
      this.outlineManager?.repositionAll();
    });
  }
}
