import { App, PluginSettingTab, Setting } from "obsidian";
import type SafariPaperReaderPlugin from "./main";
import type { TableColumnWidthsMap } from "./tableWidthStore";

export type PaperTone = "white" | "warm";

export interface SafariPaperReaderSettings {
  enabled: boolean;
  paperWidth: number;
  paperPaddingX: number;
  fontSize: number;
  lineHeight: number;
  paperTone: PaperTone;
  smartHideInlineTitle: boolean;
  hidePropertiesInDocument: boolean;
  hideStatusBar: boolean;
  beautifyTreeBlocks: boolean;
  enableEdgeResize: boolean;
  enableTableColumnResize: boolean;
  singleColumnPaginated: boolean;
  showSpreadButton: boolean;
  spreadMaxWidth: number;
  showOutlineButton: boolean;
  outlineOpen: boolean;
  exportIncludeDeskFrame: boolean;
  exportScale: number;
  tableColumnWidths: TableColumnWidthsMap;
}

export const DEFAULT_SETTINGS: SafariPaperReaderSettings = {
  enabled: true,
  paperWidth: 1040,
  paperPaddingX: 52,
  fontSize: 15.5,
  lineHeight: 1.85,
  paperTone: "white",
  smartHideInlineTitle: true,
  hidePropertiesInDocument: true,
  hideStatusBar: true,
  beautifyTreeBlocks: true,
  enableEdgeResize: true,
  enableTableColumnResize: true,
  singleColumnPaginated: true,
  showSpreadButton: true,
  spreadMaxWidth: 1480,
  showOutlineButton: false,
  outlineOpen: true,
  exportIncludeDeskFrame: true,
  exportScale: 2,
  tableColumnWidths: {}
};

export class SafariPaperReaderSettingTab extends PluginSettingTab {
  plugin: SafariPaperReaderPlugin;

  constructor(app: App, plugin: SafariPaperReaderPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Enable paper reader mode")
      .setDesc("Render Markdown notes on a floating Safari Reader-style paper sheet over a matte desktop surface.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enabled)
          .onChange(async (value) => {
            this.plugin.settings.enabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("Paper layout").setHeading();

    new Setting(containerEl)
      .setName("Paper width")
      .setDesc("Maximum width of the floating paper sheet in pixels. You can also drag the left or right edge of the sheet directly.")
      .addSlider((slider) =>
        slider
          .setLimits(600, 1680, 20)
          .setValue(this.plugin.settings.paperWidth)
          .onChange(async (value) => {
            this.plugin.settings.paperWidth = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Horizontal paper padding")
      .setDesc("Inner left and right breathing room inside the paper sheet in pixels.")
      .addSlider((slider) =>
        slider
          .setLimits(24, 84, 4)
          .setValue(this.plugin.settings.paperPaddingX)
          .onChange(async (value) => {
            this.plugin.settings.paperPaddingX = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Paper surface tone")
      .setDesc("Choose crisp Safari white or a softer warm-paper sheet in light mode.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("white", "Crisp white (Safari)")
          .addOption("warm", "Warm paper (Sepia)")
          .setValue(this.plugin.settings.paperTone)
          .onChange(async (value) => {
            this.plugin.settings.paperTone = value === "warm" ? "warm" : "white";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Edge-drag resizing")
      .setDesc("Hover over the left or right edge of the paper sheet and drag to resize width. Double-click an edge to reset.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableEdgeResize)
          .onChange(async (value) => {
            this.plugin.settings.enableEdgeResize = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Table column resizing")
      .setDesc("Drag any vertical column divider inside a table to resize that column independently. Double-click a divider to reset to smart auto width.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableTableColumnResize)
          .onChange(async (value) => {
            this.plugin.settings.enableTableColumnResize = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Single-column paginated reading")
      .setDesc("Split single-column reading view into discrete stacked paper pages instead of one infinite sheet. You can also switch between paginated and infinite height from the note header bar.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.singleColumnPaginated)
          .onChange(async (value) => {
            this.plugin.settings.singleColumnPaginated = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Two-page reading button")
      .setDesc("Show a two-page continuous reading toggle button in the note header bar for long-form articles.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showSpreadButton)
          .onChange(async (value) => {
            this.plugin.settings.showSpreadButton = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Two-page row max width")
      .setDesc("Maximum combined width of the side-by-side paper sheets in pixels. You can also drag the outer left or right edge directly (double-click to reset).")
      .addSlider((slider) =>
        slider
          .setLimits(800, 2200, 20)
          .setValue(this.plugin.settings.spreadMaxWidth)
          .onChange(async (value) => {
            this.plugin.settings.spreadMaxWidth = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("Typography").setHeading();

    new Setting(containerEl)
      .setName("Body font size")
      .setDesc("Base reading font size in pixels.")
      .addSlider((slider) =>
        slider
          .setLimits(13, 21, 0.5)
          .setValue(this.plugin.settings.fontSize)
          .onChange(async (value) => {
            this.plugin.settings.fontSize = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Line height")
      .setDesc("Line height ratio for body paragraphs.")
      .addSlider((slider) =>
        slider
          .setLimits(1.45, 2.2, 0.05)
          .setValue(this.plugin.settings.lineHeight)
          .onChange(async (value) => {
            this.plugin.settings.lineHeight = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("Reading chrome").setHeading();

    new Setting(containerEl)
      .setName("Smart hide duplicate inline title")
      .setDesc("Automatically hide the file-name inline title when the note already contains a level-1 heading.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.smartHideInlineTitle)
          .onChange(async (value) => {
            this.plugin.settings.smartHideInlineTitle = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Hide properties block")
      .setDesc("Hide the frontmatter properties card inside the paper sheet for distraction-free reading.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.hidePropertiesInDocument)
          .onChange(async (value) => {
            this.plugin.settings.hidePropertiesInDocument = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Hide status bar")
      .setDesc("Hide the bottom-right status bar while paper reader mode is active.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.hideStatusBar)
          .onChange(async (value) => {
            this.plugin.settings.hideStatusBar = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Structured tree code blocks")
      .setDesc("Render ASCII/Unicode directory and architecture tree code blocks as crisp editorial cards with continuous guide lines and aligned notes.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.beautifyTreeBlocks)
          .onChange(async (value) => {
            this.plugin.settings.beautifyTreeBlocks = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show floating outline card")
      .setDesc("Display a collapsible outline card beside the top-right corner of the paper sheet. Disabled by default so you can use Obsidian's built-in sidebar outline without duplication.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showOutlineButton)
          .onChange(async (value) => {
            this.plugin.settings.showOutlineButton = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName("PNG export").setHeading();

    new Setting(containerEl)
      .setName("Include matte desk frame and paper shadow")
      .setDesc("Wrap the exported PNG paper sheet with the Safari Reader matte gray desk border and drop shadow.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.exportIncludeDeskFrame)
          .onChange(async (value) => {
            this.plugin.settings.exportIncludeDeskFrame = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Export resolution scale")
      .setDesc("Pixel density multiplier for exported PNG images.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("1", "1x (Standard)")
          .addOption("2", "2x (Retina)")
          .addOption("3", "3x (Ultra sharp)")
          .setValue(String(this.plugin.settings.exportScale))
          .onChange(async (value) => {
            const parsed = Number(value);
            this.plugin.settings.exportScale = parsed === 1 || parsed === 3 ? parsed : 2;
            await this.plugin.saveSettings();
          })
      );
  }
}
