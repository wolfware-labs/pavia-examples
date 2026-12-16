/**
 * A queue of lines that a page pushes and a call reads as an `AsyncIterable`: `push` adds a line, and the
 * reader gets it as soon as it asks, or at once when it was already waiting. `end` finishes the iteration
 * after the queued lines. It serves one reader at a time.
 */
export class Lines<T = string> implements AsyncIterable<T> {
  #queued: IteratorYieldResult<T>[] = [];
  #waiting: ((result: IteratorResult<T>) => void) | undefined;
  #ended = false;

  push(line: T): void {
    if (this.#ended) return;
    const item: IteratorYieldResult<T> = { done: false, value: line };
    const waiting = this.#waiting;
    if (waiting === undefined) {
      this.#queued.push(item);
      return;
    }
    this.#waiting = undefined;
    waiting(item);
  }

  end(): void {
    this.#ended = true;
    const waiting = this.#waiting;
    this.#waiting = undefined;
    waiting?.({ done: true, value: undefined });
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const item = this.#queued.shift();
        if (item !== undefined) return Promise.resolve(item);
        if (this.#ended) return Promise.resolve({ done: true, value: undefined });
        return new Promise((resolve) => {
          this.#waiting = resolve;
        });
      },
      return: () => {
        this.end();
        return Promise.resolve({ done: true, value: undefined });
      },
    };
  }
}
