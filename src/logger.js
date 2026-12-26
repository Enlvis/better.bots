export function createLogger(sink = console) {
    const write = (method, level, message) =>
        sink[method](`${new Date().toISOString()} ${level.padEnd(5)} ${message}`);
    return {
        info: message => write('log', 'INFO', message),
        warn: message => write('warn', 'WARN', message),
        error: (message, error) => write('error', 'ERROR', error ? `${message}\n${error.stack ?? error}` : message),
    };
}
