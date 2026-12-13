// The test email and test phone (identity step 1), as the app shows them
// (pure, testable).
//
// The database makes both, in create_household and join_household, from
// 4 digits it picks itself; neither is ever read from a form. The email
// is "<first>.<last>.<digits>@familyfi.test" and the phone is stored as
// "0000000" and the digits. lib/profile-core.ts shows that phone as
// "+234 000 000 dddd" (phoneDisplay); a phone typed before step 1 is shown
// as typed.
//
// This file imports nothing that needs the server, so the sign-up and Join
// forms, which run in the browser, can read the example.

/** The read-only example on the sign-up and Join forms. */
export const TEST_EMAIL_EXAMPLE = "Your test email will look like ada.okafor.1234@familyfi.test";

/** The label for the test email on the success page and Profile. */
export const TEST_EMAIL_LABEL = "Test email";
