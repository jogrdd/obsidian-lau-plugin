import {Plugin, TFile, FileView, App, parseLinktext, LinkCache, BlockCache, HeadingCache, Pos, CachedMetadata} from 'obsidian';
import {DEFAULT_SETTINGS, LauPluginSettings, LauSettingTab} from "./settings";
import { EditorView, ViewUpdate } from '@codemirror/view';
import { Extension, Text } from '@codemirror/state';

// Utility types (lightweight)
type HeadingChange = { oldText: string; newText: string };
type BlockChange = { oldId: string; newId: string };

type BacklinkData = {
    source: TFile; // the file where the backlink is originating
    link: LinkCache; // the raw link object from metadata cache
    parsed: ReturnType<typeof parseLinktext>; // parsed link text (path, subpath)
};
type ActiveFile = {
    target: TFile;
    backlinks: BacklinkData[]; // backlinks that point to this file, with parsed link info
    headings: HeadingCache[]; // cached headings for the active file
    blocks: BlockCache[]; // cached blocks for the active file
};

type ChangeData = {
    fromA: number;
    toA: number;
    fromB: number;
    toB: number;
    inserted: Text
};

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

  	private internalUpdate = false; // guard to avoid recursive writes
  	private cmExtension: Extension; // the CodeMirror extension for listening to editor updates
	private activeFile: ActiveFile | null = null; // track the currently active file

	private setActiveFile(file: TFile | null) {
        // We only track markdown files, since our plugin is about updating markdown links
		const activeFile = file instanceof TFile && file.extension === 'md' ? file : null;
		
        // Fetch backlinks for the active file
        if (activeFile) {
            const vault = this.app.vault;
            const metadataCache = this.app.metadataCache;
            const linksData = vault.getMarkdownFiles().flatMap(source => {
                const cache = metadataCache.getFileCache(source);
                const links = cache?.links ?? [];

                return links.map(link => {
                    const parsed = parseLinktext(link.link);
                    const target = metadataCache.getFirstLinkpathDest(parsed.path, source.path);
                    return { source, link, parsed, target };
                });
            });

            const headings = metadataCache.getFileCache(activeFile)?.headings ?? []; // TODO Filter out headings that are not actually linked to by backlinks, to avoid tracking unnecessary data
            const blocks = Object.values(metadataCache.getFileCache(activeFile)?.blocks ?? {}); // TODO Same for blocks, only track blocks that are actually linked to by backlinks
            
            this.activeFile = { target: activeFile, headings, blocks, backlinks: linksData.filter(link => link.target === activeFile) };
        } else {
            this.activeFile = null;
        }
            
        console.debug('Active file set:', {activeFile: this.activeFile});
	}

	async onload() {
		await this.loadSettings();
        //super.onload(); // FIXME Adapted from example in documentation, not sure if needed

		// Add settings tab
		this.addSettingTab(new LauSettingTab(this.app, this));

		// Create a CodeMirror update listener extension (global)
		this.cmExtension = EditorView.updateListener.of((update) => {
            // Only act on actual document changes
            if (!update.docChanged) return;

            // Make sure we have an active file tracked; if not, we can't reliably determine the context of the edit
            const activeFile = this.activeFile;
            if (!activeFile) {
                console.error('Links Auto-Update Plugin: no active file tracked during editor update');
                return;
            };

            try {
                this.handleEditorUpdate(activeFile, update);
            } catch (e) {
                console.error('Links Auto-Update Plugin: error handling editor update', e);
            }
        });

        // Track active file changes
        this.registerEvent(this.app.workspace.on('file-open', this.setActiveFile.bind(this)));

        // Register events and extension after layout is ready to ensure we have access to the workspace and active file
        this.app.workspace.onLayoutReady(() => {
            //this.registerEditorExtension(this.cmExtension);

            const metadataCache = this.app.metadataCache;
            this.registerEvent(metadataCache.on('changed', this.handleCacheChanged.bind(this)));
        });
	}

	onunload() {
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<LauPluginSettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
	
	// =======================================================================================================
	// ===                              Link update logic (to be implemented)                              ===
	// ===                                               WIP                                               ===
	// ===                                                                                                 ===
	// ===  Commented code blocks were auto-generated and have to be adapted to the actual implementation  ===
	// === It's kept here for reference during development but will likely be removed in the final version ===
	// =======================================================================================================

    /**
     * Handle changes in the metadata cache, which may indicate changes to headings or block IDs that we track for the active file.
     * 
     * This is a fallback mechanism to detect changes that we might have missed from the editor update listener,
     * and later to handle cases where metadata changes without a direct editor change (e.g. due to plugins or programmatic edits).
     * 
     * Currently, this method uses a simple heuristic to detect changes in headings and blocks by comparing the new cache data with the previously tracked data for the active file.
     * It is both slow and inaccurate for complex edits (e.g. multiple heading changes at once), but it serves as a starting point to implement backlinks update.
     * There are few seconds delays between the actual edit and the cache update. If active file is changed during the delay, we miss the cache change event for the original file.
     * 
     * @param file The file whose cache has changed
     * @param data The new data for the file
     * @param cache The cached metadata for the file
     */
    private handleCacheChanged(file: TFile, data: string, cache: CachedMetadata) {
        if (file !== this.activeFile?.target) {
            console.warn('Cache changed for non-active file, ignoring...', {file});
            // TODO Might worth propagating some changes to non-active files as well (requires to track backlink and heading/block data for non-active files too)
            return;
        }

        const headings = cache?.headings ?? []; // TODO Filter out headings that are not actually linked to by backlinks, to avoid tracking unnecessary data
        const blocks = Object.values(cache?.blocks ?? {}); // TODO Same for blocks, only track blocks that are actually linked to by backlinks, to avoid tracking unnecessary data
        
        // First simple approach: handle change of single heading or block edit by comparing with tracked active file data
        // TODO Improve a little bit by groupping changes per line number (still won't work in cases some lines are added/removed at the same time)
        const activeFile = this.activeFile;
        const newHeadings = headings.filter(h => !activeFile.headings.some(ah => ah.heading === h.heading));
        const deletedHeadings = activeFile.headings.filter(ah => !headings.some(h => h.heading === ah.heading));
        const newBlocks = blocks.filter(b => !activeFile.blocks.some(ab => ab.id === b.id));
        const deletedBlocks = activeFile.blocks.filter(ab => !blocks.some(b => b.id === ab.id));
        console.debug('Cache changed event:', {file, data, headings, blocks, newHeadings, deletedHeadings, newBlocks, deletedBlocks});

        if (newHeadings.length === 1 && deletedHeadings.length === 1) {
            // Assume it's a heading rename if we have exactly one new and one deleted heading, and they are on the same line (heuristic)
            const oldHeading = deletedHeadings[0];
            const newHeading = newHeadings[0];
            if (oldHeading && newHeading && oldHeading.position.start.line === newHeading.position.start.line) {
                console.debug('Detected heading rename:', {oldHeading, newHeading});
                this.updateHeadingBacklinks(file, oldHeading.heading, newHeading.heading);
            }
        }
        if ((newHeadings.length > 0 && deletedHeadings.length !== 1) || (deletedHeadings.length > 0 && newHeadings.length !== 1)) {
            console.warn('Complex changes not supported yet', {newHeadings, deletedHeadings});
        }

        if (newBlocks.length === 1 && deletedBlocks.length === 1) {
            // Assume it's a block ID change if we have exactly one new and one deleted block, and they are on the same line (heuristic)
            const oldBlock = deletedBlocks[0];
            const newBlock = newBlocks[0];
            if (oldBlock && newBlock && oldBlock.position.start.line === newBlock.position.start.line) {
                console.debug('Detected block ID change:', {oldBlock, newBlock});
                this.updateBlockBacklinks(file, oldBlock.id, newBlock.id);
            }
        }
        if ((newBlocks.length > 0 && deletedBlocks.length !== 1) || (deletedBlocks.length > 0 && newBlocks.length !== 1)) {
            console.warn('Complex changes not supported yet', {newBlocks, deletedBlocks});
        }
    }
    
	// --- Core handler
	private async handleEditorUpdate(activeFile: ActiveFile, update: ViewUpdate) {
		const file = activeFile.target; // Tracked active file that is being edited
        const backlinks = activeFile.backlinks; // Backlinks that point to this file

        // Check if heading or blocks has changed
        // FIXME Failed because not available yet
        const metadataCache = this.app.metadataCache;
        const headings = metadataCache.getFileCache(activeFile.target)?.headings ?? [];
        const blocks = Object.values(metadataCache.getFileCache(activeFile.target)?.blocks ?? {});
        console.debug('Checking for changes in headings and blocks...', {headings, blocks});
        return; // TEMP

		// We'll compare the "before" and "after" document strings TODO Is it really needed??? Can we just analyze the changes directly?
		// const before = update.startState.doc.toString();
		// const after = update.state.doc.toString();
        // const transactions = update.transactions;

		// Iterate each atomic change (could be multiple for a single transaction) FIXME Use .map() instead
		const changes: ChangeData[] = [];
		update.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
			changes.push({ fromA, toA, fromB, toB, inserted });

            // Detect if change touches a block
            const blocks = activeFile.blocks.filter(block => {
                // We need to check if block ID is being edited, which is teh string " ^{block-if}\n\n" at the end of a block
                // FIXME, Doesn't work because block ID can also be followed by any number of spaces after first newline.
                // Therefore, we must read the document after end.offset that match /^\s*$/ to find the actual block ID end position.
                const idStart = block.position.end.offset - block.id.length - 1; // " ^" + id + "\n"

                const lineStart = update.startState.doc.lineAt(block.position.start.offset);
                const lineEnd = update.startState.doc.lineAt(block.position.end.offset);
                const nextLine = update.startState.doc.line(lineEnd.number + 1);
                const idEnd = nextLine.to;

                // TEMP Check
                console.debug('Checkin block change:', {block, id_start: idStart, id_end: idEnd, lineStart, lineEnd, nextLine, change: {fromA, toA, fromB, toB}, inserted});

                // block.position is {start, end} in the document; check if change overlaps
                const blockStart = block.position.start.offset;
                const blockEnd = block.position.end.offset;
                return (fromA < blockEnd && toA > blockStart) || (fromB < blockEnd && toB > blockStart);
            });
		});

		console.debug('Document changes detected:', {activeFile, changes, update});

		// // For each change, determine the old and new line where the edit occurred
		// const headingChanges: HeadingChange[] = [];
		// const blockChanges: BlockChange[] = [];

		// for (const c of changes) {
		// 	const oldLineRange = this.getLineRange(before, c.fromA, c.toA, /*isBefore=*/ true);
		// 	const newLineRange = this.getLineRange(after, c.fromB, c.toB, /*isBefore=*/ false);

		// 	const oldLine = before.slice(oldLineRange.start, oldLineRange.end);
		// 	const newLine = after.slice(newLineRange.start, newLineRange.end);

		// 	// Detect heading line edits: a line that begins with #
		// 	const headingRegex = /^(#{1,6})\s+(.*)$/;
		// 	const oldHeadingMatch = oldLine.match(headingRegex);
		// 	const newHeadingMatch = newLine.match(headingRegex);

		// 	if (oldHeadingMatch && newHeadingMatch) {
		// 		const oldText = oldHeadingMatch[2].trim();
		// 		const newText = newHeadingMatch[2].trim();
		// 		if (oldText !== newText) {
		// 			headingChanges.push({ oldText, newText });
		// 		}
		// 		continue; // skip block checks when it's a heading
		// 	}

		// 	// Detect block-ID edits: look for a caret id (e.g. "some text ^block-id")
		// 	// We treat an edit as a block rename if the old line had a block id and the new one has a block id in the same place.
		// 	const blockRegex = /(\^)\s*([A-Za-z0-9\-_]+)\s*$/;
		// 	const oldBlockMatch = oldLine.match(blockRegex);
		// 	const newBlockMatch = newLine.match(blockRegex);

		// 	if (oldBlockMatch && newBlockMatch) {
		// 		const oldId = oldBlockMatch[2];
		// 		const newId = newBlockMatch[2];
		// 		if (oldId !== newId) {
		// 			blockChanges.push({ oldId, newId });
		// 		}
		// 	}
		// }

		// // If we detected changes, process them sequentially
		// if (blockChanges.length > 0) {
		// 	for (const b of blockChanges) {
		// 		await this.updateBacklinksForBlock(file, b.oldId, b.newId);
		// 	}
		// }

		// if (headingChanges.length > 0) {
		// 	for (const h of headingChanges) {
		// 		await this.updateBacklinksForHeading(file, h.oldText, h.newText);
		// 	}
		// }
  	}



  // Determine the line start/end given a doc string and change indices.
  private getLineRange(docText: string, from: number, to: number, isBefore: boolean) {
    // // `from` and `to` refer to positions in the given docText
    // const start = docText.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
    // let end = docText.indexOf('\n', to);
    // if (end === -1) end = docText.length;
    // return { start, end };
  }

  // --- Backlink updaters ---
  // Update backlinks that reference a block-id ^oldId to ^newId
  private async updateBlockBacklinks(file: TFile, oldId: string, newId: string) {
    // // Only update if oldId is non-empty
    // if (!oldId || oldId === newId) return;

    // const needle = `^${oldId}`;
    // const replacement = `^${newId}`;

    // await this.scanAndReplaceInLinkAnchors(file, (anchorText) => {
    //   // anchorText is the string inside the link after '#', or the block id after '^'
    //   // For block ids we match exact equality
    //   if (anchorText === `^${oldId}`) return `^${newId}`;
    //   if (anchorText === oldId) return newId; // tolerant check if someone referenced without ^
    //   return null;
    // });
  }

  // Update backlinks that reference a heading (either raw text or slug form)
  private async updateHeadingBacklinks(file: TFile, oldHeading: string, newHeading: string) {
    // if (!oldHeading || oldHeading === newHeading) return;

    // const oldSlug = this.headingToSlug(oldHeading);
    // const newSlug = this.headingToSlug(newHeading);

    // // Replace anchors that match either raw heading text or slug form
    // await this.scanAndReplaceInLinkAnchors(file, (anchorText) => {
    //   // anchorText may be e.g. 'My Heading' or 'my-heading' or URL-encoded
    //   if (anchorText === oldHeading || anchorText === decodeURIComponent(oldHeading)) {
    //     return newHeading;
    //   }
    //   if (anchorText === oldSlug || anchorText === decodeURIComponent(oldSlug)) {
    //     return newSlug;
    //   }

    //   // Also tolerate percent-encoded headings inside links
    //   try {
    //     const dec = decodeURIComponent(anchorText);
    //     if (dec === oldHeading) return newHeading;
    //     if (dec === oldSlug) return newSlug;
    //   } catch (e) {
    //     // ignore decode errors
    //   }

    //   return null;
    // });
  }

  // Scan all markdown files that might reference `file` and replace link anchors
  private async scanAndReplaceInLinkAnchors(targetFile: TFile, anchorReplacer: (anchorText: string) => string | null) {
    // // Get a list of candidate files to update. To be conservative and fast,
    // // we only read files that contain a literal '#' + something or '^' + something.
    // // This avoids scanning files that clearly don't contain anchors.

    // const mdFiles = this.app.vault.getMarkdownFiles();

    // for (const f of mdFiles) {
    //   if (f.path === targetFile.path) continue; // skip the file being edited

    //   let content: string;
    //   try {
    //     content = await this.app.vault.read(f);
    //   } catch (e) {
    //     console.error('AutoRenamePlugin: could not read file', f.path, e);
    //     continue;
    //   }

    //   // Quick filter: if content doesn't contain '#' or '^', skip
    //   if (content.indexOf('#') === -1 && content.indexOf('^') === -1) continue;

    //   // Now perform targeted replacements only inside Obsidian-style links.
    //   // Pattern matches [[...#anchor...]] and captures the part after the '#'
    //   const linkPattern = /\[\[([^\]]+?)\]\]/g;
    //   let changed = false;

    //   const newContent = content.replace(linkPattern, (match) => {
    //     // match: [[....]]
    //     // extract the inner content
    //     const inner = match.slice(2, -2);

    //     // detect anchor inside inner: filePart#anchor|alias or ...#^block
    //     const hashIndex = inner.indexOf('#');
    //     if (hashIndex === -1) return match; // no anchor

    //     const beforeHash = inner.slice(0, hashIndex);
    //     // anchor plus optional pipe alias
    //     const afterHash = inner.slice(hashIndex + 1);

    //     let anchorPart = afterHash;
    //     let aliasPart = '';
    //     const pipeIndex = afterHash.indexOf('|');
    //     if (pipeIndex !== -1) {
    //       anchorPart = afterHash.slice(0, pipeIndex);
    //       aliasPart = afterHash.slice(pipeIndex); // include the pipe
    //     }

    //     // Trim whitespace that can appear in links
    //     anchorPart = anchorPart.trim();

    //     // Ask replacer whether to change it; replacer returns new anchor or null
    //     const newAnchor = anchorReplacer(anchorPart);
    //     if (newAnchor == null) return match; // no change

    //     changed = true;
    //     const replacedInner = `${beforeHash}#${newAnchor}${aliasPart}`;
    //     return `[[${replacedInner}]]`;
    //   });

    //   if (changed) {
    //     // write back file with guard flag
    //     this.internalUpdate = true;
    //     try {
    //       await this.app.vault.modify(f, newContent);
    //       console.log(`AutoRenamePlugin: updated backlinks in ${f.path}`);
    //     } catch (e) {
    //       console.error('AutoRenamePlugin: failed writing file', f.path, e);
    //     } finally {
    //       this.internalUpdate = false;
    //     }
    //   }
    // }
  }

  // --- Slug generation (Obsidian-like heuristic) ---
  // This follows the typical normalization used by Obsidian/GFM-style anchors.
  private headingToSlug(heading: string): string {
    if (!heading) return '';

    // 1) Trim and toLower
    let s = heading.trim().toLowerCase();

    // 2) Remove markdown link syntax and inline code (simple approach)
    s = s.replace(/`([^`]*)`/g, '$1');
    s = s.replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1');

    // 3) Remove punctuation except letters, numbers, space, hyphen and underscore
    // Use unicode property escapes for letters and numbers
    // Fallback if environment doesn't support \p{L}
	// FIXME: Better sanitize function that take accented characters into account instead of stripping them out (e.g. "café" should become "café" or "cafe", not "caf")
    try {
      s = s.replace(/[^\p{L}\p{N}\s\-_]/gu, '');
    } catch (e) {
      // eslint-disable-next-line no-useless-escape
      s = s.replace(/[^A-Za-z0-9\s\-_]/g, '');
    }

    // 4) Replace whitespace sequences with single hyphen
    s = s.replace(/\s+/g, '-');

    // 5) Collapse multiple hyphens
    s = s.replace(/-+/g, '-');

    // 6) Trim leading/trailing hyphens
    s = s.replace(/^-+/, '').replace(/-+$/, '');

    return s;
  }
}
