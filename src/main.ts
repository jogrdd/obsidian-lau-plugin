import {Plugin} from 'obsidian';
import {DEFAULT_SETTINGS, LauPluginSettings, LauSettingTab} from "./settings";

/**
 * Obsidian Links Auto-Update Plugin
 * 
 * Automatically updates internal backlinks across the vault when heading anchors or block IDs are manually edited.
 * 
 * @remarks
 * This plugin works by:
 * - Installing a CodeMirror updateListener to detect edits to heading lines and block IDs
 * - Computing the old and new anchor values when changes are detected
 * - Scanning markdown files throughout the vault to update any links that reference the changed anchors
 * 
 * @example
 * When a user edits a heading from `## Old Heading` to `## New Heading`, the plugin will automatically
 * update all internal links like `[[note#Old Heading]]` to `[[note#New Heading]]`.
 * 
 * @warning
 * - Heading detection uses heuristic slug rules that attempt to match Obsidian's behavior, but edge cases may differ
 * - The plugin updates files programmatically; consider performance implications with large vaults
 */
export default class LauPlugin extends Plugin {
	settings: LauPluginSettings;

	async onload() {
		await this.loadSettings();

		// Add settings tab
		this.addSettingTab(new LauSettingTab(this.app, this));
	}

	onunload() {
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<LauPluginSettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}
