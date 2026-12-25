export class LruCache<V> {
  private readonly items = new Map<string, V>();
  private weight = 0;

  constructor(
    private readonly maxItems: number,
    private readonly maxWeight = Number.POSITIVE_INFINITY,
    private readonly weigh: (value: V) => number = () => 0,
  ) {}

  get(key: string): V | undefined {
    const value = this.items.get(key);
    if (value !== undefined) {
      this.items.delete(key);
      this.items.set(key, value);
    }
    return value;
  }

  set(key: string, value: V): void {
    this.delete(key);
    if (this.weigh(value) > this.maxWeight) {
      return;
    }
    this.items.set(key, value);
    this.weight += this.weigh(value);
    while (this.items.size > this.maxItems || this.weight > this.maxWeight) {
      this.delete(this.items.keys().next().value as string);
    }
  }

  delete(key: string): void {
    const value = this.items.get(key);
    if (value !== undefined) {
      this.weight -= this.weigh(value);
      this.items.delete(key);
    }
  }

  deleteWhere(predicate: (value: V) => boolean): void {
    for (const [key, value] of this.items) {
      if (predicate(value)) {
        this.delete(key);
      }
    }
  }

  clear(): void {
    this.items.clear();
    this.weight = 0;
  }
}
