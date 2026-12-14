import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { z } from 'zod'
import {
  AgentStep,
  ChatMessage,
  Conversation,
  ModelProfile,
  RemoteDesktopSession,
  RemoteDesktopStatus,
  THINKING_EFFORT_LEVELS,
  type ThinkingEffort,
} from '../types'
import type { VncConnection } from '../lib/vnc'
import { randomAgentAvatarId, AGENT_AVATAR_COUNT } from '../lib/agent-avatar'

const STORAGE_KEY = 'crew_storage'
const LEGACY_STORAGE_KEY = 'Dots_clone_storage'

// One-time migration from the pre-rename storage key. The data is copied
// before zustand/persist reads localStorage, then the legacy key is removed.
if (typeof window !== 'undefined') {
  try {
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY)
    if (legacy !== null && !window.localStorage.getItem(STORAGE_KEY)) {
      window.localStorage.setItem(STORAGE_KEY, legacy)
      window.localStorage.removeItem(LEGACY_STORAGE_KEY)
    }
  } catch {
    // localStorage may be unavailable (private mode, blocked storage).
    // The store falls back to an in-memory state, like any other load error.
  }
}

interface ChatState {
  conversations: Conversation[]
  currentConversationId: string | null
  selectedModelId: string | null
  thinkingEffort: ThinkingEffort
  /** Public model metadata only; API keys live server-side. */
  modelProfiles: ModelProfile[]
  remoteDesktops: Record<string, RemoteDesktopSession>
  isStreaming: boolean
  isSidebarOpen: boolean
  isMobileSidebarOpen: boolean
  isModelMenuOpen: boolean

  // Actions
  createConversation: (title?: string) => string
  selectConversation: (id: string | null) => void
  deleteConversation: (id: string) => void
  clearAllConversations: () => void
  addMessage: (conversationId: string, message: ChatMessage) => void
  updateMessageContent: (conversationId: string, messageId: string, content: string) => void
  appendAgentStep: (conversationId: string, messageId: string, step: AgentStep) => void
  setConversationAgentAvatar: (conversationId: string, avatarId: number) => void
  updateAgentStep: (
    conversationId: string,
    messageId: string,
    stepId: string,
    patch: Partial<Pick<AgentStep, 'label' | 'detail' | 'status'>>
  ) => void
  updateConversationTitle: (conversationId: string, title: string) => void
  setStreaming: (isStreaming: boolean) => void
  selectModel: (id: string | null) => void
  setThinkingEffort: (effort: ThinkingEffort) => void
  setModelMenuOpen: (open: boolean) => void
  setModelProfiles: (profiles: ModelProfile[]) => void
  addModelProfile: (profile: ModelProfile) => void
  removeModelProfile: (id: string) => void
  connectRemoteDesktop: (conversationId: string, connection: VncConnection) => void
  setRemoteDesktopStatus: (
    conversationId: string,
    status: RemoteDesktopStatus,
    errorMessage?: string | null
  ) => void
  setRemoteDesktopMinimized: (conversationId: string, minimized: boolean) => void
  disconnectRemoteDesktop: (conversationId: string) => void
  toggleSidebar: () => void
  setSidebarOpen: (open: boolean) => void
  setMobileSidebarOpen: (open: boolean) => void
  resetToNewChat: () => void
}

// localStorage is outside our trust boundary: validate everything rehydrated
// from it before it reaches the store.
const agentStepSchema = z.object({
  id: z.string().min(1).max(120),
  kind: z.enum(['action', 'question', 'answer', 'error']),
  label: z.string().max(4000),
  detail: z.string().max(4000).optional(),
  status: z.enum(['running', 'done', 'error']),
})

const chatMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string(),
  createdAt: z.number(),
  agentSteps: z.array(agentStepSchema).max(100).optional(),
})

const conversationSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  messages: z.array(chatMessageSchema),
  agentAvatarId: z.number().int().min(1).max(AGENT_AVATAR_COUNT).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})

const persistedChatStateSchema = z.object({
  conversations: z.array(conversationSchema),
  currentConversationId: z.string().nullable(),
  selectedModelId: z.string().nullable(),
  thinkingEffort: z.enum(THINKING_EFFORT_LEVELS).optional().default('auto'),
  isSidebarOpen: z.boolean(),
})

type PersistedChatState = z.infer<typeof persistedChatStateSchema>

// v0 persisted the selected model by name and shipped three hardcoded default
// models. Older versions also persisted model API keys in localStorage; that
// data is deliberately discarded here and never migrated.
const legacyPersistedChatStateSchema = z.object({
  conversations: z.array(conversationSchema).optional(),
  currentConversationId: z.string().nullable().optional(),
  selectedModel: z.string().nullable().optional(),
  isSidebarOpen: z.boolean().optional(),
})

function redactSensitiveStepDetails(conversation: Conversation): Conversation {
  return {
    ...conversation,
    messages: conversation.messages.map((message) => {
      if (!message.agentSteps) return message

      return {
        ...message,
        agentSteps: message.agentSteps.map((step) => {
          // Answers to agent questions and text typed into the remote machine
          // may contain passwords or OTPs. Keep them in memory for the live
          // transcript, but never write them to localStorage.
          const sensitive =
            step.kind === 'answer' || (step.kind === 'action' && step.label === 'Type text')
          if (!sensitive) return step

          return {
            id: step.id,
            kind: step.kind,
            label: step.label,
            status: step.status,
          }
        }),
      }
    }),
  }
}

export const useChatStore = create<ChatState>()(
  persist(
    (set) => ({
      conversations: [],
      currentConversationId: null, // Start with empty state initially to showcase "What can I help with?"
      selectedModelId: null, // No default models: users must add/select one before chatting
      thinkingEffort: 'auto',
      modelProfiles: [],
      remoteDesktops: {}, // Per-conversation VNC sessions, in memory only (credentials are never persisted)
      isStreaming: false,
      isSidebarOpen: true,
      isMobileSidebarOpen: false,
      isModelMenuOpen: false,

      createConversation: (title = 'New chat') => {
        const id = 'conv-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)
        const newConversation: Conversation = {
          id,
          title,
          messages: [],
          agentAvatarId: randomAgentAvatarId(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }

        set((state) => ({
          conversations: [newConversation, ...state.conversations],
          currentConversationId: id,
          isMobileSidebarOpen: false,
        }))

        return id
      },

      selectConversation: (id) => {
        set({
          currentConversationId: id,
          isMobileSidebarOpen: false,
        })
      },

      resetToNewChat: () => {
        set({
          currentConversationId: null,
          isMobileSidebarOpen: false,
        })
      },

      deleteConversation: (id) => {
        set((state) => {
          const nextConversations = state.conversations.filter((c) => c.id !== id)
          const nextActiveId =
            state.currentConversationId === id
              ? nextConversations.length > 0
                ? null // Return to empty state if active conversation is deleted
                : null
              : state.currentConversationId

          const nextRemoteDesktops = { ...state.remoteDesktops }
          delete nextRemoteDesktops[id]

          return {
            conversations: nextConversations,
            currentConversationId: nextActiveId,
            remoteDesktops: nextRemoteDesktops,
          }
        })
      },

      clearAllConversations: () => {
        set({
          conversations: [],
          currentConversationId: null,
          remoteDesktops: {},
          isMobileSidebarOpen: false,
        })
      },

      addMessage: (conversationId, message) => {
        set((state) => {
          let found = false
          const updatedConversations = state.conversations.map((conv) => {
            if (conv.id === conversationId) {
              found = true
              // Auto-update title if it was default 'New chat' and first message is from user
              let newTitle = conv.title
              if (conv.title === 'New chat' && message.role === 'user') {
                newTitle = message.content.slice(0, 36).trim() || 'New chat'
              }
              return {
                ...conv,
                title: newTitle,
                updatedAt: Date.now(),
                messages: [...conv.messages, message],
              }
            }
            return conv
          })

          if (!found) {
            const newConv: Conversation = {
              id: conversationId,
              title: message.role === 'user' ? message.content.slice(0, 36).trim() || 'New chat' : 'New chat',
              createdAt: Date.now(),
              updatedAt: Date.now(),
              agentAvatarId: randomAgentAvatarId(),
              messages: [message],
            }
            return {
              conversations: [newConv, ...state.conversations],
              currentConversationId: conversationId,
            }
          }

          return {
            conversations: updatedConversations,
          }
        })
      },

      updateMessageContent: (conversationId, messageId, content) => {
        set((state) => ({
          conversations: state.conversations.map((conv) => {
            if (conv.id === conversationId) {
              return {
                ...conv,
                updatedAt: Date.now(),
                messages: conv.messages.map((msg) =>
                  msg.id === messageId ? { ...msg, content } : msg
                ),
              }
            }
            return conv
          }),
        }))
      },

      appendAgentStep: (conversationId, messageId, step) => {
        set((state) => ({
          conversations: state.conversations.map((conv) => {
            if (conv.id !== conversationId) return conv

            return {
              ...conv,
              updatedAt: Date.now(),
              messages: conv.messages.map((msg) =>
                msg.id === messageId
                  ? { ...msg, agentSteps: [...(msg.agentSteps ?? []), step].slice(-100) }
                  : msg
              ),
            }
          }),
        }))
      },

      updateAgentStep: (conversationId, messageId, stepId, patch) => {
        set((state) => ({
          conversations: state.conversations.map((conv) => {
            if (conv.id !== conversationId) return conv

            return {
              ...conv,
              updatedAt: Date.now(),
              messages: conv.messages.map((msg) =>
                msg.id === messageId
                  ? {
                      ...msg,
                      agentSteps: msg.agentSteps?.map((step) =>
                        step.id === stepId ? { ...step, ...patch } : step
                      ),
                    }
                  : msg
              ),
            }
          }),
        }))
      },

      updateConversationTitle: (conversationId, title) => {
        set((state) => ({
          conversations: state.conversations.map((conv) =>
            conv.id === conversationId ? { ...conv, title } : conv
          ),
        }))
      },

      setConversationAgentAvatar: (conversationId, avatarId) => {
        if (!Number.isInteger(avatarId) || avatarId < 1 || avatarId > AGENT_AVATAR_COUNT) return
        set((state) => ({
          conversations: state.conversations.map((conv) =>
            conv.id === conversationId ? { ...conv, agentAvatarId: avatarId } : conv
          ),
        }))
      },

      setStreaming: (isStreaming) => set({ isStreaming }),

      selectModel: (selectedModelId) => set({ selectedModelId }),
      setThinkingEffort: (thinkingEffort) => set({ thinkingEffort }),

      setModelMenuOpen: (isModelMenuOpen) => set({ isModelMenuOpen }),

      setModelProfiles: (profiles) => {
        set((state) => ({
          modelProfiles: profiles,
          selectedModelId:
            state.selectedModelId && profiles.some((profile) => profile.id === state.selectedModelId)
              ? state.selectedModelId
              : null,
        }))
      },

      addModelProfile: (profile) => {
        set((state) => ({
          modelProfiles: [...state.modelProfiles.filter((item) => item.id !== profile.id), profile],
          selectedModelId: profile.id,
        }))
      },

      removeModelProfile: (id) => {
        set((state) => ({
          modelProfiles: state.modelProfiles.filter((profile) => profile.id !== id),
          selectedModelId: state.selectedModelId === id ? null : state.selectedModelId,
        }))
      },

      connectRemoteDesktop: (conversationId, connection) => {
        set((state) => ({
          remoteDesktops: {
            ...state.remoteDesktops,
            [conversationId]: {
              host: connection.host,
              port: connection.port,
              username: connection.username,
              password: connection.password,
              status: 'connecting',
              errorMessage: null,
              minimized: false,
            },
          },
        }))
      },

      setRemoteDesktopStatus: (conversationId, status, errorMessage = null) => {
        set((state) => {
          const desktop = state.remoteDesktops[conversationId]
          if (!desktop) return {}
          return {
            remoteDesktops: {
              ...state.remoteDesktops,
              [conversationId]: { ...desktop, status, errorMessage },
            },
          }
        })
      },

      setRemoteDesktopMinimized: (conversationId, minimized) => {
        set((state) => {
          const desktop = state.remoteDesktops[conversationId]
          if (!desktop) return {}
          return {
            remoteDesktops: {
              ...state.remoteDesktops,
              [conversationId]: { ...desktop, minimized },
            },
          }
        })
      },

      disconnectRemoteDesktop: (conversationId) => {
        set((state) => {
          if (!state.remoteDesktops[conversationId]) return {}
          const nextRemoteDesktops = { ...state.remoteDesktops }
          delete nextRemoteDesktops[conversationId]
          return { remoteDesktops: nextRemoteDesktops }
        })
      },

      toggleSidebar: () => set((state) => ({ isSidebarOpen: !state.isSidebarOpen })),

      setSidebarOpen: (isSidebarOpen) => set({ isSidebarOpen }),

      setMobileSidebarOpen: (isMobileSidebarOpen) => set({ isMobileSidebarOpen }),
    }),
    {
      name: STORAGE_KEY,
      version: 2,
      storage: createJSONStorage(() => localStorage),
      // Only chat history and UI state persist. Model profiles, including API
      // keys, live in a server-side encrypted httpOnly cookie.
      partialize: (state): PersistedChatState => ({
        conversations: state.conversations.map(redactSensitiveStepDetails),
        currentConversationId: state.currentConversationId,
        selectedModelId: state.selectedModelId,
        thinkingEffort: state.thinkingEffort,
        isSidebarOpen: state.isSidebarOpen,
      }),
      migrate: (persistedState) => {
        const parsed = legacyPersistedChatStateSchema.safeParse(persistedState)
        if (!parsed.success) {
          return {
            conversations: [],
            currentConversationId: null,
            selectedModelId: null,
            thinkingEffort: 'auto',
            isSidebarOpen: true,
          }
        }

        // Legacy model records contained plaintext API keys in localStorage,
        // so the selection is dropped along with them.
        return {
          conversations: parsed.data.conversations ?? [],
          currentConversationId: parsed.data.currentConversationId ?? null,
          selectedModelId: null,
          thinkingEffort: 'auto',
          isSidebarOpen: parsed.data.isSidebarOpen ?? true,
        }
      },
      merge: (persistedState, currentState) => {
        const parsed = persistedChatStateSchema.safeParse(persistedState)
        if (!parsed.success) return currentState

        const {
          conversations,
          currentConversationId,
          selectedModelId,
          thinkingEffort,
          isSidebarOpen,
        } = parsed.data

        // A reload interrupts any in-flight run. Do not leave spinners that
        // can never finish. Redact old sensitive agent details at the same
        // time so they cannot survive in memory or get re-written.
        const hydratedConversations = conversations
          .map(redactSensitiveStepDetails)
          .map((conversation) => ({
            ...conversation,
            messages: conversation.messages.map((message) => ({
              ...message,
              ...(message.agentSteps
                ? {
                    agentSteps: message.agentSteps.map((step) =>
                      step.status === 'running' ? { ...step, status: 'error' as const } : step
                    ),
                  }
                : {}),
            })),
          }))

        return {
          ...currentState,
          conversations: hydratedConversations,
          // Drop dangling conversation references. Model ids are validated
          // once the server-provided profile list arrives.
          currentConversationId:
            currentConversationId &&
            hydratedConversations.some((conversation) => conversation.id === currentConversationId)
              ? currentConversationId
              : null,
          selectedModelId,
          thinkingEffort,
          isSidebarOpen,
        }
      },
    }
  )
)
