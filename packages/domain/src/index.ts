/**
 * @myshop/domain — money, tax and pricing.
 *
 * This package runs UNCHANGED on the device and on the server. That is the
 * mechanism that makes an offline total and the server's recomputation of it
 * provably identical; if they can differ, that is a bug and a property test fails.
 * See ADR-007.
 */
export * from './money.js';
export * from './tax.js';
export * from './pricing.js';
export * from './discount.js';
export * from './line.js';
export * from './invoice.js';
export * from './invoiceNumber.js';
export * from './plans.js';
export * from './billingDay.js';
export * from './csv.js';
export * from './subscription.js';
