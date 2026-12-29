export interface WebviewEpochSnapshot {
  readonly value: number;
  readonly token: string | undefined;
  readonly ready: boolean;
}

export interface WebviewMessageEnvelope {
  readonly kind: string;
  readonly epoch: number;
  readonly webviewToken: string;
  readonly text?: unknown;
  readonly operation?: unknown;
}

export const isWebviewMessage = (value: unknown, epoch: number, webviewToken: string): value is WebviewMessageEnvelope => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const message = value as Record<string, unknown>;
  return typeof message.kind === "string"
    && message.epoch === epoch
    && message.webviewToken === webviewToken;
};

export class WebviewEpoch {
  private value = 0;
  private token: string | undefined;
  private ready = false;

  public begin(token: string): void {
    if (token.length === 0) throw new Error("Webview token must not be empty");
    this.value += 1;
    this.token = token;
    this.ready = false;
  }

  public capture(): number {
    return this.value;
  }

  public invalidate(): void {
    this.value += 1;
    this.token = undefined;
    this.ready = false;
  }

  public isCurrent(captured: number): boolean {
    return Number.isInteger(captured) && captured === this.value;
  }

  public canAcceptReady(token: unknown): token is string {
    return typeof token === "string" && token.length > 0 && token === this.token && !this.ready;
  }

  public markReady(token: string): boolean {
    if (!this.canAcceptReady(token)) return false;
    this.ready = true;
    return true;
  }

  public acceptsMessage(token: unknown): token is string {
    return this.ready && typeof token === "string" && token.length > 0 && token === this.token;
  }

  public get currentToken(): string | undefined {
    return this.token;
  }

  public get isReady(): boolean {
    return this.ready;
  }

  public snapshot(): WebviewEpochSnapshot {
    return Object.freeze({ value: this.value, token: this.token, ready: this.ready });
  }
}
