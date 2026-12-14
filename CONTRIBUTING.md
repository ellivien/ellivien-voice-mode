# Contributing

Thank you for helping improve Ellivien Voice Mode.

Before opening a pull request:

1. Keep the lifecycle, providers and host contract companion- and
   provider-independent.
2. Add or update tests for every behavioural change.
3. Use synthetic fixtures only. Never include recordings, transcripts,
   conversation exports, prompts, memories, credentials, voice IDs or personal
   information.
4. Keep cloud credentials and provider configuration behind authenticated
   server routes with usage limits.
5. Preserve keyboard access, screen-reader status, reduced-motion behaviour and
   failure recovery.
6. Do not bundle a model, texture, animation, sound or voice without a complete
   provenance and permission review.
7. Update the integration and troubleshooting guides when a public contract
   changes.
8. Run `npm test`, `npm run audit:release-candidate` and include both results in
   the pull request description.

Bug reports should contain the EVM revision, browser and operating-system
versions, lifecycle state, stable error code and minimal synthetic reproduction.
Do not post credentials, recordings, private conversations or full request
headers in an issue.
