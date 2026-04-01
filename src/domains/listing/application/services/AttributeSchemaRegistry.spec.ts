import { AttributeSchemaRegistry } from './AttributeSchemaRegistry';
import { GameAttributeSchema }    from './GameAttributeSchema';
import { AttributeValueType }     from '../../domain/enums/AttributeValueType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeSchema(gameCode: string): GameAttributeSchema {
  return new GameAttributeSchema({
    gameCode,
    definitions: [
      { key: 'level', type: AttributeValueType.NUMBER, required: true },
    ],
  });
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AttributeSchemaRegistry', () => {
  describe('construction', () => {
    it('creates an empty registry with no arguments', () => {
      const registry = new AttributeSchemaRegistry();
      expect(registry.size).toBe(0);
    });

    it('registers schemas provided in the constructor', () => {
      const registry = new AttributeSchemaRegistry([
        makeSchema('lineage_m'),
        makeSchema('maplestory'),
      ]);
      expect(registry.size).toBe(2);
    });
  });

  describe('get()', () => {
    const registry = new AttributeSchemaRegistry([
      makeSchema('lineage_m'),
      makeSchema('maplestory'),
    ]);

    it('returns the schema for a registered game code', () => {
      const schema = registry.get('lineage_m');
      expect(schema).toBeDefined();
      expect(schema!.gameCode).toBe('lineage_m');
    });

    it('returns undefined for an unregistered game code', () => {
      expect(registry.get('unknown_game')).toBeUndefined();
    });
  });

  describe('has()', () => {
    const registry = new AttributeSchemaRegistry([makeSchema('bns')]);

    it('returns true for a registered game', () => {
      expect(registry.has('bns')).toBe(true);
    });

    it('returns false for an unregistered game', () => {
      expect(registry.has('unknown')).toBe(false);
    });
  });

  describe('gameCodes', () => {
    it('returns all registered game codes', () => {
      const registry = new AttributeSchemaRegistry([
        makeSchema('lineage_m'),
        makeSchema('maplestory'),
        makeSchema('bns'),
      ]);
      expect([...registry.gameCodes].sort()).toEqual(['bns', 'lineage_m', 'maplestory']);
    });

    it('returns empty array for empty registry', () => {
      expect(new AttributeSchemaRegistry().gameCodes).toEqual([]);
    });
  });
});
