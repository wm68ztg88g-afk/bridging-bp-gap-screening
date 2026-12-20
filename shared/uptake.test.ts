import assert from "node:assert/strict";
import { test } from "node:test";
import { insertScreeningSchema, insertDeclineSchema } from "./schema";
import { knownHtnBoolean, knownHtnLabel, countKnownHtn, uptake, DECLINE_REASON_MAX } from "./uptake";

const base = {
  volunteerCode: "X", screeningDate: "2026-12-20", patientName: "Test", dob: "1970-01-01", sex: "Female",
  ethnicity: "Prefer not to say", postcode: "SW17", phone: "07700900000", email: null, altContact: null, contactViaGp: false, noContactRoute: false,
  interpreterNeeded: false, registeredWithGp: false, gpPractice: null, hubLocation: "X", enrolledWithEmhip: null,
  bp1Systolic: 120, bp1Diastolic: 80, bp2Systolic: 120, bp2Diastolic: 80, bp3Systolic: 120, bp3Diastolic: 80,
  heightMethod: "Declined", weightMethod: "Declined", heightCm: null, weightKg: null, waistCm: null, waistDeclined: true,
  smokingStatus: "Never smoked", familyHistoryHtn: false, consentToContact: true,
  symptomsReported: false, pregnant: false, lastBpCheck: "Never", checkedBefore: "No",
};

test("known hypertension accepts Yes, No and Don't know only", () => {
  for (const v of ["Yes", "No", "Don't know"]) {
    assert.equal(insertScreeningSchema.safeParse({ ...base, knownHypertensionStatus: v }).success, true, v);
  }
  for (const v of [undefined, null, "", "yes", true]) {
    assert.equal(insertScreeningSchema.safeParse({ ...base, knownHypertensionStatus: v }).success, false, String(v));
  }
});

test("old boolean is derived from the three-way answer", () => {
  assert.equal(knownHtnBoolean("Yes"), true);
  assert.equal(knownHtnBoolean("No"), false);
  assert.equal(knownHtnBoolean("Don't know"), null);
});

test("labels fall back to the old boolean for earlier records", () => {
  assert.equal(knownHtnLabel("Don't know", null), "Don't know");
  assert.equal(knownHtnLabel(null, true), "Yes");
  assert.equal(knownHtnLabel(undefined, false), "No");
  assert.equal(knownHtnLabel(null, null), "Not recorded");
  assert.deepEqual(
    countKnownHtn([
      { knownHypertensionStatus: "Yes" }, { knownHypertension: true }, { knownHypertension: false },
      { knownHypertensionStatus: "Don't know", knownHypertension: null }, {},
    ]),
    { yes: 2, no: 1, dontKnow: 1, notRecorded: 1 },
  );
});

test("declines need a location; reason optional and capped; no personal fields kept", () => {
  assert.equal(insertDeclineSchema.safeParse({ volunteerCode: "X", hubLocation: "EMHIP hub" }).success, true);
  assert.equal(insertDeclineSchema.safeParse({ volunteerCode: "X", hubLocation: "EMHIP hub", reason: null }).success, true);
  assert.equal(insertDeclineSchema.safeParse({ volunteerCode: "X", hubLocation: "  " }).success, false);
  assert.equal(insertDeclineSchema.safeParse({ volunteerCode: "X", hubLocation: "EMHIP hub", reason: "x".repeat(DECLINE_REASON_MAX + 1) }).success, false);
  const parsed = insertDeclineSchema.parse({ volunteerCode: "X", hubLocation: "EMHIP hub", patientName: "Someone", phone: "0770" });
  assert.equal("patientName" in parsed, false);
  assert.equal("phone" in parsed, false);
});

test("uptake percentage", () => {
  assert.deepEqual(uptake(0, 0), { offered: 0, screened: 0, declined: 0, percent: null });
  assert.deepEqual(uptake(3, 1), { offered: 4, screened: 3, declined: 1, percent: 75 });
});
