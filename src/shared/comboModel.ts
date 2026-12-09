import { matchesQuery, type ListOption } from './listFilter';

/**
 * The state of the host code page and keyboard type drop-downs (a combobox: closed it shows the
 * current choice, open it lists the entries that match what is typed). Pure logic, no DOM, so the
 * keyboard behaviour is tested; src/settings/main.ts draws it.
 */
export class ComboModel {
  isOpen = false;
  query = '';
  /** Index into shown(); -1 = none (nothing matches). */
  active = -1;

  constructor(
    private readonly items: readonly ListOption[],
    public current: string,
    /** An entry that always stays in the list whatever is typed ("Automatic: ..."), shown first. */
    private readonly pinned?: ListOption,
  ) {}

  shown(): ListOption[] {
    const hits = this.items.filter((o) => matchesQuery(o.words, this.query));
    return this.pinned ? [this.pinned, ...hits] : hits;
  }

  /** The label of the current choice, what the closed box shows. */
  currentLabel(): string {
    const all = this.pinned ? [this.pinned, ...this.items] : this.items;
    return all.find((o) => o.value === this.current)?.label ?? this.current;
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.query = '';
    this.active = this.indexOfCurrent();
  }

  /** Close without choosing: the box goes back to showing the current choice. */
  close(): void {
    this.isOpen = false;
    this.query = '';
    this.active = -1;
  }

  /** The text typed into the box: opens the list and narrows it; the first hit becomes active. */
  type(text: string): void {
    this.isOpen = true;
    this.query = text;
    const shown = this.shown();
    const firstHit = this.pinned ? 1 : 0;
    this.active = shown.length > firstHit ? firstHit : shown.length ? 0 : -1;
    if (text === '') this.active = this.indexOfCurrent();
  }

  move(delta: number): void {
    if (!this.isOpen) {
      this.open();
      return;
    }
    const n = this.shown().length;
    if (!n) return;
    this.active = this.active < 0 ? (delta > 0 ? 0 : n - 1) : (this.active + delta + n) % n;
  }

  edge(last: boolean): void {
    const n = this.shown().length;
    if (this.isOpen && n) this.active = last ? n - 1 : 0;
  }

  /** Enter or a click: the chosen entry (null when none is active), and the list closes. */
  choose(index: number = this.active): ListOption | null {
    const o = this.isOpen ? this.shown()[index] : undefined;
    if (!o) return null;
    this.current = o.value;
    this.close();
    return o;
  }

  private indexOfCurrent(): number {
    const i = this.shown().findIndex((o) => o.value === this.current);
    return i >= 0 ? i : this.shown().length ? 0 : -1;
  }
}
