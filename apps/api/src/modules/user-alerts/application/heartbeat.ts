const STALE_MS = 180_000;

/** When the minute run last succeeded; the readiness check and the alerts list both read it. A fresh process counts as checked. */
export class EvaluatorHeartbeat {
  private at: number;

  constructor(private readonly clock: () => number) {
    this.at = clock();
  }

  beat(): void {
    this.at = this.clock();
  }

  stale(): boolean {
    return this.clock() - this.at > STALE_MS;
  }
}
