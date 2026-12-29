import Fastify from 'fastify';
import { ApiError, planOrder } from './domain.js';
import { OrderStore } from './store.js';
const money = { type: 'string', pattern: '^(?:0|[1-9][0-9]{0,11})(?:\\.[0-9]{1,2})?$' };
const orderBody = {
    type: 'object',
    additionalProperties: false,
    required: ['type', 'amount', 'portfolio'],
    properties: {
        type: { type: 'string', enum: ['BUY', 'SELL'] },
        amount: money,
        portfolio: {
            type: 'array',
            minItems: 1,
            maxItems: 100,
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['symbol', 'weight'],
                properties: {
                    symbol: { type: 'string', pattern: '^[A-Z][A-Z0-9.-]{0,14}$' },
                    weight: { type: 'string', pattern: '^(?:0|[1-9][0-9]{0,2})(?:\\.[0-9]{1,4})?$' },
                    price: money,
                },
            },
        },
    },
};
export function buildApp(options = {}) {
    const precision = options.shareDecimalPlaces ?? 3;
    const maxOrders = options.maxOrders ?? 10_000;
    if (!Number.isInteger(precision) || precision < 0 || precision > 7)
        throw new Error('SHARE_DECIMAL_PLACES must be an integer from 0 to 7.');
    if (!Number.isSafeInteger(maxOrders) || maxOrders < 1)
        throw new Error('MAX_ORDERS must be a positive safe integer.');
    const app = Fastify({
        logger: options.logger ?? true,
        bodyLimit: 65_536,
        ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
    });
    const store = new OrderStore(maxOrders);
    const now = options.now ?? (() => new Date());
    app.addHook('onResponse', async (request, reply) => {
        request.log.info({
            method: request.method,
            route: request.routeOptions.url ?? 'unmatched',
            statusCode: reply.statusCode,
            responseTimeMs: reply.elapsedTime,
        }, 'request completed');
    });
    app.setErrorHandler((error, request, reply) => {
        if (error instanceof ApiError)
            return reply
                .code(error.statusCode)
                .send({ error: { code: error.code, message: error.message } });
        if (error.validation)
            return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: error.message } });
        const status = error.statusCode && error.statusCode >= 400 && error.statusCode < 500
            ? error.statusCode
            : 500;
        if (status === 500)
            request.log.error({ err: error }, 'unexpected request failure');
        return reply.code(status).send({
            error: {
                code: status === 500 ? 'INTERNAL_ERROR' : 'INVALID_REQUEST',
                message: status === 500 ? 'An unexpected error occurred.' : 'Request could not be processed.',
            },
        });
    });
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found.' } }));
    app.get('/health', async () => ({ status: 'ok' }));
    app.post('/orders', { schema: { body: orderBody } }, async (request, reply) => {
        const order = planOrder(request.body, precision, now());
        store.add(order);
        return reply.code(201).header('Location', `/orders/${order.id}`).send(order);
    });
    app.get('/orders', {
        schema: {
            querystring: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    offset: { type: 'string', pattern: '^(0|[1-9][0-9]{0,6})$' },
                    limit: { type: 'string', pattern: '^([1-9]|[1-9][0-9]|100)$' },
                    type: { type: 'string', enum: ['BUY', 'SELL'] },
                },
            },
        },
    }, async (request) => store.list(Number(request.query.offset ?? 0), Number(request.query.limit ?? 20), request.query.type));
    app.get('/orders/:id', {
        schema: {
            params: {
                type: 'object',
                required: ['id'],
                properties: {
                    id: {
                        type: 'string',
                        pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
                    },
                },
            },
        },
    }, async (request) => store.get(request.params.id));
    return app;
}
//# sourceMappingURL=app.js.map