# Payment gateway integration contract

## Current mode

Online payment is intentionally disabled until the store owner selects a provider and configures its private credentials. The checkout database is provider-neutral and records payment attempts without storing merchant secrets. Do not set a provider name in production until its adapter has been implemented and tested against that provider's sandbox.

## Provider adapter contract

A provider adapter should expose two server-side methods:

- `createPayment({ amountRial, callbackUrl, description, orderNumber, customerPhone })` returning `{ authority, paymentUrl, expiresAt? }`.
- `verifyPayment({ authority, amountRial })` returning `{ verified, referenceId, providerMessage? }`.

The adapter must make HTTPS requests from the backend only. The browser may receive the payment URL and a non-secret attempt identifier; it must never receive merchant credentials or be trusted to declare a payment successful.

## Required checkout rules

1. Keep all store and order amounts as integer **toman** values.
2. Convert toman to rial only at the provider boundary (1 toman = 10 rial), checking safe-integer overflow before multiplication.
3. Initiate payment only after the final shipping quote is accepted and the server has recalculated the order total.
4. Use a unique payment attempt per retry and prevent duplicate successful captures for the same order.
5. On callback, locate the attempt by provider authority, verify it server-to-server, and compare the verified amount and order against the stored attempt before changing the order to paid.
6. Treat browser redirects as user navigation only; never use them as proof of payment.
7. Store only provider name, authority/reference, amount, status, timestamps, and safe diagnostic text in `gateway_payment_attempts`. Never store API tokens, merchant secrets, or full sensitive provider payloads.
8. Keep callback URLs HTTPS in staging/production and validate provider callback parameters.

## Private configuration

The eventual provider adapter may use environment secrets such as a provider-specific merchant ID/token and a public HTTPS callback URL. Keep them in the hosting provider's secret manager or private environment file. Never commit credentials to GitHub or put them in storefront JavaScript.

## Provider selection

Zarinpal is a possible future adapter, not a confirmed choice. The current schema and contract do not assume Zarinpal-specific authority formats or API behavior. Once the provider is selected, implement its adapter and callback, then test success, cancellation, timeout, repeated callback, wrong amount, and failed verification in staging before enabling online payment.
