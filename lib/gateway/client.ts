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
// The calls are in-process (no network request), like a library. The
// payment company's store is passed in for now; the real store, which
// writes gw_payments, comes in step 7 with the payment company's pages.
import "server-only";

import { randomBytes } from "node:crypto";

import { readAppBaseUrl } from "../app-base-url.ts";
import {
  createPayment as createPaymentWith,
  getPaymentStatus as getPaymentStatusWith,
  type CreatePaymentRequest,
  type CreatePaymentResult,
  type GatewayStore,
  type PaymentStatusResult,
} from "./client-core.ts";

export type { CreatePaymentRequest, CreatePaymentResult, GatewayPayment, GatewayPaymentStatus, GatewayStore, PaymentStatusResult } from "./client-core.ts";
export { verifyWebhook, type VerifyResult } from "./signing.ts";
export type { SignatureRefusal } from "./signing-core.ts";

/** Start a payment at the payment company. */
export function createPayment(request: CreatePaymentRequest, store: GatewayStore): Promise<CreatePaymentResult> {
  return createPaymentWith(request, store, { appBaseUrl: readAppBaseUrl(), random: randomBytes });
}

/** Ask the payment company what happened to one of its payments. */
export function getPaymentStatus(gatewayPaymentId: string, store: GatewayStore): Promise<PaymentStatusResult> {
  return getPaymentStatusWith(gatewayPaymentId, store);
}
