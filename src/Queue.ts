import type { AnyCall } from './types';
import type Config from './Config';

// Other 4xx responses mean the batch would be rejected again, so it is dropped
// rather than resent forever.
const RETRYABLE_STATUSES = [408, 429];

function isRetryableStatus(status: number): boolean {
  return status >= 500 || RETRYABLE_STATUSES.includes(status);
}

export default class Queue {
  #config: Config;
  #queue: AnyCall[] = [];
  #flushing: boolean = false;
  #flushTimeout: any | null = null;

  constructor(config: Config) {
    this.#config = config;
  }

  push(call: AnyCall): void {
    this.#queue = [...this.#queue, call];
    if (!this.#flushTimeout) {
      this.#flushTimeout = setTimeout(this.flush, 10000);
    }
    this._checkFlush();
  }

  _checkFlush(): void {
    if (this.#queue.length > 10) {
      this.flush();
    }
  }

  flush = async (): Promise<void> => {
    if (!this.#config.endpointUrl) {
      throw new Error(
        "[unlocked-analytics] endpointUrl is missing.  Make sure you've called analytics.load"
      );
    }
    if (!this.#config.writeKey) {
      throw new Error(
        "[unlocked-analytics] writeKey is missing.  Make sure you've called analytics.load"
      );
    }

    if (this.#flushing || this.#queue.length === 0) {
      return;
    }

    this.#flushing = true;
    if (this.#flushTimeout) {
      clearTimeout(this.#flushTimeout);
      this.#flushTimeout = null;
    }

    const batch = [...this.#queue];
    const payload = { batch, context: this.#config.context };
    const headers = {
      'Content-Type': 'application/json',
      ...(this.#config.options.headers || {}),
    };

    try {
      const response = await fetch(`${this.#config.endpointUrl}/batch`, {
        method: 'POST',
        body: JSON.stringify(payload),
        headers,
        ...(this.#config.options.credentials
          ? { credentials: this.#config.options.credentials }
          : {}),
      });

      if (response.ok || !isRetryableStatus(response.status)) {
        this.#queue = this.#queue.slice(batch.length);
      }
    } catch {
      // Network failure; the error class and message vary by platform (e.g.
      // expo/fetch throws a CodedError). Keep the batch for the next flush.
    } finally {
      this.#flushing = false;
    }
  };
}
