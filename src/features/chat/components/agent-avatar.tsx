'use client'

import React, { useState } from 'react'
import Image from 'next/image'
import { Check } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { AGENT_AVATAR_COUNT, isAgentAvatarId } from '../lib/agent-avatar'

interface AgentAvatarProps {
  avatarId: number
  className?: string
  size?: number
  priority?: boolean
}

/**
 * The agent avatar shown for a conversation. Guaranteed valid: invalid input
 * falls back to avatar 1 so the image never 404s.
 */
export function AgentAvatar({ avatarId, className = 'h-7 w-7', size = 28, priority = false }: AgentAvatarProps) {
  const safeId = isAgentAvatarId(avatarId) ? avatarId : 1

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#2a2a2a] shadow-xs ${className}`}
    >
      <Image
        src={`/avatars/${safeId}.svg`}
        alt={`Agent avatar ${safeId}`}
        width={size}
        height={size}
        unoptimized
        priority={priority}
        className="h-full w-full object-cover"
      />
    </div>
  )
}

interface AgentAvatarPickerProps {
  avatarId: number
  onSelect: (avatarId: number) => void
  className?: string
  size?: number
}

/**
 * Trigger that opens a grid of the available agent avatars. The chosen avatar
 * persists for the whole conversation (handled by the store).
 */
export function AgentAvatarPicker({ avatarId, onSelect, className = 'h-8 w-8', size = 32 }: AgentAvatarPickerProps) {
  const [open, setOpen] = useState(false)
  const currentId = isAgentAvatarId(avatarId) ? avatarId : 1

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="group relative shrink-0 rounded-full outline-none transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          title="Change agent avatar"
          aria-label="Change agent avatar"
        >
          <AgentAvatar avatarId={currentId} className={className} size={size} priority />
          <span
            className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-transparent transition group-hover:ring-white/40"
            aria-hidden="true"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="w-auto p-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Agent avatar
        </p>
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          {Array.from({ length: AGENT_AVATAR_COUNT }, (_, index) => index + 1).map((id) => {
            const isSelected = id === currentId
            return (
              <button
                key={id}
                type="button"
                aria-pressed={isSelected}
                aria-label={`Agent avatar ${id}`}
                onClick={() => {
                  if (!isSelected) onSelect(id)
                  setOpen(false)
                }}
                className={`relative flex h-12 w-12 items-center justify-center rounded-full transition active:scale-95 ${
                  isSelected ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-popover' : 'hover:bg-accent'
                }`}
              >
                <AgentAvatar avatarId={id} className="h-10 w-10" size={40} />
                {isSelected && (
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-400 text-black shadow">
                    <Check className="h-2.5 w-2.5" aria-hidden="true" />
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <p className="mt-2 max-w-56 text-[11px] leading-relaxed text-muted-foreground">
          Pick the agent that answers in this conversation. It stays fixed for the whole chat.
        </p>
      </PopoverContent>
    </Popover>
  )
}
