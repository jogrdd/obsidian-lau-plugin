export class MappingError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'MappingError';
    }
}

export type MappingAction<T, U> = {
    action: "changed"|"unchanged",
    toId: string,
    values: Map<T, U>
};

export type MappingActions<T, U> = {
    deleted: Set<T>,
    added: Set<U>,
    changed: Map<T, U>,
    unchanged: Map<T, U>,
};

/**
 * ChangesMapping is a utility class to track changes between two sets of values (e.g. headings or blocks)
 * and attribute them to each other as "changed" or "unchanged".
 */
export class ChangesMapping<T, U> {
    private readonly deleted: Map<string, Set<T>> = new Map();
    private readonly added: Map<string, Set<U>> = new Map();
    private readonly attributed: Map<string, MappingAction<T, U>> = new Map();
    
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
    public getId(value: T|U): string {
        const id = this.ids.get(value);
        if (id === undefined) {
            throw new MappingError('ID not found for value');
        }
        return id;
    };

    public hasUnchanged(sameAs: T|U): boolean {
        const id = this.getId(sameAs);
        const attribution = this.attributed.get(id);
        return attribution?.action === 'unchanged';
    }

    public hasChanged(sameAs: T|U): boolean {
        const id = this.getId(sameAs);
        const attribution = this.attributed.get(id);
        return attribution?.action === 'changed';
    }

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
     * Get the attributed action for a given ID, creating a new attribution if necessary and constraints are provided.
     * 
     * @param id The ID for which to get the attributed action
     * @param constraints Optional constraints to check AND default values for new attribution
     * @returns The attributed action for the given ID
     * @throws MappingError if no attributed action is found and no default constraints are provided
     */
    private attributedAction(id:string, constraints?: Omit<MappingAction<T, U>, 'values'>): MappingAction<T, U> {
        const attribution = this.attributed.get(id);

        if (attribution) {
            // Check that attribution is consistent with constraints, if provided
            if (constraints && attribution.action !== constraints.action) {
                throw new MappingError(`Action "${attribution.action}" does not match existing action "${constraints.action}" for this ID`);
            }
            // Check that attribution ID is consistent with constraints, if provided
            if (constraints && attribution.toId !== constraints.toId) {
                throw new MappingError(`New ID "${attribution.toId}" does not match existing ID "${constraints.toId}"`);
            }

            return attribution;
        }

        // Treat constraints as default values for new attribution
        if (constraints) {
            const newAttribution = { ...constraints, values: new Map<T, U>() };
            this.attributed.set(id, newAttribution);
            return newAttribution;
        }

        throw new MappingError('No attributed action found for this ID');
    }

    /**
     * Get the attributed values map for a given ID, creating a new attribution with the given constraints if necessary.
     * 
     * @param id The ID for which to get the attributed values map
     * @param constraints Optional constraints to check AND default values for new attribution
     * @returns The attributed values map for the given ID
     */
    private attributedMap(id:string, constraints?: Omit<MappingAction<T, U>, 'values'>): Map<T, U> {
        return this.attributedAction(id, constraints).values;
    }

    /**
     * To be called after unsetting an attribution to clean up the attributed map if there are no more values attributed for the given ID
     * This allows to change action for the same ID after unsetting previous attribution
     * 
     * @param id The ID for which to clean up the attributed map
     */
    private attributedClean(id:string) {
        const attribution = this.attributed.get(id);
        if (attribution && attribution.values.size === 0) {
            this.attributed.delete(id);
        }
    }

    /**
     * Initialize the mapping with two sets of values and a function to extract unique IDs for comparison.
     * 
     * @param oldValues The set of old values
     * @param newValues The set of new values
     * @param getId A function to extract a unique ID from a value, used to compare values
     */
    constructor(oldValues: T[], newValues: U[], getId: (value: T|U) => string) {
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
        this.attributedClean(oldId);
    }

    // TODO unsetAll


    public getActions(): MappingActions<T, U> {
        const deleted = new Set<T>();
        for (const set of this.deleted.values()) {
            for (const value of set) {
                deleted.add(value);
            }
        }

        const added = new Set<U>();
        for (const set of this.added.values()) {
            for (const value of set) {
                added.add(value);
            }
        }

        const changed = new Map<T, U>();
        const unchanged = new Map<T, U>();
        for (const attribution of this.attributed.values()) {
            for (const [oldValue, newValue] of attribution.values.entries()) {
                switch (attribution.action) {
                    case 'changed':
                        changed.set(oldValue, newValue);
                        break;

                    case 'unchanged':
                        unchanged.set(oldValue, newValue);
                        break;
                        
                    default:
                        // Safeguard in case more actions are added in the future without updating this method
                        throw new MappingError(`Invalid attribution action "${attribution.action}"`);
                }
            }
        }

        return { deleted, added, changed, unchanged };
    }

    /**
     * Attempts to infer and record a single, unambiguous change between values that were
     * previously recorded as deleted and added.
     *
     * A "single change" is defined as:
     * - exactly one deleted ID that does not also appear in the added IDs, and
     * - exactly one added ID that does not also appear in the deleted IDs, and
     * - each of those IDs has at least one associated value.
     *
     * When these conditions are met, the method assumes that the first value from the
     * deleted ID was changed into the first value from the added ID, and calls
     * {@link setChanged} with those two values. This mutates the internal attribution
     * state and removes the need to treat the values as independently added/deleted.
     *
     * This method should typically be called after all additions and deletions have
     * been recorded, but before consuming the final result via {@link getActions}, in
     * order to upgrade a trivial add/delete pair into a more precise "changed" mapping.
     *
     * @returns {@code true} if exactly one such change could be detected and was
     *          recorded via {@link setChanged}, or {@code false} if no unique change
     *          could be determined and no state was modified.
     * 
     * @throws  MappingError if the inferred change is inconsistent with the current mapping state
     *          TODO Return rich result explaining reason of error/success instead of boolean
     */
    public detectSingleChange(): boolean {
        // Find deleted IDs not in added IDs
        const deletedIds = Array.from(this.deleted.keys()).filter(id => !this.added.has(id));

        // Find added ID not in deleted IDs
        const addedIds = Array.from(this.added.keys()).filter(id => !this.deleted.has(id));

        // If there is exactly one deleted ID and one added ID, we can attribute them to each other as a change
        if (deletedIds.length !== 1 || addedIds.length !== 1) {
            return false;
        }

        const deletedId = deletedIds.first()!;
        const addedId = addedIds.first()!;
        
        const deletedSet = this.deletedSet(deletedId);
        const addedSet = this.addedSet(addedId);

        // Find first value in each set
        const oldValue = deletedSet.values().next().value;
        const newValue = addedSet.values().next().value;

        // If there are no values in either set, we cannot attribute them as a change
        if (!oldValue || !newValue) {
            return false;
        }

        this.setChanged(oldValue, newValue);
        return true;
    }
}