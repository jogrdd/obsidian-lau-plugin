import {Plugin, TFile, FileView, App, parseLinktext, LinkCache, BlockCache, HeadingCache, Pos, CachedMetadata, stripHeadingForLink, LinkValue} from 'obsidian';
import {DEFAULT_SETTINGS, LauPluginSettings, LauSettingTab} from "./settings";
import { EditorView, ViewUpdate } from '@codemirror/view';
import { Extension, Text } from '@codemirror/state';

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

class TrackedFile {
    /**
     * The file being tracked for changes
     */
    target: TFile;

    /**
     * Tracked headings in this file
     */
    headings: TrackedHeading[];

    /**
     * Tracked blocks in this file
     */
    blocks: TrackedBlock[];

    constructor(target: TFile) {
        if (!TrackedFile.isValid(target)) {
            throw new Error('Invalid file type for tracking, only markdown files are tracked');
        }

        this.target = target;
        this.headings = [];
        this.blocks = [];
    }

    public static isValid(target: TFile): boolean {
        return target.extension === 'md';
    }
}

class MappingError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'MappingError';
    }
}

type ChangeAction<T, U> = { action: "changed"|"unchanged", toId: string, values: Map<T, U> };

/**
 * ChangesMapping is a utility class to track changes between two sets of values (e.g. headings or blocks)
 * and attribute them to each other as "changed" or "unchanged".
 */
class ChangesMapping<T, U> {
    private readonly deleted: Map<string, Set<T>> = new Map();
    private readonly added: Map<string, Set<U>> = new Map();
    private readonly attributed: Map<string, ChangeAction<T, U>> = new Map();
    
    /**
     * IDs cache
     */
    private readonly ids: Map<T|U, string> = new Map();

    /**
     * A function to extract a unique ID from a value, used to compare values
     * 
     * @param value The value to extract ID from
     * @returns The unique ID for the value
     * @throws MappingError if the ID is not found for the value
     */
    private getId(value: T|U) {
        const id = this.ids.get(value);
        if (!id) {
            throw new MappingError('ID not found for value');
        }
        return id;
    };

    /**
     * Get the set of deleted values for a given ID, creating a new set if necessary.
     * 
     * @param id The ID for which to get the deleted set
     * @param defaultFactory A factory function to create a new set if none exists
     * @returns The set of deleted values for the given ID
     * @throws MappingError if no deleted values are found and no default factory is provided
     */
    private deletedSet(id:string, defaultFactory?: () => Set<T>): Set<T> {
        const set = this.deleted.get(id);
        if (set) {
            return set;
        }

        if (defaultFactory) {
            const newSet = defaultFactory();
            this.deleted.set(id, newSet);
            return newSet;
        }

        throw new MappingError('No deleted values found for ID');
    }

    /**
     * Get the set of added values for a given ID, creating a new set if necessary.
     * 
     * @param id The ID for which to get the added set
     * @param defaultFactory A factory function to create a new set if none exists
     * @returns The set of added values for the given ID
     * @throws MappingError if no added values are found and no default factory is provided
     */
    private addedSet(id:string, defaultFactory?: () => Set<U>): Set<U> {
        const set = this.added.get(id);
        if (set) {
            return set;
        }

        if (defaultFactory) {
            const newSet = defaultFactory();
            this.added.set(id, newSet);
            return newSet;
        }

        throw new MappingError('No added values found for ID');
    }

    /**
     * Get the attributed action for a given ID, creating a new attribution if necessary and constrains are provided.
     * 
     * @param id The ID for which to get the attributed action
     * @param constraints Optional constraints to check AND default values for new attribution
     * @returns The attributed action for the given ID
     * @throws MappingError if no attributed action is found and no default constraints are provided
     */
    private attributedAction(id:string, constraints?: Omit<ChangeAction<T, U>, 'values'>): ChangeAction<T, U> {
        const attribution = this.attributed.get(id);

        if (attribution) {
            // Check that attribution is consistent with constrains, if provided
            if (constraints && attribution.action !== constraints.action) {
                throw new MappingError(`Action "${attribution.action}" does not match existing action "${constraints.action}" for this ID`);
            }
            // Check that attribution ID is consistent with constrains, if provided
            if (constraints && attribution.toId !== constraints.toId) {
                throw new MappingError(`New ID "${attribution.toId}" does not match existing ID "${constraints.toId}"`);
            }

            return attribution;
        }

        // Treat constrains as default values for new attribution
        if (constraints) {
            const newAttribution = { ...constraints, values: new Map<T, U>() };
            this.attributed.set(id, newAttribution);
            return newAttribution;
        }

        throw new MappingError('No attributed action found for this ID');
    }

    private attributedMap(id:string, constrains?: Omit<ChangeAction<T, U>, 'values'>): Map<T, U> {
        return this.attributedAction(id, constrains).values;
    }

    /**
     * Initialize the mapping with two sets of values and a function to extract unique IDs for comparison.
     * 
     * @param oldValues The set of old values
     * @param newValues The set of new values
     * @param getId A function to extract a unique ID from a value, used to compare values
     */
    constructor(oldValues: Set<T>, newValues: Set<U>, getId: (value: T|U) => string) {
        this.getId = getId;

        // Populate old values to deleted set
        for (const value of oldValues) {
            const id = getId(value);

            // Save ID
            this.ids.set(value, id);

            // Add value to deleted set
            this.deletedSet(id, () => new Set()).add(value);
        }

        // Populate new values to added set
        for (const value of newValues) {
            const id = getId(value);

            // Save ID
            this.ids.set(value, id);

            // Add value to added set
            this.addedSet(id, () => new Set()).add(value);
        }
    }

    /**
     * Move a pair of old and new values from deleted and added sets to attributed map with action "changed",
     * indicating that they represent a change of the same entity.
     * 
     * The method performs several checks to ensure consistency of the mapping:
     * - The old and new values must be different
     * - The old value must be present in the deleted set and the new value must be present in the added set
     * - Same old value must not be already attributed to another new value
     * - If same value was already attributed, it must have been a "changed" action.
     * 
     * @param oldValue The old value that was marked deleted
     * @param newValue The new value that was marked added
     * @throws MappingError if the mapping is inconsistent or invalid
     */
    public setChanged(oldValue: T, newValue: U) {
        const oldId = this.getId(oldValue);
        const newId = this.getId(newValue);

        // Check that IDs are different, otherwise it's not a change
        if (oldId === newId) {
            throw new MappingError('IDs are the same, expected a change');
        }

        const deletedValues = this.deletedSet(oldId);
        const addedValues = this.addedSet(newId);

        // Check that old value is in deleted set
        if (!deletedValues.has(oldValue)) {
            throw new MappingError('Old value not available in deleted set');
        }

        // Check that new value is in added set
        if (!addedValues.has(newValue)) {
            throw new MappingError('New value not available in added set');
        }

        const attributedValues = this.attributedMap(oldId, { action: "changed", toId: newId });

        // Move values from deleted and added sets to attributed map
        attributedValues.set(oldValue, newValue);
        deletedValues.delete(oldValue);
        addedValues.delete(newValue);
    }

    /**
     * Mark a pair of old and new values as unchanged, indicating that they represent the same entity.
     * 
     * The method performs several checks to ensure consistency of the mapping:
     * - The old and new values must have the same ID
     * - The old value must be present in the deleted set and the new value must be present in the added set
     * - Same old value must not be already attributed to another new value
     * - If same value was already attributed, it must have been an "unchanged" action.
     * 
     * @param oldValue The old value that was marked deleted
     * @param newValue The new value that was marked added
     * @throws MappingError if the mapping is inconsistent or invalid
     */
    public setUnchanged(oldValue: T, newValue: U) {
        const oldId = this.getId(oldValue);
        const newId = this.getId(newValue);

        // Check that IDs are the same, otherwise it's not an unchanged value
        if (oldId !== newId) {
            throw new MappingError('IDs are different, expected unchanged values to have the same ID');
        }

        const deletedValues = this.deletedSet(oldId);
        const addedValues = this.addedSet(newId);

        // Check that old value is in deleted set
        if (!deletedValues.has(oldValue)) {
            throw new MappingError('Old value not available in deleted set');
        }

        // Check that new value is in added set
        if (!addedValues.has(newValue)) {
            throw new MappingError('New value not available in added set');
        }

        const attributions = this.attributedMap(oldId, { action: "unchanged", toId: newId });

        // Move values from deleted and added sets to attributed map
        attributions.set(oldValue, newValue);
        deletedValues.delete(oldValue);
        addedValues.delete(newValue);
    }

    /**
     * Unmark a pair of old and new values from attributed map and move them back to deleted and added sets
     * 
     * The method performs several checks to ensure consistency of the mapping:
     * - The old value must be currently attributed to the new value
     * - The new value must be the same as currently attributed value for the old value
     * 
     * @param oldValue The old value that was marked deleted
     * @param newValue The new value that was marked added
     * @throws MappingError if the mapping is inconsistent or invalid
     */
    public unset(oldValue: T, newValue: U) {
        const oldId = this.getId(oldValue);
        const newId = this.getId(newValue);

        const attributedValues = this.attributedMap(oldId);
        const attributedValue = attributedValues.get(oldValue);

        // Check that old value is currently attributed to the new value
        if (!attributedValue) {
            throw new MappingError('Old value not found in this attribution');
        }

        // Check that new value is the same as currently attributed value, otherwise it's an inconsistent mapping
        if (newValue !== attributedValue) {
            throw new MappingError('New value does not match existing new value for this attribution');
        }

        // Fetch deleted and added sets BEFORE modifying attributed map, to ensure consistent state in case of error
        const deletedValues = this.deletedSet(oldId);
        const addedValues = this.addedSet(newId);

        // Move values back from attributed map to deleted and added sets
        deletedValues.add(oldValue);
        addedValues.add(newValue);
        attributedValues.delete(oldValue);
    }
}

interface TrackedHeading extends HeadingCache {
    /**
     * Backlinks that point to this heading
     */
    backlinks: BacklinkCache[]; // TODO Change to Map<TFile, BacklinkCache> to avoid iterating all backlinks
}

interface TrackedBlock extends BlockCache {
    /**
     * Backlinks that point to this block
     */
    backlinks: BacklinkCache[]; // TODO Change to Map<TFile, BacklinkCache> to avoid iterating all backlinks
}

interface BacklinkCache extends LinkCache, ReturnType<typeof parseLinktext> {
    /**
     * Link file origin
     */
    source: TFile;

    target: TFile; // TODO, move target to wrapping Map key?
}

type ChangeData = {
    fromA: number;
    toA: number;
    fromB: number;
    toB: number;
    inserted: Text
};

/**
 * LauPlugin - Obsidian plugin that automatically updates backlinks when headings or block IDs change.
 * 
 * This plugin monitors changes to markdown files and updates all references (backlinks) to renamed
 * headings or block IDs across the vault. It provides two mechanisms for detecting changes:
 * 1. Editor update listener - catches real-time edits in the active file by installing a CodeMirror extension
 * 2. Metadata cache listener - acts as fallback to detect cache changes
 * 
 * @remarks
 * The plugin currently has several limitations:
 * - Doesn't handle links in frontmatter
 * - Cannot handle complex changes (multiple heading/block changes simultaneously)
 * - Uses heuristics that may be inaccurate for certain edge cases
 * - Has delays between actual edits and cache updates that may cause missed changes
 * 
 * @example
 * When a user edits a heading from `## Old Heading` to `## New Heading`, the plugin will automatically
 * update all internal links like `[[note#Old Heading]]` to `[[note#New Heading]]`.
 * 
 * @internal
 * Future improvements tracked in TODO comments:
 * - Implement tracking for non-active files to support wider backlink updates
 * - Improve change detection for complex multi-edit scenarios
 * - Filter heading/block tracking to only track linked items
 * - Group file writes to prevent multiple writes to same file
 * 
 * @see {@link https://obsidian.md} Obsidian documentation
 */
export default class LauPlugin extends Plugin {
	settings: LauPluginSettings;

  	private internalUpdate = false; // guard to avoid recursive writes
  	private cmExtension: Extension; // the CodeMirror extension for listening to editor updates
	private activeFile: TFile | null = null; // track the currently active file

    // Using a map will allow to track files changes made outside of the editor (e.g. by other plugins or programmatically)
    private trackedFiles: Map<TFile, TrackedFile> = new Map(); // track files with their headings, blocks and backlinks data

    // Deferred updates to be processed after cache is updated, to handle cache update delays and prevent missing changes
    private deferredUpdates: Map<TFile, Set<TFile>> = new Map();

	private setActiveFile(file: TFile | null) {

        // We only track markdown files, since our plugin is about updating markdown links
        if (!file || !TrackedFile.isValid(file)) {
            console.debug('Invalid file type, only markdown files are tracked', {file});
            this.activeFile = null;
            return;
        }

        this.updateTrackedFile(file);
        this.activeFile = file;
            
        console.debug('Active file set:', {activeFile: this.activeFile});
	}

    private updateTrackedFile(file: TFile) {
        const trackedFile = this.trackedFiles.get(file) ?? new TrackedFile(file);
        const sourceFiles: TFile[] = [];
		
        // Fetch backlinks for the tracked file
        const vault = this.app.vault;
        const metadataCache = this.app.metadataCache;

        const linksData = vault.getMarkdownFiles().flatMap(source => {
            // For each markdown file in the vault, get its links and filter those that point to the tracked file
            const cache = metadataCache.getFileCache(source);
            const links = cache?.links ?? [];
            // const frontmatterLinks = cache?.frontmatterLinks ?? []; TODO Handle links in frontmatter as well, but they miss position so they might need to be processed separatly

            const backlinks = links.map(link => {
                const parsed = parseLinktext(link.link);
                const target = metadataCache.getFirstLinkpathDest(parsed.path, source.path);
                return { link, parsed, target };
            }).filter(link => link.target === file).map(link => ({ source, target: link.target, ...link.link, ...link.parsed } as BacklinkCache));

            if (backlinks.length > 0) {
                sourceFiles.push(source);
            }

            return backlinks;
        });

        const cache = metadataCache.getFileCache(file);
        const headings = cache?.headings?.map(heading => {
            const links = linksData.filter(link => {
                if (link.subpath.startsWith('#^')) return false; // skip block links
                if (!link.subpath.startsWith('#')) return false; // skip non-heading links

                return stripHeadingForLink(link.subpath) === stripHeadingForLink(heading.heading); // TODO Deduplicate/Move comparison logic
            });
            return {...heading, backlinks: links} as TrackedHeading;
        });

        const blocks = Object.values(cache?.blocks ?? {}).map(block => {
            const links = linksData.filter(link => link.subpath === `#^${block.id}`);
            return {...block, backlinks: links} as TrackedBlock;
        });

        trackedFile.headings = headings ?? [];
        trackedFile.blocks = blocks ?? [];
        this.trackedFiles.set(file, trackedFile);
        console.debug('Tracked file updated:', {file, trackedFiles: Array.from(this.trackedFiles.entries()), sourceFiles});

        // We also want to track source files that link to the active file, to be able to update their backlinks when needed
        sourceFiles.filter(sf => !this.trackedFiles.has(sf)).forEach(this.updateTrackedFile.bind(this));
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

            this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
                if (file instanceof TFile && this.trackedFiles.has(file)) {
                    this.updateTrackedFile(file);
                }
            }));
            
            this.registerEvent(metadataCache.on('deleted', (file, prevCache) => {
                this.trackedFiles.delete(file);
                this.deferredUpdates.delete(file);
                 console.debug('File deleted, removed from tracked files:', {file, prevCache, trackedFiles: this.trackedFiles});
            }));
        });
	}

	onunload() {
        // Remove tracked files data
        this.trackedFiles.clear();
        this.deferredUpdates.clear();

        // TODO Unregister CodeMirror extension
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
        const trackedFile = this.trackedFiles.get(file); // Access tracked data to ensure it's up to date before comparing with cache data
        if (!trackedFile) {
            console.warn('Cache changed for non-tracked file, ignoring...', {file});
            return;
        }

        const headings = cache?.headings ?? []; // TODO Filter out headings that are not actually linked to by backlinks, to avoid tracking unnecessary data
        const blocks = Object.values(cache?.blocks ?? {}); // TODO Same for blocks, only track blocks that are actually linked to by backlinks, to avoid tracking unnecessary data
        
        // First simple approach: handle change of single heading or block edit by comparing with tracked active file data
        const newHeadings = headings.filter(h => !trackedFile.headings.some(ah => ah.heading === h.heading));
        const deletedHeadings = trackedFile.headings.filter(ah => !headings.some(h => h.heading === ah.heading));
        const newBlocks = blocks.filter(b => !trackedFile.blocks.some(ab => ab.id === b.id));
        const deletedBlocks = trackedFile.blocks.filter(ab => !blocks.some(b => b.id === ab.id));
        console.debug('Cache changed event:', {file, data, headings, blocks, newHeadings, deletedHeadings, newBlocks, deletedBlocks});

        // TODO Group changes by source file instead of heading/block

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

        // Process any deferred updates for this file (e.g. from editor updates that we might have missed during the cache update delay)
        const deferredUpdates = this.deferredUpdates.get(file);
        console.debug('Processing deferred updates for file...', {file, deferredUpdates});
        deferredUpdates?.forEach(this.updateTrackedFile.bind(this));
        this.deferredUpdates.delete(file);
    }
    
    /**
     * Handles CodeMirror document updates for the active file and detects heading/block-id edits
     * in order to update backlinks. This method is intended to run on actual document changes
     * and relies on the currently tracked `activeFile` context to resolve backlinks.
     *
     * @param activeFile - The tracked active file metadata (target file, headings, blocks, backlinks).
     * @param update - The CodeMirror view update containing the document changes.
     * @returns A promise that resolves when any detected backlink updates are processed.
     */
	private async handleEditorUpdate(activeFile: TFile, update: ViewUpdate) {
		// const file = activeFile.target; // Tracked active file that is being edited
        // const backlinks = activeFile.backlinks; // Backlinks that point to this file

        // // Check if heading or blocks has changed
        // // FIXME Failed because not available yet
        // const metadataCache = this.app.metadataCache;
        // const headings = metadataCache.getFileCache(activeFile.target)?.headings ?? [];
        // const blocks = Object.values(metadataCache.getFileCache(activeFile.target)?.blocks ?? {});
        // console.debug('Checking for changes in headings and blocks...', {headings, blocks});
        return; // TEMP

		// We'll compare the "before" and "after" document strings TODO Is it really needed??? Can we just analyze the changes directly?
		// const before = update.startState.doc.toString();
		// const after = update.state.doc.toString();
        // const transactions = update.transactions;

		// // Iterate each atomic change (could be multiple for a single transaction) FIXME Use .map() instead
		// const changes: ChangeData[] = [];
		// update.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
		// 	changes.push({ fromA, toA, fromB, toB, inserted });

        //     // Detect if change touches a block
        //     const blocks = activeFile.blocks.filter(block => {
        //         // We need to check if block ID is being edited, which is teh string " ^{block-id}\n\n" at the end of a block
        //         // FIXME, Doesn't work because block ID can also be followed by any number of spaces after first newline.
        //         // Therefore, we must read the document after end.offset that match /^\s*$/ to find the actual block ID end position.
        //         const idStart = block.position.end.offset - block.id.length - 1; // " ^" + id + "\n"

        //         const lineStart = update.startState.doc.lineAt(block.position.start.offset);
        //         const lineEnd = update.startState.doc.lineAt(block.position.end.offset);
        //         const nextLine = update.startState.doc.line(lineEnd.number + 1);
        //         const idEnd = nextLine.to;

        //                 // TEMP Check
        //         console.debug('Checking block change:', {block, id_start: idStart, id_end: idEnd, lineStart, lineEnd, nextLine, change: {fromA, toA, fromB, toB}, inserted});

        //         // block.position is {start, end} in the document; check if change overlaps
        //         const blockStart = block.position.start.offset;
        //         const blockEnd = block.position.end.offset;
        //         return (fromA < blockEnd && toA > blockStart) || (fromB < blockEnd && toB > blockStart);
        //     });
		// });

		// console.debug('Document changes detected:', {activeFile, changes, update});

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

    // match [[Path#Sub path]] or [[Path#Sub Path|Alias]]
    private static readonly WIKI_LINK_RE = /^\[\[(?<path>[^\]#]+)?(#(?<block>\^)?(?<subpath>[^\|\]]+))?(|(?<alias>[\]]+))?\]\]$/d;

    // match [Alias](Path#Sub%20Path) or [](Path#Sub%20Path)
    private static readonly MARKDOWN_LINK_RE = /^\[(?<alias>[^\]]+)?\]\((?<path>[^\)#]+)?(#(?<block>\^)?(?<subpath>[^\)]*?))?\)$/d;

    /**
     * Replace the subpath of a link with a new subpath.
     * The original link can be in wiki link format ([[Path#Subpath|Alias]]) or markdown link format ([Alias](Path#Subpath)).
     * 
     * @param original The original link string.
     * @param newSubpath The new subpath to replace in the link.
     * @returns The updated link string or null if the format is unrecognized.
     */
    private replaceOriginalLink(original: string, newSubpath: string): string | null {
        // Try wiki link format first
        const matchWikiLink = original.match(LauPlugin.WIKI_LINK_RE);
        if (matchWikiLink) {
            const [start, end] = matchWikiLink.indices?.groups?.subpath ?? [];
            if (start === undefined || end === undefined) return original; // Subpath might not exists even if regexp matches

            return original.slice(0, start) + newSubpath + original.slice(end);
        }

        // Try markdown link format if not matched wiki link
        const matchMarkdownLink = original.match(LauPlugin.MARKDOWN_LINK_RE);
        if (matchMarkdownLink) {
            const [start, end] = matchMarkdownLink.indices?.groups?.subpath ?? [];
            if (start === undefined || end === undefined) return original; // Subpath might not exists even if regexp matches

            // We need to encode the newSubpath for markdown links, since they may contain characters that are not allowed in URLs
            const encodedSubpath = encodeURIComponent(newSubpath);
            return original.slice(0, start) + encodedSubpath + original.slice(end);
        }

        // not a recognized link format, return null
        return null;
    }

    /**
     * Parse a link string and extract its components.
     * 
     * Supports both wiki link format ([[Path#Subpath|Alias]]) and markdown link format ([Alias](Path#Subpath)).
     * The parsing attempts to follow Obsidian's link syntax rules but may not cover all cases.
     * Especially, it does not assert that block IDs are valid (e.g. not composed of invalid characters).
     * 
     * @param original The original link string.
     * @returns An object containing the parsed components or null if the format is unrecognized.
     */
    private parseOriginalLink(original: string): {path: string | undefined, heading: string | undefined, block: string | undefined, alias: string | undefined, type: "wiki" | "markdown"} | null {
        // Try wiki link format first
        const matchesWikiLink = LauPlugin.WIKI_LINK_RE.exec(original);
        if (matchesWikiLink) {
            const groups = matchesWikiLink.groups;
            const isBlock = groups?.block === '^';

            return {
                path: groups?.path,
                heading: isBlock ? undefined : groups?.subpath, 
                block: isBlock ? groups?.subpath : undefined,
                alias: groups?.alias,
                type: "wiki",
            };
        }

        // Try markdown link format if not matched wiki link
        const matchesMarkdownLink = LauPlugin.MARKDOWN_LINK_RE.exec(original);
        if (matchesMarkdownLink) {
            const groups = matchesMarkdownLink.groups;
            const isBlock = groups?.block === '^';

            // decode file path and heading if present, since markdown links may have percent-encoded paths
            const file = groups?.path ? decodeURIComponent(groups.path) : undefined;
            const subpath = groups?.subpath ? decodeURIComponent(groups.subpath) : undefined;

            return {
                path: file,
                heading: isBlock ? undefined : subpath,
                block: isBlock ? subpath : undefined,
                alias: groups?.alias,
                type: "markdown"
            };
        }

        // not a recognized link format
        return null;
    }

    // Update backlinks that reference a heading (either raw text or slug form)
    private updateHeadingBacklinks(file: TFile, oldHeading: string, newHeading: string) {
        const trackedFile = this.trackedFiles.get(file);
        if (!trackedFile) {
            console.warn('Trying to update backlinks for non-tracked file, skipping...', {target: file});
            return;
        }

        // Tracked file is not updated yet and still contain old headings data, so we can use it to find backlinks that point to the old heading
        const headingBacklinks = trackedFile.headings.filter(h => h.heading === oldHeading).flatMap(h => h.backlinks) ?? [];
        console.debug('Updating heading backlinks...', {source: file, oldHeading, newHeading, headingBacklinks});

        headingBacklinks.forEach(backlink => {
            const target = backlink.target;
            const source = backlink.source;
            const heading = stripHeadingForLink(oldHeading);
            const link = stripHeadingForLink(backlink.subpath);
            if (link !== heading) {
                // Should not happen since we filter backlinks for the heading, but just in case to avoid false positives
                console.warn('Backlink does not match expected heading, skipping...', {backlink, heading, link, oldHeading});
                return;
            }

            // Update heading
            const linkOriginal = backlink.original;
            const newLinkOriginal = this.replaceOriginalLink(linkOriginal, stripHeadingForLink(newHeading));

            if (!newLinkOriginal) {
                console.warn('Could not parse original link for backlink, skipping...', {backlink, linkOriginal});
                return;
            }
            
            console.debug('Updating backlink...', {source, target, linkOriginal, newLinkOriginal});

            const line = backlink.position.start.line; // TODO Check single line
            source.vault.process(source, (content) => {
                // TODO Group by source to prevent multiple writes to the same file
                const lines = content.split('\n');
                const lineText = lines[line];
                if (!lineText) {
                    console.warn('Could not find line for backlink, skipping...', {source, content, line});
                    return content;
                }

                // Replace the old heading in the line with the new heading (only the first occurrence, to avoid replacing other anchors on the same line)
                const updatedLine = lineText.replace(linkOriginal, newLinkOriginal);
                lines[line] = updatedLine;
                const updatedContent = lines.join('\n');

                console.debug('Updating source file...', {source, content, updatedContent});
                return updatedContent;
            });

            // Defer update of tracked file
            const deferred = this.deferredUpdates.get(source) ?? new Set();
            deferred.add(target);
            this.deferredUpdates.set(source, deferred);
            console.debug('Deferred update scheduled for source file:', {source, target});
        });
    }

    // Update backlinks that reference a block-id ^oldId to ^newId
    private async updateBlockBacklinks(file: TFile, oldId: string, newId: string) {
        const trackedFile = this.trackedFiles.get(file);
        if (!trackedFile) {
            console.warn('Trying to update backlinks for non-tracked file, skipping...', {target: file});
            return;
        }

        // Tracked file is not updated yet and still contain old blocks data, so we can use it to find backlinks that point to the old block ID
        const blockBacklinks = trackedFile.blocks.filter(b => b.id === oldId).flatMap(b => b.backlinks) ?? [];
        console.debug('Updating block backlinks...', {source: file, oldId, newId, blockBacklinks});

        blockBacklinks.forEach(backlink => {
            const target = backlink.target;
            const source = backlink.source;
            const linkOriginal = backlink.original;
            const newLinkOriginal = this.replaceOriginalLink(linkOriginal, newId);

            if (!newLinkOriginal) {
                console.warn('Could not parse original link for backlink, skipping...', {backlink, linkOriginal});
                return;
            }
            
            console.debug('Updating backlink...', {source, target, linkOriginal, newLinkOriginal});

            const line = backlink.position.start.line; // TODO Check single line
            source.vault.process(source, (content) => {
                // TODO Group by source to prevent multiple writes to the same file
                const lines = content.split('\n');
                const lineText = lines[line];
                if (!lineText) {
                    console.warn('Could not find line for backlink, skipping...', {source, content, line});
                    return content;
                }

                // Replace the old block ID in the line with the new block ID (only the first occurrence, to avoid replacing other block IDs on the same line)
                const updatedLine = lineText.replace(linkOriginal, newLinkOriginal);
                lines[line] = updatedLine;
                const updatedContent = lines.join('\n');

                console.debug('Updating source file...', {source, content, updatedContent});
                return updatedContent;
            });

            // Defer update of tracked file
            const deferred = this.deferredUpdates.get(source) ?? new Set();
            deferred.add(target);
            this.deferredUpdates.set(source, deferred);
            console.debug('Deferred update scheduled for source file:', {source, target});
        });
    }
}
