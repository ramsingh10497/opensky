# OpenSky instruction architecture

## Plan and boundaries

1. Build a pure CommonJS instruction composer. Give it explicit session capabilities from the main process, a response mode and provider formatting requirements. It must never load files, inspect a screen, read account information or call a model.
2. Start desktop prompts with the same identity, user intent, evidence, consent, recovery and Stop rules. Describe local Skills and Schedules only in the interactive app. Distinguish explaining how to use a feature from actually invoking it. Adapt app launching, recording, terminal proposals and input to the session scope. Keep settings and user preferences separate from capability decisions.
3. Feed this policy into ChatGPT subscription threads, Chat Completions and its gateway subclasses, OpenAI Responses, Realtime, both Gemini Live protocols and local vision. Keep batching, language, provider schemas, audio handling and tool-result formats in their existing paths. Use narrow profiles for history-only replies, local visual answers and scheduled text. Keep classifier, pointing, transcription and caption-only protocols specialized. MiniCPM's full-duplex transport has no instruction field in the current adapter.
4. Preserve the lifetime of each provider session. Rebuild on each new request where the protocol supports it. On long-lived connections the initial policy describes conditional limits. Only local resolution can supply a selected Skill and its preview status to a turn. Conversation history, tool results and current observations stay in the existing request flow. Never copy the Skill catalog, schedules, unrelated history or credentials into the shared instructions.
5. Keep execution authority in the existing main-process guards, one-use views and independent approval windows. No new storage, network endpoint or permission. A prompt cannot approve actions. Scheduled work gets only the reviewed task in a fresh tool-free thread.

## Acceptance

Inspect actual outbound messages with synthetic providers. Exercise typed and spoken paths, provider-specific formatting, unsupported capabilities, restricted windows, read-only turns, selected Skills, stale conversation isolation, scheduled prompts, and Stop. Run the repository checks plus isolated Electron scheduler and continuation smoke tests. No personal profile or external action is needed.
