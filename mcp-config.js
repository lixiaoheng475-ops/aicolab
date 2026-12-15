"use strict";
// Which Supabase project the MCP owner pages talk to. Publishable keys are public by design (already in config.js).
// TEST first: set url/key to the test project (qypvdrjaaxqbgjpydmpp) and its publishable key.
// After the production rollout is approved, point it at R32_CONFIG (production) instead.
const R32_MCP_CONFIG = Object.freeze({
  url: "https://rkwmxxomsdyvwdckpngz.supabase.co",
  key: "sb_publishable_lPLFyJgWE8aIOZvRDacBiQ_t9rFKR0Z",
  label: "PROD",
});
