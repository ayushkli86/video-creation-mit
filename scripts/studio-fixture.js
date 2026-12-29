// The test runner can be killed before its cleanup hook gets a chance to run.
// Never leave a temporary studio or its HTTP port running in that case.
process.once("disconnect", () => process.exit());
await import("../src/server.js");
