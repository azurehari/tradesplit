import { ApiError } from './domain.js';
export class OrderStore {
    capacity;
    orders = new Map();
    constructor(capacity) {
        this.capacity = capacity;
    }
    add(order) {
        if (this.orders.size >= this.capacity)
            throw new ApiError(503, 'CAPACITY_REACHED', 'Order history capacity reached. Restart the service to clear history.');
        this.orders.set(order.id, structuredClone(order));
    }
    get(id) {
        const order = this.orders.get(id);
        if (!order)
            throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
        return structuredClone(order);
    }
    list(offset, limit, type) {
        const orders = [...this.orders.values()]
            .reverse()
            .filter((order) => !type || order.type === type);
        return {
            data: structuredClone(orders.slice(offset, offset + limit)),
            total: orders.length,
            offset,
            limit,
        };
    }
}
//# sourceMappingURL=store.js.map