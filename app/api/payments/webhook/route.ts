// POST /api/payments/webhook: where the payment company reports a payment.
//
// This file only plugs the real helpers into the checks in
// lib/payments-webhook-core.ts, where the order of checks is written and
// tested. It reaches the payment company only through
// lib/gateway/client.ts, and FamilyFi's database only through
// lib/payments.ts. It never reads the signing secret, and logs nothing.
//
// Never cached: a POST route handler is not cached, and force-dynamic and
// "Cache-Control: no-store" say so twice.

import { verifyWebhook } from "../../../../lib/gateway/client";
import {
  checkWebhookSender,
  recordWebhookRejection,
  settlePayment,
  webhookSenderFingerprint,
} from "../../../../lib/payments";
import { handleWebhook, type WebhookDeps } from "../../../../lib/payments-webhook-core";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const realDeps: WebhookDeps = {
  senderFingerprint: webhookSenderFingerprint,
  checkSender: checkWebhookSender,
  recordRejection: recordWebhookRejection,
  verify: (header, rawBody) => verifyWebhook(header, rawBody),
  settle: settlePayment,
};

export async function POST(request: Request): Promise<Response> {
  const answer = await handleWebhook({ headers: request.headers, body: request.body }, realDeps);
  return Response.json(answer.body, {
    status: answer.status,
    headers: { "Cache-Control": "no-store" },
  });
}
