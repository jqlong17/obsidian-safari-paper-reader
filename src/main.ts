import { MarkdownView, Plugin, TFile } from "obsidian";
import { createCmPaginatorExtension, refreshAllCmPaginators } from "./cmPaginator";
import { DualColumnSpreadManager } from "./dualColumnSpread";
import { OutlinePopoverManager } from "./outlinePopover";
import { PaperEdgeResizer } from "./paperResizer";
import { exportNoteAsPng } from "./pngExporter";
import {
  TableOverflowController,
  createTableLivePreviewSyncExtension,
  enhanceTablesInContainer
} from "./tableEnhancer";
import { TableColumnResizer } from "./tableColumnResizer";
import { deleteSavedTableWidthsPath, renameSavedTableWidthsPath } from "./tableWidthStore";
import { enhanceTreeBlocksInContainer } from "./treeBlockRenderer";
import {
  createTreeLivePreviewExtension,
  refreshAllLivePreviewTreeWidgets
} from "./treeLivePreview";
import {
  DEFAULT_SETTINGS,
  SafariPaperReaderSettingTab,
  SafariPaperReaderSettings
} from "./settings";

export default class SafariPaperReaderPlugin extends Plugin {
  settings: SafariPaperReaderSettings = { ...DEFAULT_SETTINGS };
  private resizer: PaperEdgeResizer | null = null;
  private outlineManager: OutlinePopoverManager | null = null;
  private spreadManager: DualColumnSpreadManager | null = null;
  private tableController: TableOverflowController | null = null;
  private tableColResizer: TableColumnResizer | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.outlineManager = new OutlinePopoverManager(this);
    this.spreadManager = new DualColumnSpreadManager(this);
    this.tableController = new TableOverflowController(this);
    this.tableColResizer = new TableColumnResizer(this, (container, filePath) => {
      enhanceTablesInContainer(container, this.app, {
        filePath,
        tableColumnWidths: this.settings.tableColumnWidths
      });
    });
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
      id: "toggle-single-column-paginated",
      name: "Toggle single-column paginated view",
      callback: () => {
        this.spreadManager?.toggleActiveLeafSinglePagination();
      }
    });

    this.addCommand({
      id: "toggle-dual-column-spread",
      name: "Toggle two-page continuous view",
      callback: () => {
        this.spreadManager?.toggleActiveLeaf();
      }
    });

    this.addCommand({
      id: "reset-paper-width",
      name: "Reset paper width",
      callback: async () => {
        if (this.spreadManager?.isActiveLeafInTwoCol()) {
          this.settings.spreadMaxWidth = DEFAULT_SETTINGS.spreadMaxWidth;
        } else {
          this.settings.paperWidth = DEFAULT_SETTINGS.paperWidth;
        }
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
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.spreadManager?.refreshFile(file);
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile && file.extension === "md") {
          if (renameSavedTableWidthsPath(this.settings.tableColumnWidths, oldPath, file.path)) {
            void this.saveSettingsQuiet();
          }
          this.refreshLeafStates();
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          if (deleteSavedTableWidthsPath(this.settings.tableColumnWidths, file.path)) {
            void this.saveSettingsQuiet();
          }
        }
      })
    );

    // Non-destructively enhance ASCII/Unicode tree code blocks and wide tables across Reading View, Two-Page View, and PNG export
    this.registerMarkdownPostProcessor((el, ctx) => {
      enhanceTreeBlocksInContainer(el);
      enhanceTablesInContainer(el, this.app, {
        filePath: ctx.sourcePath || null,
        tableColumnWidths: this.settings.tableColumnWidths
      });
    });

    // Enhance ASCII/Unicode tree code blocks, wide table scroll states, and native live-editable pagination in CM6
    this.registerEditorExtension(createTreeLivePreviewExtension(this));
    this.registerEditorExtension(createTableLivePreviewSyncExtension(this));
    this.registerEditorExtension(createCmPaginatorExtension(this));

    this.applyAll();
    this.app.workspace.onLayoutReady(() => {
      // Register create listener after initial vault indexing so only genuinely new notes trigger it
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          if (file instanceof TFile && file.extension === "md") {
            this.spreadManager?.noteNewlyCreatedFile(file);
          }
        })
      );
      this.refreshLeafStates();
    });
  }

  onunload(): void {
    this.resizer?.destroy();
    this.resizer = null;

    this.outlineManager?.destroy();
    this.outlineManager = null;

    this.spreadManager?.destroy();
    this.spreadManager = null;

    this.tableController?.destroy();
    this.tableController = null;

    this.tableColResizer?.destroy();
    this.tableColResizer = null;

    document.body.removeClass(
      "spr-enabled",
      "spr-cm-paginated",
      "spr-tone-warm",
      "spr-smart-inline-title",
      "spr-hide-properties",
      "spr-hide-status-bar",
      "spr-tree-cards",
      "spr-col-resize-hover",
      "spr-table-col-resizing"
    );

    const vars = [
      "--spr-paper-width",
      "--spr-spread-max-width",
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
    if (!this.settings.tableColumnWidths || typeof this.settings.tableColumnWidths !== "object") {
      this.settings.tableColumnWidths = {};
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.applyAll();
  }

  async saveSettingsQuiet(): Promise<void> {
    await this.saveData(this.settings);
  }

  applyCssVariables(): void {
    document.body.style.setProperty("--spr-paper-width", `${this.settings.paperWidth}px`);
    document.body.style.setProperty("--spr-spread-max-width", `${this.settings.spreadMaxWidth}px`);
    document.body.style.setProperty("--spr-paper-pad-x", `${this.settings.paperPaddingX}px`);
    document.body.style.setProperty("--spr-font-size", `${this.settings.fontSize}px`);
    document.body.style.setProperty("--spr-line-height", `${this.settings.lineHeight}`);
  }

  private applyAll(): void {
    const s = this.settings;
    document.body.toggleClass("spr-enabled", s.enabled);
    document.body.toggleClass("spr-cm-paginated", s.enabled && s.singleColumnPaginated);
    document.body.toggleClass("spr-tone-warm", s.enabled && s.paperTone === "warm");
    document.body.toggleClass("spr-smart-inline-title", s.enabled && s.smartHideInlineTitle);
    document.body.toggleClass("spr-hide-properties", s.enabled && s.hidePropertiesInDocument);
    document.body.toggleClass("spr-hide-status-bar", s.enabled && s.hideStatusBar);
    document.body.toggleClass("spr-tree-cards", s.enabled && s.beautifyTreeBlocks);

    this.applyCssVariables();
    this.refreshLeafStates();
    refreshAllLivePreviewTreeWidgets(this.app);
    refreshAllCmPaginators(this.app);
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
    this.spreadManager?.syncAllLeaves();
    this.tableController?.syncAllVisible();
    window.requestAnimationFrame(() => {
      this.outlineManager?.repositionAll();
    });
  }
}
