import {
  createTimelineEntry,
  reconstitueTimelineEntry,
  DisputeTimelineEntry,
  DisputeTimelineEntrySnapshot,
} from './DisputeTimelineEntry';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('DisputeTimelineEntry', () => {
  describe('createTimelineEntry()', () => {
    it('creates an entry with auto-generated ID', () => {
      const entry = createTimelineEntry('DISPUTE_RAISED', 'usr_buyer');
      expect(entry.id).toMatch(UUID_V4);
    });

    it('stores the action and actorId', () => {
      const entry = createTimelineEntry('REVIEW_STARTED', 'admin_1');
      expect(entry.action).toBe('REVIEW_STARTED');
      expect(entry.actorId).toBe('admin_1');
    });

    it('stores an optional note', () => {
      const entry = createTimelineEntry('NOTE_ADDED', 'admin_1', 'Awaiting seller response');
      expect(entry.note).toBe('Awaiting seller response');
    });

    it('leaves note undefined when not provided', () => {
      const entry = createTimelineEntry('CANCELLED', 'usr_buyer');
      expect(entry.note).toBeUndefined();
    });

    it('sets createdAt to a recent timestamp', () => {
      const before = new Date();
      const entry  = createTimelineEntry('DISPUTE_RAISED', 'usr_buyer');
      const after  = new Date();
      expect(entry.createdAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(entry.createdAt.getTime()).toBeLessThanOrEqual(after.getTime());
    });

    it('generates unique IDs', () => {
      const a = createTimelineEntry('DISPUTE_RAISED', 'usr_buyer');
      const b = createTimelineEntry('DISPUTE_RAISED', 'usr_buyer');
      expect(a.id).not.toBe(b.id);
    });
  });

  describe('reconstitueTimelineEntry()', () => {
    it('reconstitutes from a snapshot', () => {
      const original = createTimelineEntry('EVIDENCE_SUBMITTED', 'usr_seller', 'Screenshot attached');
      const snapshot: DisputeTimelineEntrySnapshot = {
        id:        original.id,
        action:    original.action,
        actorId:   original.actorId,
        note:      original.note,
        createdAt: original.createdAt,
      };
      const restored = reconstitueTimelineEntry(snapshot);
      expect(restored.id).toBe(original.id);
      expect(restored.action).toBe(original.action);
      expect(restored.actorId).toBe(original.actorId);
      expect(restored.note).toBe(original.note);
    });

    it('creates a defensive date copy', () => {
      const date = new Date();
      const snapshot: DisputeTimelineEntrySnapshot = {
        id: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
        action: 'DISPUTE_RAISED',
        actorId: 'usr_buyer',
        createdAt: date,
      };
      const restored = reconstitueTimelineEntry(snapshot);
      date.setFullYear(1900);
      expect(restored.createdAt.getFullYear()).not.toBe(1900);
    });
  });
});
