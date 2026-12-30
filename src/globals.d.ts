declare interface DurableObjectStorage {
  sql: {
    exec(query: string, ...bindings: unknown[]): { rowsWritten: number; toArray(): unknown[]; [Symbol.iterator](): Iterator<unknown> };
  };
}

declare interface DurableObjectState {
  storage: DurableObjectStorage;
  blockConcurrencyWhile(fn: () => Promise<void>): Promise<void>;
}

declare interface DurableObject {
  fetch(request: Request): Promise<Response>;
}

declare interface DurableObjectId {
  toString(): string;
}

declare interface DurableObjectStub {
  fetch(input: RequestInfo, init?: RequestInit): Promise<Response>;
}

declare interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
}

declare interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

declare interface ScheduledController {
  cron: string;
  scheduledTime: number;
}

declare interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}
