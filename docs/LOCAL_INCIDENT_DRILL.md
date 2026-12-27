# Local incident drill — delayed message delivery under load

## Observed behavior

In the baseline three-second stress intervals, 50 concurrent synthetic users produced delivery p95 values of approximately 870 ms, 822 ms and 1,556 ms. The third interval exceeded the target of one second. No unexpected HTTP errors, missing deliveries or duplicate socket events occurred. At 100 users, all three delivery p95 values exceeded a second.

## Diagnosis

The worker polled every 500 ms and claimed up to 20 events per dispatch. At faster arrival rates, the limited batch size and timer cadence allowed queued events to wait for additional poll cycles. The observed delay includes application submission, database persistence, dispatch and Socket.IO delivery. The measurements identify an overload symptom, while the polling explanation is a working hypothesis.

## Response

Reduced the dispatcher polling interval to 100 ms and increased the maximum batch to 40 events. Preserved idempotent message identity, lease ownership, authorization and client reconciliation. Repeated the same local load harness at 10, 50 and 100 concurrent users to compare the change.

## Recovery drill

The harness terminates the worker, submits a new message while dispatch is down, starts a replacement worker and verifies that the recipient receives the committed message. Existing browser tests separately verify API restart, expired worker lease recovery and duplicate-free rendered history.

## Follow-up

Monitor queue age, delivery latency, worker attempts and pool saturation. Evaluate the cost of more frequent polls at idle and sustained traffic. Production sizing and failure behavior during a provider or network outage require separate deployment evidence.
