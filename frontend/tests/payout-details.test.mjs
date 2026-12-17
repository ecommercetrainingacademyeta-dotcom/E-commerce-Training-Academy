// Run with `npm test` (Node strips the TypeScript types of the imported module).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as ui from "../lib/payout-details.ts";
import * as server from "../../backend/src/utils/payout-details.ts";

const BANK = { type: "BANK", label: "My SBI", accountHolderName: "Ravi Kumar", accountNumber: "1234 5678 4821", confirmAccountNumber: "123456784821", ifsc: "sbin0001234" };
const UPI = { type: "UPI", label: "My UPI", upiId: " Ravi.Kumar@OkAxis " };

test("the form uses exactly the server's format rules", () => {
  for (const name of ["IFSC_PATTERN", "UPI_ID_PATTERN", "ACCOUNT_NUMBER_PATTERN"]) assert.equal(ui[name].source, server[name].source, name);
  for (const v of ["  sbin0001234 ", "Ravi@OkAxis ", "1234 5678-4821"]) {
    assert.equal(ui.normalizeIfsc(v), server.normalizeIfsc(v));
    assert.equal(ui.normalizeUpiId(v), server.normalizeUpiId(v));
    assert.equal(ui.normalizeAccountNumber(v), server.normalizeAccountNumber(v));
  }
});

test("valid bank and UPI details pass (spaces, case and grouping forgiven)", () => {
  assert.equal(ui.payoutFormError(BANK), null);
  assert.equal(ui.payoutFormError(UPI), null);
  assert.equal(ui.payoutFormError({ ...UPI, upiId: "9876543210@ybl" }), null);
  assert.equal(ui.payoutFormError({ ...UPI, upiId: "ravi_k-1@paytm" }), null);
});

test("each mistake gets its own message", () => {
  const M = ui.PAYOUT_MESSAGES;
  assert.equal(ui.payoutFormError({ ...UPI, label: "x" }), M.label);
  assert.equal(ui.payoutFormError({ ...UPI, upiId: "ravikumar" }), M.upiId);
  assert.equal(ui.payoutFormError({ ...UPI, upiId: "ravi@" }), M.upiId);
  assert.equal(ui.payoutFormError({ ...BANK, accountHolderName: " " }), M.accountHolderName);
  assert.equal(ui.payoutFormError({ ...BANK, accountNumber: "12345", confirmAccountNumber: "12345" }), M.accountNumber);
  assert.equal(ui.payoutFormError({ ...BANK, accountNumber: "1234ABCD", confirmAccountNumber: "1234ABCD" }), M.accountNumber);
  assert.equal(ui.payoutFormError({ ...BANK, confirmAccountNumber: "123456784812" }), M.confirmAccountNumber);
  assert.equal(ui.payoutFormError({ ...BANK, confirmAccountNumber: "" }), M.confirmAccountNumber);
  assert.equal(ui.payoutFormError({ ...BANK, ifsc: "SBIN1001234" }), M.ifsc);
  assert.equal(ui.payoutFormError({ ...BANK, ifsc: "SBI0001234" }), M.ifsc);
});

test("admin rows follow a bank transfer form's order", () => {
  assert.deepEqual(ui.payoutDetailRows({ type: "BANK", accountHolderName: "R*** K****", accountNumber: "XXXXXXXX4821", ifsc: "SBIN0001234" }).map(([l]) => l), ["Account holder", "Account number", "IFSC"]);
  assert.deepEqual(ui.payoutDetailRows({ type: "UPI", upiId: "ra****@okaxis" }), [["UPI ID", "ra****@okaxis"]]);
  assert.equal(ui.REVEAL_VISIBLE_MS, 60_000);
});

test("the form's messages are the ones the server sends", async () => {
  const { readFile } = await import("node:fs/promises");
  const validation = await readFile(new URL("../../backend/src/utils/validation.ts", import.meta.url), "utf8");
  for (const [field, message] of Object.entries(ui.PAYOUT_MESSAGES)) assert.ok(validation.includes(`${field}: ${JSON.stringify(message)}`), field);
});
