import { describe, it, expect } from 'vitest';
import { ChangesMapping, MappingError } from './changes';

// Test data types
class OldValue { text: string; constructor(text: string) { this.text = text; } };
class NewValue { text: string; constructor(text: string) { this.text = text; } };
const getHeadingId = (v: OldValue | NewValue) => v.text.trim().replace(/\s+/g, ' ');

describe('MappingError', () => {
    it('should create error with correct name and message', () => {
        const error = new MappingError('Test error message');
        expect(error.name).toBe('MappingError');
        expect(error.message).toBe('Test error message');
        expect(error instanceof Error).toBe(true);
    });
});

describe('ChangesMapping', () => {
    describe('constructor', () => {
        it('should initialize with empty sets and give no result', () => {
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [],
                [],
                getHeadingId
            );
            expect(mapping).toBeDefined();
            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().changed.size).toBe(0);
        });

        it('should initialize with only old values and have them in deleted set', () => {
            const oldHeadings = [
                new OldValue('Old Heading 1'),
                new OldValue('Old Heading 2'),
            ];
            const mapping = new ChangesMapping<OldValue, NewValue>(
                oldHeadings,
                [],
                getHeadingId
            );
            expect(mapping).toBeDefined();
            expect(mapping.getActions().deleted.size).toBe(2);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().changed.size).toBe(0);
        });

        it('should initialize with new values only and have them in added set', () => {
            const newHeadings = [
                new NewValue('New Heading 1'),
                new NewValue('New Heading 2')
            ];
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [],
                newHeadings,
                getHeadingId
            );
            expect(mapping).toBeDefined();
            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(2);
            expect(mapping.getActions().changed.size).toBe(0);
        });

        it('should initialize with both old and new values and have them in deleted and added sets', () => {
            const oldHeadings = [
                new OldValue('Old Heading 1')
            ];
            const newHeadings = [
                new NewValue('New Heading 2')
            ];
            const mapping = new ChangesMapping<OldValue, NewValue>(
                oldHeadings,
                newHeadings,
                getHeadingId
            );
            expect(mapping).toBeDefined();
            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().changed.size).toBe(0);
        });
    });

    describe('setChanged', () => {
        it('should allow change when IDs are different', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.setChanged(oldHeading, newHeading)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().changed.size).toBe(1);

            const entry = mapping.getActions().changed.entries().next().value;
            expect(entry).toBeDefined();
            const [from, to] = entry!;
            expect(from).toBe(oldHeading);
            expect(to).toBe(newHeading);
        });

        it('should disallow change when IDs are the same', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('Old  Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.setChanged(oldHeading, newHeading)).toThrow(MappingError);
            expect(() => mapping.setChanged(oldHeading, newHeading)).toThrow('IDs are the same, expected a change');

            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().changed.size).toBe(0);
        });

        it('should disallow change when old value is not in deleted set', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            const newHeading2 = new NewValue('New Heading'); // Different instance but same ID
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading, newHeading2],
                getHeadingId
            );

            expect(() => mapping.setChanged(oldHeading, newHeading)).not.toThrow();
            expect(() => mapping.setChanged(oldHeading, newHeading2)).toThrow(MappingError);
            expect(() => mapping.setChanged(oldHeading, newHeading2)).toThrow('Old value not available in deleted set');

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().changed.size).toBe(1);
        });

        it('should disallow change when new value is not in added set', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            const oldHeading2 = new OldValue('Old Heading'); // Different instance but same ID
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading, oldHeading2],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.setChanged(oldHeading, newHeading)).not.toThrow();
            expect(() => mapping.setChanged(oldHeading2, newHeading)).toThrow(MappingError);
            expect(() => mapping.setChanged(oldHeading2, newHeading)).toThrow('New value not available in added set');

            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().changed.size).toBe(1);
        });

        it('should allow multiple changes from same old ID', () => {
            const oldHeading1 = new OldValue('Old Heading');
            const oldHeading2 = new OldValue('Old Heading'); // Different instance but same ID
            const newHeading1 = new NewValue('New Heading');
            const newHeading2 = new NewValue('New Heading'); // Different instance but same ID
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading1, oldHeading2],
                [newHeading1, newHeading2],
                getHeadingId
            );

            expect(() => mapping.setChanged(oldHeading1, newHeading1)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().changed.size).toBe(1);

            expect(() => mapping.setChanged(oldHeading2, newHeading2)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().changed.size).toBe(2);
        });
    });

    describe('setUnchanged', () => {
        it('should allow unchanged when IDs are the same', () => {
            const oldHeading = new OldValue('Heading');
            const newHeading = new NewValue('Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.setUnchanged(oldHeading, newHeading)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().unchanged.size).toBe(1);

            const firstEntry = mapping.getActions().unchanged.entries().next().value;
            expect(firstEntry).toBeDefined();
            const [from, to] = firstEntry!;
            expect(from).toBe(oldHeading);
            expect(to).toBe(newHeading);
        });

        it('should disallow unchanged when old and new IDs are different', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.setUnchanged(oldHeading, newHeading)).toThrow(MappingError);
            expect(() => mapping.setUnchanged(oldHeading, newHeading)).toThrow('IDs are different, expected unchanged values to have the same ID');

            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().unchanged.size).toBe(0);
        });

        it('should disallow unchanged when old value is not in deleted set', () => {
            const oldHeading = new OldValue('Heading');
            const newHeading = new NewValue('Heading');
            const newHeading2 = new NewValue('Heading'); // Different instance but same ID
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading, newHeading2],
                getHeadingId
            );

            expect(() => mapping.setUnchanged(oldHeading, newHeading)).not.toThrow();
            expect(() => mapping.setUnchanged(oldHeading, newHeading2)).toThrow(MappingError);
            expect(() => mapping.setUnchanged(oldHeading, newHeading2)).toThrow('Old value not available in deleted set');

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().unchanged.size).toBe(1);
        });

        it('should disallow unchanged when new value is not in added set', () => {
            const oldHeading = new OldValue('Heading');
            const newHeading = new NewValue('Heading');
            const oldHeading2 = new OldValue('Heading'); // Different instance but same ID
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading, oldHeading2],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.setUnchanged(oldHeading, newHeading)).not.toThrow();
            expect(() => mapping.setUnchanged(oldHeading2, newHeading)).toThrow(MappingError);
            expect(() => mapping.setUnchanged(oldHeading2, newHeading)).toThrow('New value not available in added set');

            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().unchanged.size).toBe(1);
        });

        it('should allow marking multiple unchanged pairs with same ID', () => {
            const oldHeading1 = new OldValue('Heading 1');
            const oldHeading2 = new OldValue('Heading 1');
            const newHeading1 = new NewValue('Heading 1');
            const newHeading2 = new NewValue('Heading 1');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading1, oldHeading2],
                [newHeading1, newHeading2],
                getHeadingId
            );

            expect(() => mapping.setUnchanged(oldHeading1, newHeading1)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().unchanged.size).toBe(1);

            expect(() => mapping.setUnchanged(oldHeading2, newHeading2)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().unchanged.size).toBe(2);
        });
    });

    describe('unset', () => {
        it('should unset a previously set changed pair', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            mapping.setChanged(oldHeading, newHeading);
            expect(() => mapping.unset(oldHeading, newHeading)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().changed.size).toBe(0);
        });

        it('should unset a previously set unchanged pair', () => {
            const oldHeading = new OldValue('Heading');
            const newHeading = new NewValue('Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            mapping.setUnchanged(oldHeading, newHeading);
            expect(() => mapping.unset(oldHeading, newHeading)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(1);
            expect(mapping.getActions().added.size).toBe(1);
            expect(mapping.getActions().unchanged.size).toBe(0);
        });

        it('should allow re-setting after unset', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            mapping.setChanged(oldHeading, newHeading);
            mapping.unset(oldHeading, newHeading);
            expect(() => mapping.setChanged(oldHeading, newHeading)).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().changed.size).toBe(1);
        });

        it('should disallow unset when old value was not previously attributed', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.unset(oldHeading, newHeading)).toThrow(MappingError);
            expect(() => mapping.unset(oldHeading, newHeading)).toThrow('No attributed action found for this ID');
        });

        it('should disallow unset when new value does not match attributed value', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading1 = new NewValue('New Heading');
            const newHeading2 = new NewValue('New Heading'); // Other instance with same ID
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading1, newHeading2],
                getHeadingId
            );

            mapping.setChanged(oldHeading, newHeading1);
            expect(() => mapping.unset(oldHeading, newHeading2)).toThrow(MappingError);
            expect(() => mapping.unset(oldHeading, newHeading2)).toThrow('New value does not match existing new value for this attribution');
        });

        it('should disallow unset when old value was not previously attributed', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.unset(oldHeading, newHeading)).toThrow(MappingError);
            expect(() => mapping.unset(oldHeading, newHeading)).toThrow('No attributed action found for this ID');
        });
    });

    describe('complex scenarios', () => {
        it('should handle multiple changes and unchanged items together', () => {
            const old1 = new OldValue('Heading 1');
            const old2 = new OldValue('Old Heading 2');
            const old3 = new OldValue('Heading 3');
            
            const new1 = new NewValue('Heading 1');
            const new2 = new NewValue('New Heading 2');
            const new3 = new NewValue('Heading 3');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [old1, old2, old3],
                [new1, new2, new3],
                getHeadingId
            );

            expect(() => {
                mapping.setUnchanged(old1, new1);
                mapping.setChanged(old2, new2);
                mapping.setUnchanged(old3, new3);
            }).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().unchanged.size).toBe(2);
            expect(mapping.getActions().changed.size).toBe(1);
        });

        it('should handle sequence of set and unset operations', () => {
            const old1 = new OldValue('Old Heading 1');
            const old2 = new OldValue('Old Heading 2');
            const new1 = new NewValue('New Heading 1');
            const new2 = new NewValue('New Heading 2');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [old1, old2],
                [new1, new2],
                getHeadingId
            );

            expect(() => {
                mapping.setChanged(old1, new1);
                mapping.unset(old1, new1);
                mapping.setChanged(old1, new1);
                mapping.setChanged(old2, new2);
                mapping.unset(old2, new2);
                mapping.setChanged(old2, new2);
            }).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().changed.size).toBe(2);
        });

        it('should allow swapping values after unset', () => {
            const old1 = new OldValue('Old Heading 1');
            const old2 = new OldValue('Old Heading 2');
            const new1 = new NewValue('New Heading 1');
            const new2 = new NewValue('New Heading 2');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [old1, old2],
                [new1, new2],
                getHeadingId
            );

            expect(() => {
                mapping.setChanged(old1, new1);
                mapping.unset(old1, new1);
                mapping.setChanged(old1, new2);
                mapping.setChanged(old2, new1);
            }).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(0);
            expect(mapping.getActions().changed.size).toBe(2);

            const changed = mapping.getActions().changed;
            expect(changed.get(old1)).toBe(new2);
            expect(changed.get(old2)).toBe(new1);
        });

        it('should maintain consistency when attribution changes action type', () => {
            const oldHeading = new OldValue('Heading');
            const newHeading1 = new NewValue('New Heading 1');
            const newHeading2 = new NewValue('Heading'); // Same ID as oldHeading
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading1, newHeading2],
                getHeadingId
            );

            expect(() => {
                mapping.setChanged(oldHeading, newHeading1);
                mapping.unset(oldHeading, newHeading1);
                mapping.setUnchanged(oldHeading, newHeading2);
            }).not.toThrow();

            expect(mapping.getActions().deleted.size).toBe(0);
            expect(mapping.getActions().added.size).toBe(1); // newHeading1 is still in added set since it was unset, but not in changed
            expect(mapping.getActions().changed.size).toBe(0);
            expect(mapping.getActions().unchanged.size).toBe(1);
        });

        it('should handle empty mapping after all items are attributed', () => {
            const old1 = new OldValue('Heading 1');
            const new1 = new NewValue('Heading 1');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [old1],
                [new1],
                getHeadingId
            );

            mapping.setUnchanged(old1, new1);
            
            // After attribution, trying to set again should fail since items are no longer in deleted/added sets
            expect(() => mapping.setUnchanged(old1, new1)).toThrow(MappingError);
            expect(() => mapping.setUnchanged(old1, new1)).toThrow('Old value not available in deleted set');
        });
    });

    describe('edge cases', () => {
        it('should disallow any action when old value is unknown', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            const unknownHeading = new OldValue('Old Heading'); // Different instance but same ID
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.setChanged(unknownHeading, newHeading)).toThrow(MappingError);
            expect(() => mapping.setChanged(unknownHeading, newHeading)).toThrow('ID not found for value');
            expect(() => mapping.setUnchanged(unknownHeading, newHeading)).toThrow(MappingError);
            expect(() => mapping.setUnchanged(unknownHeading, newHeading)).toThrow('ID not found for value');
            expect(() => mapping.unset(unknownHeading, newHeading)).toThrow(MappingError);
            expect(() => mapping.unset(unknownHeading, newHeading)).toThrow('ID not found for value');
        });

        it('should disallow any action when new value is unknown', () => {
            const oldHeading = new OldValue('Old Heading');
            const newHeading = new NewValue('New Heading');
            const unknownHeading = new NewValue('New Heading'); // Different instance but same ID
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [oldHeading],
                [newHeading],
                getHeadingId
            );

            expect(() => mapping.setChanged(oldHeading, unknownHeading)).toThrow(MappingError);
            expect(() => mapping.setChanged(oldHeading, unknownHeading)).toThrow('ID not found for value');
            expect(() => mapping.setUnchanged(oldHeading, unknownHeading)).toThrow(MappingError);
            expect(() => mapping.setUnchanged(oldHeading, unknownHeading)).toThrow('ID not found for value');
            expect(() => mapping.unset(oldHeading, unknownHeading)).toThrow(MappingError);
            expect(() => mapping.unset(oldHeading, unknownHeading)).toThrow('ID not found for value');
        });

        it('should handle values with special characters', () => {
            const old1 = new OldValue('⚠️ Heading');
            const new1 = new NewValue('✅ Heading');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [old1],
                [new1],
                getHeadingId
            );

            expect(() => mapping.setChanged(old1, new1)).not.toThrow();
        });

        it('should handle empty string IDs', () => {
            const old1 = new OldValue('');
            const new1 = new NewValue('');
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [old1],
                [new1],
                getHeadingId
            );

            // Both have same (empty) ID, so can be marked as unchanged
            expect(() => mapping.setUnchanged(old1, new1)).not.toThrow();
        });

        it('should handle very long text', () => {
            const old1 = new OldValue(('h'.repeat(1000) + '1'));
            const new1 = new NewValue(('h'.repeat(1000) + '2'));
            
            const mapping = new ChangesMapping<OldValue, NewValue>(
                [old1],
                [new1],
                getHeadingId
            );

            expect(() => mapping.setChanged(old1, new1)).not.toThrow();
        });
    });
});
