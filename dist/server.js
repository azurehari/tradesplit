import { buildApp } from './app.js';
function integerEnv(name, fallback) {
    const raw = process.env[name];
    if (raw === undefined)
        return fallback;
    if (!/^(0|[1-9][0-9]*)$/.test(raw))
        throw new Error(`${name} must be an integer.`);
    const value = Number(raw);
    if (!Number.isSafeInteger(value))
        throw new Error(`${name} is out of range.`);
    return value;
}
async function main() {
    const port = integerEnv('PORT', 3000);
    if (port < 1 || port > 65535)
        throw new Error('PORT must be between 1 and 65535.');
    const app = buildApp({
        shareDecimalPlaces: integerEnv('SHARE_DECIMAL_PLACES', 3),
        maxOrders: integerEnv('MAX_ORDERS', 10_000),
    });
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, () => {
            void app.close().catch((error) => {
                app.log.error(error);
                process.exitCode = 1;
            });
        });
    }
    await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' });
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
//# sourceMappingURL=server.js.map