// Run with: npm test  (node's built-in runner; no extra dependencies)
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, categorize, parseLine } from "../analyzer.ts";
import type { LogLine } from "../types.ts";

const WINDOW = 6 * 3600_000;
const line = (text: string, ts = Date.now()): LogLine => ({ ts, line: text, labels: { container: "clean_os", level: "error" } });

// Real production samples.
const DECLINED =
  "[Nest] 1  - 12/14/2026, 3:46:26 PM   ERROR [HamimPaymentService] Charge failed. Status: DECLINED { tapChargeId: 'chg_LV01G2420261546Ro6r1412746', paymentId: 'ea7b8dbe-b31f-4a32-b89e-f0881e96c84a' }";
const OUT_OF_ZONE =
  "[Nest] 1  - 12/14/2026, 4:39:39 PM   ERROR [BookingCreationService] saveSingleBookingData failed after 50ms { error: 'هذه الخدمة غير متوفرة في منطقتك', stack: 'BadRequestException: هذه الخدمة غير متوفرة في منطقتك\\n    at OperationalValidationService.validateWorkOrderEligibility (/app/dist/modules/bookings/services/operational-validation.service.js:93:19)\\n    at async EntityManager.transaction (/app/node_modules/typeorm/entity-manager/EntityManager.js:75:28)', serviceId: '54edf314-1bcd-4ac4-9822-986276fb1b61' }";

test("a declined card is not a high-severity issue", () => {
  const [issue] = analyze([line(DECLINED)], WINDOW).issues;
  assert.equal(issue.severity, "low");
});

test("a BadRequestException thrown inside a typeorm transaction is validation, not database", () => {
  const p = parseLine(line(OUT_OF_ZONE));
  assert.equal(categorize(p), "validation");
  const [issue] = analyze([line(OUT_OF_ZONE)], WINDOW).issues;
  assert.equal(issue.category, "validation");
  assert.equal(issue.severity, "low");
});

test("expected outcomes can rise with volume but never reach high", () => {
  const many = Array.from({ length: 600 }, () => line(DECLINED));
  const [issue] = analyze(many, WINDOW).issues;
  assert.equal(issue.severity, "medium");
});

test("unknown payment failures still rank high", () => {
  const line1 = "[Nest] 1  - 12/14/2026, 3:46:26 PM   ERROR [HamimPaymentService] Payment not found for Tap charge ID chg_123";
  const [issue] = analyze([line(line1)], WINDOW).issues;
  assert.equal(issue.category, "payment");
  assert.equal(issue.severity, "high");
});

test("real database errors still rank high", () => {
  const db = "[Nest] 1  - 12/14/2026, 4:00:00 PM   ERROR [BookingService] QueryFailedError: deadlock detected";
  const [issue] = analyze([line(db)], WINDOW).issues;
  assert.equal(issue.category, "database");
  assert.equal(issue.severity, "high");
});

test("a 5xx is never treated as an expected outcome", () => {
  const j = JSON.stringify({ level: "error", message: "BadRequestException wrapped", status: 500, url: "/x", method: "GET" });
  const [issue] = analyze([line(j)], WINDOW).issues;
  assert.notEqual(issue.severity, "low");
});
