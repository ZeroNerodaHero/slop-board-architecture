export class LinkSteps {
  private stops: string[];
  private at = 0;
  private known: Set<string>;
  private last: string;
  private written = false;

  constructor(text: string) {
    this.stops = [text];
    this.known = new Set([text]);
    this.last = text;
  }

  typed(text: string): void {
    this.stops.length = this.at + 1;
    this.known.add(text);
    this.last = text;
  }

  rests(text: string): void {
    if (this.beside(text)) return;
    this.stops = [...this.stops.slice(0, this.at + 1), text];
    this.at += 1;
  }

  wrote(text: string): void {
    this.written = true;
    this.rests(text);
    this.starts(text);
  }

  stepped(way: 'undo' | 'redo', text: string): string | null {
    const own = !this.written || (text !== this.last && this.known.has(text));
    if (own) {
      this.known.add(text);
      this.last = text;
      this.beside(text);
      return null;
    }
    this.at = Math.max(0, Math.min(this.stops.length - 1, this.at + (way === 'undo' ? -1 : 1)));
    const stop = this.stops[this.at] ?? '';
    this.starts(stop);
    return stop;
  }

  private starts(text: string): void {
    this.known = new Set([text]);
    this.last = text;
  }

  private beside(text: string): boolean {
    const near = [this.at, this.at - 1, this.at + 1].find((i) => this.stops[i] === text);
    if (near === undefined) return false;
    this.at = near;
    return true;
  }
}
