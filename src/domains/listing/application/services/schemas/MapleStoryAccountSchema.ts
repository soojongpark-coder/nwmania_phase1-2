import { GameAttributeSchema }  from '../GameAttributeSchema';
import { AttributeValueType }  from '../../../domain/enums/AttributeValueType.enum';

/**
 * MapleStory account listing schema.
 *
 * Defines the required and optional attributes for a MapleStory game
 * account listing. This is a sample schema — each game on the platform
 * would have its own schema file following this pattern.
 *
 * ─── Required attributes ──────────────────────────────────────────────────────
 *
 *   server_name  — the game server the account belongs to
 *   level        — character level (1–300)
 *   job_class    — primary job/class of the main character
 *
 * ─── Optional attributes ──────────────────────────────────────────────────────
 *
 *   equipment_score   — gear score / combat power
 *   collection_score  — collection achievement score
 *   is_premium        — whether the account has premium / MVP status
 *   notable_items     — list of notable items / equips
 */
export const MAPLESTORY_ACCOUNT_SCHEMA = new GameAttributeSchema({
  gameCode: 'maplestory',
  definitions: [
    {
      key:         'server_name',
      type:        AttributeValueType.STRING,
      required:    true,
      description: 'Game server the account belongs to',
      constraints: {
        allowedValues: [
          'Bera', 'Scania', 'Reboot', 'Aurora', 'Elysium',
          'Burning', 'Heroic',
        ],
      },
    },
    {
      key:         'level',
      type:        AttributeValueType.NUMBER,
      required:    true,
      description: 'Main character level',
      constraints: { min: 1, max: 300 },
    },
    {
      key:         'job_class',
      type:        AttributeValueType.STRING,
      required:    true,
      description: 'Primary job/class of the main character',
    },
    {
      key:         'equipment_score',
      type:        AttributeValueType.NUMBER,
      required:    false,
      description: 'Gear score / combat power rating',
      constraints: { min: 0 },
    },
    {
      key:         'collection_score',
      type:        AttributeValueType.NUMBER,
      required:    false,
      description: 'Collection achievement score',
      constraints: { min: 0 },
    },
    {
      key:         'is_premium',
      type:        AttributeValueType.BOOLEAN,
      required:    false,
      description: 'Whether the account has premium / MVP status',
    },
    {
      key:         'notable_items',
      type:        AttributeValueType.STRING_LIST,
      required:    false,
      description: 'List of notable items or equips on the account',
    },
  ],
});
