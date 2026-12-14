/**
 * Pure helpers for the per-conversation agent avatar. Kept free of React so
 * the client store can use them without pulling UI into the data layer.
 */
export const AGENT_AVATAR_COUNT = 9

export function randomAgentAvatarId(): number {
  return 1 + Math.floor(Math.random() * AGENT_AVATAR_COUNT)
}

export function isAgentAvatarId(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= AGENT_AVATAR_COUNT
  )
}

/**
 * Deterministic fallback for conversations that predate agent avatars: a
 * stable id derived from the conversation id, so legacy chats do not all
 * collapse onto the same avatar.
 */
export function agentAvatarIdForSeed(seed: string): number {
  let hash = 0
  for (let index = 0; index < seed.length; index++) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0
  }
  return 1 + (Math.abs(hash) % AGENT_AVATAR_COUNT)
}

/** Resolve the avatar to display for a conversation, never an invalid id. */
export function agentAvatarIdOrFallback(conversation: {
  id: string
  agentAvatarId?: number
}): number {
  return isAgentAvatarId(conversation.agentAvatarId)
    ? conversation.agentAvatarId
    : agentAvatarIdForSeed(conversation.id)
}
