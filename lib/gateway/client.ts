// The one door FamilyFi uses to reach the payment company.
//
// FamilyFi code imports from lib/gateway/ only through this file, as it
// would use a real payment company's library (docs/slice-7-plan.md,
// section A). It offers exactly three things:
//   * createPayment     start a payment; get back the payment company's id
//                       and the checkout address
//   * getPaymentStatus  ask what happened to a payment
//   * verifyWebhook     check a signed message's header against its exact
//                       raw body (the secret stays in lib/gateway/signing.ts)
//
// The calls are in-process (no network request), like a library. This
// file plugs in the payment company's own store (lib/gateway/store.ts), so
// FamilyFi never sees or passes one.
import "server-only";

import { randomBytes } from "node:crypto";

import { readAppBaseUrl } from "../app-base-url.ts";
import { gatewayStore } from "./store.ts";
import {
  createPayment as createPaymentWith,
  getPaymentStatus as getPaymentStatusWith,
  type CreatePaymentRequest,
  type CreatePaymentResult,
  type PaymentStatusResult,
} from "./client-core.ts";

export type { CreatePaymentRequest, CreatePaymentResult, GatewayPayment, GatewayPaymentStatus, PaymentStatusResult } from "./client-core.ts";
export { verifyWebhook, type VerifyResult } from "./signing.ts";
export type { SignatureRefusal } from "./signing-core.ts";

/** Start a payment at the payment company. */
export function createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
  return createPaymentWith(request, gatewayStore, { appBaseUrl: readAppBaseUrl(), random: randomBytes });
}

/** Ask the payment company what happened to one of its payments. */
export function getPaymentStatus(gatewayPaymentId: string): Promise<PaymentStatusResult> {
  return getPaymentStatusWith(gatewayPaymentId, gatewayStore);
}
