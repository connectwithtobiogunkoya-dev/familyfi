// Tests for the sign-up and Join forms' name boxes and on-device checks.
//
// Run with: npm test

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EMPTY_PERSON, NAME_SENTENCES, checkPersonOnDevice, joinFullName, splitFullName } from "./person-form-core.ts";

const NOW = new Date("2026-12-13T12:00:00Z");
const GOOD = {
  firstName: "Ada",
  lastName: "Okafor",
  phone: "00012345678",
  dateOfBirth: "1990-05-01",
  role: "wife" as const,
  nin: "00011112222",
  bvn: "00033334444",
  householdName: "",
  termsTicked: true,
};

describe("First name and Last name", () => {
  it("are trimmed and joined by one space into the full name", () => {
    assert.equal(joinFullName(" Ada ", " Okafor "), "Ada Okafor");
    assert.equal(joinFullName("Ada", ""), "Ada");
    assert.equal(joinFullName("", ""), "");
  });

  it("a full name splits at its first space", () => {
    assert.deepEqual(splitFullName("Ada Okafor"), { firstName: "Ada", lastName: "Okafor" });
    assert.deepEqual(splitFullName("Ada Ngozi Okafor"), { firstName: "Ada", lastName: "Ngozi Okafor" });
    assert.deepEqual(splitFullName("Ada"), { firstName: "Ada", lastName: "" });
  });

  it("the empty person has every box empty", () => {
    assert.deepEqual(EMPTY_PERSON, { firstName: "", lastName: "", phone: "", dateOfBirth: "", role: "", nin: "", bvn: "" });
  });
});

describe("the on-device checks", () => {
  it("good details have no problems, and a NIN ending in 99 is left to the server", () => {
    assert.deepEqual(checkPersonOnDevice(GOOD, NOW), {});
    assert.deepEqual(checkPersonOnDevice({ ...GOOD, nin: "00011112299" }, NOW), {});
  });

  it("empty name boxes get their own sentences, and no full-name sentence", () => {
    const problems = checkPersonOnDevice({ ...GOOD, firstName: " ", lastName: "" }, NOW);
    assert.equal(problems.firstName, NAME_SENTENCES.firstName);
    assert.equal(problems.lastName, NAME_SENTENCES.lastName);
    assert.equal(problems.fullName, undefined);
    assert.deepEqual(NAME_SENTENCES, { firstName: "Enter a first name.", lastName: "Enter a last name." });
  });

  it("a full name over 100 characters uses the server's sentence", () => {
    const problems = checkPersonOnDevice({ ...GOOD, lastName: "x".repeat(100) }, NOW);
    assert.equal(problems.fullName, "The full name can be at most 100 characters.");
  });

  it("every other field uses the server's own sentence", () => {
    const problems = checkPersonOnDevice(
      { ...GOOD, phone: "08012345678", dateOfBirth: "", role: "", nin: "1", bvn: "", termsTicked: false },
      NOW,
    );
    assert.deepEqual(problems, {
      phone: "Use a test phone number: 11 digits starting with 000.",
      dateOfBirth: "Enter a date of birth.",
      role: "Choose Husband or Wife.",
      nin: "Use a test NIN: 11 digits starting with 000.",
      bvn: "Enter a test BVN.",
      testTermsAccepted: "Tick the box to confirm you understand this is a test environment.",
    });
  });

  it("under 18 is caught on the phone too", () => {
    assert.equal(checkPersonOnDevice({ ...GOOD, dateOfBirth: "2015-01-01" }, NOW).dateOfBirth, "You must be 18 or over to sign up.");
  });
});
