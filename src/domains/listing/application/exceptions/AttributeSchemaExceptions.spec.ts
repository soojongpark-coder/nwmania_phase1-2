import { AttributeSchemaValidationException } from './AttributeSchemaExceptions';
import { AttributeValidationError }           from '../services/IAttributeSchema';

describe('AttributeSchemaValidationException', () => {
  const errors: AttributeValidationError[] = [
    { key: 'level', code: 'REQUIRED_MISSING', message: 'level is required' },
    { key: 'server', code: 'VALUE_NOT_ALLOWED', message: 'server must be one of [Bera, Scania]' },
    { key: 'server', code: 'TYPE_MISMATCH', message: 'expected STRING, got NUMBER' },
  ];

  it('includes the game code and error count in the message', () => {
    const ex = new AttributeSchemaValidationException('maplestory', errors);
    expect(ex.message).toContain('maplestory');
    expect(ex.message).toContain('3 error(s)');
  });

  it('exposes the code as ATTRIBUTE_SCHEMA_VALIDATION', () => {
    const ex = new AttributeSchemaValidationException('maplestory', errors);
    expect(ex.code).toBe('ATTRIBUTE_SCHEMA_VALIDATION');
  });

  it('has httpStatus 400', () => {
    const ex = new AttributeSchemaValidationException('maplestory', errors);
    expect(ex.httpStatus).toBe(400);
  });

  it('preserves the full errors array', () => {
    const ex = new AttributeSchemaValidationException('maplestory', errors);
    expect(ex.errors).toHaveLength(3);
    expect(ex.errors[0].code).toBe('REQUIRED_MISSING');
  });

  it('builds field-level details keyed by attribute key', () => {
    const ex = new AttributeSchemaValidationException('maplestory', errors);
    expect(ex.details['level']).toEqual(['level is required']);
    expect(ex.details['server']).toHaveLength(2);
  });
});
