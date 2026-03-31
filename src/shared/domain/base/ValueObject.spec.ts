import { ValueObject } from './ValueObject';

interface MoneyProps {
  amount: number;
  currency: string;
}

// Concrete subclass for testing
class Money extends ValueObject<MoneyProps> {
  static of(amount: number, currency: string): Money {
    return new Money({ amount, currency });
  }
  get amount(): number { return this.props.amount; }
  get currency(): string { return this.props.currency; }
}

describe('ValueObject', () => {
  it('should be equal when all properties are the same', () => {
    const a = Money.of(100, 'USD');
    const b = Money.of(100, 'USD');
    expect(a.equals(b)).toBe(true);
  });

  it('should not be equal when properties differ', () => {
    const a = Money.of(100, 'USD');
    const b = Money.of(200, 'USD');
    expect(a.equals(b)).toBe(false);
  });

  it('should not be equal when currency differs', () => {
    const a = Money.of(100, 'USD');
    const b = Money.of(100, 'EUR');
    expect(a.equals(b)).toBe(false);
  });

  it('should be immutable — props cannot be mutated', () => {
    const m = Money.of(50, 'USD');
    // TypeScript enforces this at compile time; this test guards the runtime freeze.
    expect(() => {
      (m as unknown as { props: MoneyProps }).props.amount = 9999;
    }).toThrow();
  });
});
