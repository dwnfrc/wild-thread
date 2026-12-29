/**
 * Ends the reply in the command the settings show for AI agents. The server breaks the word up in what it hands them
 * (apps/server/src/agent/markdown.ts): copied into a reply, a comment's line with this word alone would end the reply
 * there, and the shell would run the lines after it. It stays the same within a major version: instructions already
 * pasted into repositories keep the word they were copied with (ADR-026).
 */
export const agentReplyEnd = "WILD_THREAD_REPLY";
