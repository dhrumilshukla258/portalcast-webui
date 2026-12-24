// The live connection to the server: Engine.IO 4 and Socket.IO protocol 5, as much of them as the app
// uses (JSON events both ways on the main namespace; no acks, no binary, no handshake auth: the app
// sends its sign-in as an event after each `connect`). Long polling first, then WebSocket where the
// server offers it and it gets through. Times and rules are socket.io-client 4's defaults.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = (...args: any[]) => void;

export interface Socket {
  /** A new one for each connection; undefined while there is none. */
  readonly id: string | undefined;
  readonly connected: boolean;
  on(event: string, listener: Listener): Socket;
  /** Without a listener: all of that event's. */
  off(event: string, listener?: Listener): Socket;
  /** Kept while disconnected, and sent on the next connection. */
  emit(event: string, ...args: unknown[]): Socket;
  connect(): Socket;
  /** For good: nothing reconnects until `connect`. */
  disconnect(): Socket;
}

const OPEN_WITHIN = 20_000;
const RETRY_FIRST = 1000;
const RETRY_MAX = 5000;
const SEPARATOR = '\x1e';
const RESERVED = ['connect', 'connect_error', 'disconnect', 'disconnecting', 'newListener', 'removeListener'];

interface Address {
  secure: boolean;
  host: string;
}

function addressOf(url: string): Address {
  const at = /^(?:(https?|wss?):)?(?:\/\/)?([^/?#]+)/i.exec(url);
  const protocol = at?.[1] ? `${at[1].toLowerCase()}:` : window.location.protocol;
  return { secure: protocol === 'https:' || protocol === 'wss:', host: at ? at[2] : window.location.host };
}

/** How long before try number `tries` + 1: doubled each time, half of it up or down by chance. */
function retryIn(tries: number): number {
  let ms = RETRY_FIRST * 2 ** Math.min(tries, 10);
  const chance = Math.random();
  const part = Math.floor(chance * 0.5 * ms);
  ms = (Math.floor(chance * 10) & 1) === 0 ? ms - part : ms + part;
  return Math.min(ms, RETRY_MAX) | 0;
}

/** Stops listening to a request; with `abort` the request is given up too. */
function drop(request: XMLHttpRequest | null, abort: boolean) {
  if (!request) return;
  request.onreadystatechange = null;
  if (abort) request.abort();
}

interface LinkOwner {
  opened(): void;
  message(text: string): void;
  /** `error`: it broke, rather than was closed or fell silent. */
  closed(reason: string, error?: Error): void;
}

/** One Engine.IO session. Once over it says nothing more. */
class Link {
  private sid = '';
  isOpen = false;
  private isClosing = false;
  private isOver = false;
  private queue: string[] = [];
  private get: XMLHttpRequest | null = null;
  private post: XMLHttpRequest | null = null;
  private probe: WebSocket | null = null;
  private ws: WebSocket | null = null;
  /** The probe was answered: polling stops before the WebSocket takes over. */
  private isUpgrading = false;
  private maxPayload = 0;
  private silentAfter = 0;
  private deadline = Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly address: Address;
  private readonly owner: LinkOwner;
  private readonly offline = () => this.fail('transport close');
  // As the page goes: what the browser does to the requests then is no error.
  private readonly leaving = () => {
    drop(this.get, false);
    drop(this.post, false);
  };

  constructor(address: Address, owner: LinkOwner) {
    this.address = address;
    this.owner = owner;
    if (address.host.replace(/:\d+$/, '') !== 'localhost') window.addEventListener('offline', this.offline);
    window.addEventListener('pagehide', this.leaving);
    this.timer = setTimeout(() => this.fail('transport error', new Error('timeout')), OPEN_WITHIN);
    this.poll();
  }

  send(packet: string) {
    if (this.isOver || this.isClosing) return;
    this.queue.push(packet);
    this.flush();
  }

  /** The server has been quiet too long, though the timer has not run yet (a sleeping device). */
  isSilent(): boolean {
    if (Date.now() <= this.deadline) return false;
    if (this.deadline) {
      this.deadline = 0;
      setTimeout(() => this.fail('ping timeout'), 0);
    }
    return true;
  }

  /** Ends the session after what is queued has gone out. The owner hears nothing of it. */
  close() {
    if (this.isOver) return;
    if (!this.isOpen) return this.end(false);
    this.isClosing = true;
    this.finishClosing();
  }

  private finishClosing() {
    if (this.isClosing && !this.isOver && !this.post && !this.queue.length && !this.isUpgrading) this.end(true, true);
  }

  private fail(reason: string, error?: Error, tell = true) {
    if (this.isOver) return;
    const wasClosing = this.isClosing;
    this.end(tell);
    if (!wasClosing) this.owner.closed(reason, error);
  }

  /** `goodbye`: tell the server, if it can still be told. `orderly`: after everything queued went out. */
  private end(goodbye: boolean, orderly = false) {
    this.isOver = true;
    clearTimeout(this.timer);
    window.removeEventListener('offline', this.offline);
    window.removeEventListener('pagehide', this.leaving);
    this.dropProbe();
    // After an orderly goodbye the server answers the waiting GET itself.
    drop(this.get, !orderly);
    drop(this.post, true);
    this.get = this.post = null;
    if (this.ws) {
      this.ws.onmessage = this.ws.onerror = this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    } else if (goodbye && this.sid) {
      this.request('POST', '1', () => {});
    }
  }

  private url(transport: 'polling' | 'websocket'): string {
    const scheme = (transport === 'polling' ? 'http' : 'ws') + (this.address.secure ? 's' : '');
    const sid = this.sid ? `&sid=${encodeURIComponent(this.sid)}` : '';
    return `${scheme}://${this.address.host}/socket.io/?EIO=4&transport=${transport}${sid}`;
  }

  private request(method: 'GET' | 'POST', body: string | null, done: (status: number, text: string) => void): XMLHttpRequest {
    const request = new XMLHttpRequest();
    // `t`: no cache may answer.
    request.open(method, `${this.url('polling')}&t=${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, true);
    if (method === 'POST') request.setRequestHeader('Content-type', 'text/plain;charset=UTF-8');
    request.setRequestHeader('Accept', '*/*');
    request.onreadystatechange = () => {
      if (request.readyState !== 4) return;
      request.onreadystatechange = null;
      done(request.status, request.responseText);
    };
    try {
      request.send(body);
    } catch {
      setTimeout(() => request.onreadystatechange && done(0, ''), 0);
    }
    return request;
  }

  private poll() {
    this.get = this.request('GET', null, (status, text) => {
      this.get = null;
      if (status !== 200) return this.fail('transport error', new Error('xhr poll error'));
      for (const packet of text.split(SEPARATOR)) {
        if (this.isOver) return;
        this.receive(packet);
      }
      if (this.isOver || this.ws) return;
      if (this.isUpgrading) this.takeOver();
      else if (this.isOpen) this.poll();
      else this.fail('transport error', new Error('xhr poll error'));
    });
  }

  private receive(packet: string) {
    const type = packet.charAt(0);
    const data = packet.slice(1);
    if (type === '0' && !this.isOpen) this.handshake(data);
    else if (!this.isOpen) return;
    else if (type === '2') {
      this.send('3');
      this.expectPing();
    } else if (type === '4') this.owner.message(data);
    else if (type === '1') this.fail('transport close', undefined, false);
    else if (type !== '3' && type !== '5' && type !== '6') this.fail('transport error', new Error('server error'));
  }

  private handshake(data: string) {
    let told: { sid: string; upgrades?: string[]; pingInterval: number; pingTimeout: number; maxPayload?: number };
    try {
      told = JSON.parse(data);
    } catch {
      return this.fail('transport error', new Error('server error'));
    }
    this.sid = told.sid;
    this.silentAfter = told.pingInterval + told.pingTimeout;
    this.maxPayload = told.maxPayload || 0;
    this.isOpen = true;
    this.expectPing();
    this.owner.opened();
    if (!this.isOver && !this.isClosing && told.upgrades && told.upgrades.indexOf('websocket') !== -1) this.tryWebSocket();
  }

  private expectPing() {
    clearTimeout(this.timer);
    this.deadline = Date.now() + this.silentAfter;
    this.timer = setTimeout(() => this.fail('ping timeout'), this.silentAfter);
  }

  private flush() {
    if (this.isOver || this.isUpgrading || !this.isOpen) return;
    if (this.ws) {
      for (const packet of this.queue.splice(0)) this.ws.send(packet);
      return;
    }
    if (this.post || !this.queue.length) return;
    // One POST at a time, no larger than the server takes; a single larger packet goes alone.
    let count = this.queue.length;
    if (this.maxPayload && count > 1) {
      const encoder = new TextEncoder();
      let bytes = -1;
      for (count = 0; count < this.queue.length; count++) {
        bytes += encoder.encode(this.queue[count]).length + 1;
        if (count && bytes > this.maxPayload) break;
      }
    }
    this.post = this.request('POST', this.queue.splice(0, count).join(SEPARATOR), (status) => {
      this.post = null;
      if (status !== 200) return this.fail('transport error', new Error('xhr post error'));
      if (this.isUpgrading) this.takeOver();
      else this.flush();
      this.finishClosing();
    });
  }

  /** Polling goes on unless the WebSocket answers: a proxy may block it, or let it hang. */
  private tryWebSocket() {
    if (typeof WebSocket === 'undefined') return;
    let probe: WebSocket;
    try {
      probe = new WebSocket(this.url('websocket'));
    } catch {
      return;
    }
    this.probe = probe;
    probe.onopen = () => probe.send('2probe');
    probe.onmessage = ({ data }) => {
      if (data !== '3probe') return this.stayWithPolling();
      this.isUpgrading = true;
      this.takeOver();
    };
    probe.onerror = probe.onclose = () => this.stayWithPolling();
  }

  private dropProbe() {
    const probe = this.probe;
    this.probe = null;
    this.isUpgrading = false;
    if (!probe) return;
    probe.onopen = probe.onmessage = probe.onerror = probe.onclose = null;
    probe.close();
  }

  private stayWithPolling() {
    this.dropProbe();
    if (!this.get) this.poll();
    this.flush();
    this.finishClosing();
  }

  /** The WebSocket takes over once no request is under way, so that nothing is lost or out of order. */
  private takeOver() {
    const ws = this.probe;
    if (!ws || this.get || this.post) return;
    this.probe = null;
    this.isUpgrading = false;
    this.ws = ws;
    ws.onmessage = ({ data }) => {
      if (typeof data === 'string') this.receive(data);
    };
    ws.onerror = () => this.fail('transport error', new Error('websocket error'));
    ws.onclose = () => this.fail('transport close', undefined, false);
    ws.send('5');
    this.flush();
    this.finishClosing();
  }
}

class OwnSocket implements Socket {
  id: string | undefined;
  connected = false;
  private link: Link | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private listeners: Record<string, Listener[]> = Object.create(null);
  private unsent: string[] = [];
  private readonly address: Address;

  constructor(url: string) {
    this.address = addressOf(url);
    this.open();
  }

  on(event: string, listener: Listener): this {
    (this.listeners[event] ??= []).push(listener);
    return this;
  }

  off(event: string, listener?: Listener): this {
    const all = this.listeners[event];
    if (!listener) delete this.listeners[event];
    else if (all && all.indexOf(listener) !== -1) all.splice(all.indexOf(listener), 1);
    return this;
  }

  emit(event: string, ...args: unknown[]): this {
    const packet = `42${JSON.stringify([event, ...args])}`;
    if (this.connected && this.link && !this.link.isSilent()) this.link.send(packet);
    else this.unsent.push(packet);
    return this;
  }

  connect(): this {
    if (!this.link && this.retry === undefined) this.open();
    return this;
  }

  disconnect(): this {
    clearTimeout(this.retry);
    this.retry = undefined;
    this.tries = 0;
    const wasConnected = this.connected;
    this.leave();
    if (wasConnected) this.fire('disconnect', 'io client disconnect');
    return this;
  }

  /** Lets go of the session, telling the server. */
  private leave() {
    const link = this.link;
    if (this.connected) link?.send('41');
    this.link = null;
    this.connected = false;
    this.id = undefined;
    link?.close();
  }

  private open() {
    // Whatever a session that was let go of still receives stays with it.
    const link: Link = new Link(this.address, {
      opened: () => {
        if (this.link !== link) return;
        this.tries = 0;
        link.send('40');
      },
      message: (text) => {
        if (this.link === link) this.read(text);
      },
      closed: (reason, error) => {
        if (this.link === link) this.lost(reason, error);
      },
    });
    this.link = link;
  }

  private lost(reason: string, error?: Error) {
    const wasOpen = this.link?.isOpen;
    const wasConnected = this.connected;
    this.link = null;
    this.connected = false;
    this.id = undefined;
    // Scheduled first: a listener that calls `disconnect` then cancels it.
    this.retry = setTimeout(() => {
      this.retry = undefined;
      this.open();
    }, retryIn(this.tries++));
    if (!wasConnected && (error || !wasOpen)) this.fire('connect_error', error ?? new Error(reason));
    if (wasOpen) this.fire('disconnect', reason);
  }

  /** A Socket.IO packet: type, then JSON. Those of another namespace are not ours. */
  private read(text: string) {
    const type = text.charAt(0);
    if (text.charAt(1) === '/') return;
    let data: unknown;
    try {
      const json = text.slice(1).replace(/^\d+/, ''); // an ack id: the server asks for none
      data = json ? JSON.parse(json) : undefined;
    } catch {
      return this.broken();
    }
    const told = data as { sid?: string; message?: string } | undefined;
    if (type === '0') {
      if (!told?.sid) return this.broken();
      this.id = told.sid;
      this.connected = true;
      for (const packet of this.unsent.splice(0)) this.link?.send(packet);
      this.fire('connect');
    } else if (type === '2') {
      if (!Array.isArray(data) || typeof data[0] !== 'string' || RESERVED.indexOf(data[0]) !== -1) return this.broken();
      if (this.connected) this.fire(data[0], ...data.slice(1));
    } else if (type === '1') {
      // The server ended it: it stays ended until `connect`.
      const wasConnected = this.connected;
      this.connected = false;
      this.leave();
      if (wasConnected) this.fire('disconnect', 'io server disconnect');
    } else if (type === '4') {
      // Refused: the same.
      this.leave();
      this.fire('connect_error', new Error(told?.message ?? String(data)));
    }
  }

  private broken() {
    const link = this.link;
    this.lost('parse error');
    link?.close();
  }

  private fire(event: string, ...args: unknown[]) {
    for (const listener of (this.listeners[event] ?? []).slice()) {
      try {
        listener(...args);
      } catch (error) {
        // One listener's fault is reported, and neither stops the others nor the connection.
        setTimeout(() => {
          throw error;
        }, 0);
      }
    }
  }
}

export type OpenSocket = (url: string) => Socket;
export const openSocket: OpenSocket = (url) => new OwnSocket(url);
