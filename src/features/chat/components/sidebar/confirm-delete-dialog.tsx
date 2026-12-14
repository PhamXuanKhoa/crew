'use client'

import React, { useState } from 'react'
import { Trash2, TriangleAlert } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { Conversation } from '../../types'

interface ConfirmDeleteConversationDialogProps {
  conversation: Conversation | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (id: string) => void
}

export function ConfirmDeleteConversationDialog({
  conversation,
  open,
  onOpenChange,
  onConfirm,
}: ConfirmDeleteConversationDialogProps) {
  // Keep the last conversation in memory so the dialog stays intact while its
  // exit animation plays after the conversation is deleted. Render-time state
  // adjustment is the React-recommended alternative to a setState-in-effect.
  const [snapshot, setSnapshot] = useState<Conversation | null>(null)
  const [lastConversation, setLastConversation] = useState<Conversation | null>(null)
  if (conversation !== lastConversation) {
    setLastConversation(conversation)
    if (conversation) setSnapshot(conversation)
  }

  const shown = conversation ?? snapshot
  const title = shown?.title?.trim() || 'New chat'

  const handleConfirm = () => {
    if (!shown) return
    onConfirm(shown.id)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground sm:max-w-sm">
        <DialogHeader>
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <TriangleAlert className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0 space-y-1">
              <DialogTitle className="text-base font-semibold text-foreground">
                Delete conversation?
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">{title}</span> will be permanently
                deleted. This action cannot be undone.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogFooter className="border-t border-border sm:justify-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={handleConfirm}
            className="gap-1.5"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
