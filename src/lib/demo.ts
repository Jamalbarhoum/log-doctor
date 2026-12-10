import { randomUUID } from "node:crypto";
import type { LogLine } from "./types";

/**
 * Synthetic lines shaped like booking_api's winston output. Used only when no
 * GRAFANA_TOKEN is set, so the UI can be tried before Grafana is connected.
 */
const PATTERNS: { weight: number; container: string; make: () => Record<string, unknown> | string }[] = [
  {
    weight: 40,
    container: "booking-api",
    make: () => ({
      level: "error",
      message: randomUUID(),
      method: "PATCH",
      url: "/v1/cancelled-appointments/unassign",
      status: 400,
      body: {},
      response: { message: "طلب غير صالح. يرجى التحقق من البيانات المقدمة", errors: { appointments: ["validation.isArray"] } },
    }),
  },
  {
    weight: 12,
    container: "booking-api",
    make: () => ({
      level: "error",
      message: "QueryFailedError: duplicate key value violates unique constraint \"UQ_appointment_slot\"",
      method: "POST",
      url: `/v1/appointments`,
      status: 500,
      stack: "QueryFailedError: duplicate key value violates unique constraint\n    at PostgresQueryRunner.query (/app/node_modules/typeorm/driver/postgres/PostgresQueryRunner.js:219:19)\n    at AppointmentsService.create (/app/dist/src/appointments/appointments.service.js:148:27)",
    }),
  },
  {
    weight: 6,
    container: "appointment-scheduler",
    make: () => ({
      level: "error",
      message: "Zoho Books account transactions sync failed",
      company: "ALNATHIFH",
      error: "لا يوجد معرّف منظمة Zoho Books مضبوط للشركة ALNATHIFH.",
      syncLogId: randomUUID(),
    }),
  },
  {
    weight: 8,
    container: "booking-api",
    make: () => ({
      level: "error",
      message: "Payment webhook processing failed",
      method: "POST",
      url: "/v1/payments/webhook",
      status: 500,
      error: { message: `Cannot read properties of undefined (reading 'charge_id')` },
    }),
  },
  {
    weight: 10,
    container: "booking-api",
    make: () => ({
      level: "warn",
      message: `Request to maps provider timed out after ${8000 + Math.floor(Math.random() * 3000)}ms`,
      error: "ETIMEDOUT",
    }),
  },
  {
    weight: 9,
    container: "booking-api",
    make: () => ({
      level: "error",
      message: randomUUID(),
      method: "GET",
      url: `/v1/customers/${Math.floor(Math.random() * 90000)}/addresses`,
      status: 404,
      response: { message: "العنوان غير موجود" },
    }),
  },
  {
    weight: 5,
    container: "booking-api",
    make: () => ({
      level: "error",
      message: randomUUID(),
      method: "GET",
      url: "/v1/dashboard/teams",
      status: 401,
      response: { message: "jwt expired" },
    }),
  },
  {
    weight: 2,
    container: "booking-api",
    make: () =>
      `[Nest] 1  - 12/10/2026, 9:14:03 AM   ERROR [ExceptionsHandler] FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory`,
  },
];

export function demoLogs(windowMs: number): LogLine[] {
  const now = Date.now();
  const total = PATTERNS.reduce((s, p) => s + p.weight, 0);
  const lines: LogLine[] = [];
  for (let i = 0; i < 900; i++) {
    let r = Math.random() * total;
    const p = PATTERNS.find((x) => (r -= x.weight) < 0) ?? PATTERNS[0];
    // Recent-skewed timestamps so some issues look "active now".
    const ts = now - Math.floor(Math.pow(Math.random(), 1.6) * windowMs);
    const body = p.make();
    const line = typeof body === "string" ? body : JSON.stringify({ ...body, timestamp: new Date(ts).toISOString() });
    lines.push({ ts, line, labels: { host: "booking-prod", container: p.container } });
  }
  return lines.sort((a, b) => b.ts - a.ts);
}
