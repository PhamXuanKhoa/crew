'use client'

import React from 'react'
import { Trash2 } from 'lucide-react'
import { Conversation } from '../../types'
import { agentAvatarIdOrFallback } from '../../lib/agent-avatar'
import { AgentAvatar } from '../agent-avatar'

interface ChatHistoryGroupProps {
  label: string
  conversations: Conversation[]
  activeId: string | null
  onSelect: (id: string) => void
  onDelete: (id: string) => void
}

export function ChatHistoryGroup({
  label,
  conversations,
  activeId,
  onSelect,
  onDelete,
}: ChatHistoryGroupProps) {
  if (conversations.length === 0) return null

  return (
    <div className="mb-4">
      {/* Group label */}
      <div className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </div>

      {/* List */}
      <div className="space-y-0.5">
        {conversations.map((conv) => {
          const isActive = conv.id === activeId

          return (
            <div
              key={conv.id}
              onClick={() => onSelect(conv.id)}
              className={`group relative flex items-center justify-between rounded-lg px-2.5 py-2 text-[13px] transition cursor-pointer select-none ${
                isActive
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground font-medium'
                  : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5 pr-2">
                <AgentAvatar
                  avatarId={agentAvatarIdOrFallback(conv)}
                  className="h-5 w-5"
                  size={20}
                />
                <span className="truncate">{conv.title || 'New chat'}</span>
              </div>

              {/* Delete button (visible on hover or active) */}
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete(conv.id)
                }}
                className="opacity-0 group-hover:opacity-100 rounded p-1 text-muted-foreground transition hover:bg-muted hover:text-destructive"
                title="Delete conversation"
                aria-label={`Delete ${conv.title}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

