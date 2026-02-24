import {App, PluginSettingTab, Setting} from "obsidian";
import LauPlugin from "./main";

export interface LauPluginSettings {
	autoUpdateHeadingsLinks: boolean;
	autoUpdateBlocksLinks: boolean;
}

export const DEFAULT_SETTINGS: LauPluginSettings = {
	autoUpdateHeadingsLinks: false,
	autoUpdateBlocksLinks: false,
}

export class LauSettingTab extends PluginSettingTab {
	plugin: LauPlugin;

	constructor(app: App, plugin: LauPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const {containerEl} = this;

		containerEl.empty();

		new Setting(containerEl)
			.setName('Automatically update internal links to headings')
			.setDesc('Turn off to disable links update after renaming a heading.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.autoUpdateHeadingsLinks)
				.onChange(async (value) => {
					this.plugin.settings.autoUpdateHeadingsLinks = value;
					await this.plugin.saveSettings();
				}))
			.setDisabled(true); // Temporary until the feature is implemented
		
		new Setting(containerEl)
			.setName('Automatically update internal links to blocks')
			.setDesc('Turn off to disable links update after renaming a block ID.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.autoUpdateBlocksLinks)
				.onChange(async (value) => {
					this.plugin.settings.autoUpdateBlocksLinks = value;
					await this.plugin.saveSettings();
				}))
			.setDisabled(true); // Temporary until the feature is implemented
	}
}
