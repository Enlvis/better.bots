const DEFAULT_URL = 'wss://gateway.discord.gg';
// Close codes after which reconnecting cannot help.
const FATAL = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

/** Gateway v10 connection with heartbeat, resume and reconnect. */
export class Gateway {
    constructor({ token, intents, onDispatch, onFatal, logger, WebSocket = globalThis.WebSocket, shard, presence }) {
        // shard: [id, total]; presence: () => current status, sent when identifying.
        Object.assign(this, { token, intents, onDispatch, onFatal, logger, WebSocket, shard, presence });
        this.sequence = null;
        this.sessionId = null;
        this.resumeUrl = null;
        this.attempts = 0;
        this.stopped = false;
    }

    connect() {
        this.stopped = false;
        const socket = new this.WebSocket(`${this.resumeUrl ?? DEFAULT_URL}/?v=10&encoding=json`);
        this.socket = socket;
        socket.addEventListener('message', event => {
            if (socket !== this.socket) return;
            try {
                this.#receive(JSON.parse(event.data));
            } catch (error) {
                this.logger.error('Invalid gateway message', error);
            }
        });
        socket.addEventListener('close', event => {
            if (socket === this.socket) this.#closed(event.code);
        });
        socket.addEventListener('error', () => this.logger.warn('Gateway socket error'));
    }

    destroy() {
        this.stopped = true;
        this.#stopHeartbeat();
        clearTimeout(this.reconnectTimer);
        this.socket?.close(1000);
    }

    #send(op, d) {
        if (this.socket?.readyState === 1) this.socket.send(JSON.stringify({ op, d }));
    }

    #receive({ op, d, s, t }) {
        if (s != null) this.sequence = s;
        if (op === 10) return this.#hello(d.heartbeat_interval);
        if (op === 11) { this.acked = true; return; }
        if (op === 1) return this.#send(1, this.sequence);
        if (op === 7) return this.#restart();
        if (op === 9) {
            if (!d) this.#forgetSession();
            return this.#restart();
        }
        if (op !== 0) return;
        if (t === 'READY') {
            this.sessionId = d.session_id;
            this.resumeUrl = d.resume_gateway_url;
        }
        if (t === 'READY' || t === 'RESUMED') this.attempts = 0;
        this.onDispatch(t, d);
    }

    #hello(interval) {
        this.#stopHeartbeat();
        this.acked = true;
        const beat = () => {
            if (!this.acked) return this.#restart();
            this.acked = false;
            this.#send(1, this.sequence);
        };
        this.firstBeat = setTimeout(() => {
            beat();
            this.heartbeat = setInterval(beat, interval);
        }, interval * Math.random());

        if (this.sessionId) {
            this.#send(6, { token: this.token, session_id: this.sessionId, seq: this.sequence });
        } else {
            this.#send(2, {
                token: this.token,
                intents: this.intents,
                shard: this.shard,
                presence: this.presence?.(),
                properties: { os: process.platform, browser: 'better.bots', device: 'better.bots' },
            });
        }
    }

    /** Changes the bot's status on this connection. */
    setPresence(presence) {
        this.#send(3, presence);
    }

    #stopHeartbeat() {
        clearTimeout(this.firstBeat);
        clearInterval(this.heartbeat);
    }

    #forgetSession() {
        this.sessionId = null;
        this.resumeUrl = null;
        this.sequence = null;
    }

    #restart() {
        const old = this.socket;
        this.socket = null;
        old.close(4000);
        this.#closed(4000);
    }

    #closed(code) {
        this.#stopHeartbeat();
        if (this.stopped) return;
        if (FATAL.has(code)) {
            const hint = code === 4014 ? ' Enable the privileged intents in the Developer Portal.' : '';
            this.onFatal(new Error(`Gateway closed with fatal code ${code}.${hint}`));
            return;
        }
        if (code === 4007 || code === 4009) this.#forgetSession();
        const delay = Math.min(30_000, 1000 * 2 ** this.attempts++);
        this.logger.warn(`Gateway closed (${code}), reconnecting in ${delay} ms`);
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => this.connect(), delay);
    }
}
