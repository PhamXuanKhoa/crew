'use client'

import { Moon, Settings, Sun, Trash2 } from 'lucide-react'
import { useTheme } from 'next-themes'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useChatStore } from '../../store/use-chat-store'

/**
 * Bottom sidebar settings dropdown for toggling theme and clearing chat history.
 */
export function SidebarSettings() {
  const { resolvedTheme, setTheme } = useTheme()
  const clearAllConversations = useChatStore((s) => s.clearAllConversations)
  const isDark = resolvedTheme === 'dark'

  return (
    <div className="border-t border-border p-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-foreground transition hover:bg-accent hover:text-accent-foreground"
          >
            <Settings className="h-4 w-4 text-muted-foreground" />
            <span>Settings</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-56">
          <DropdownMenuItem onClick={() => setTheme(isDark ? 'light' : 'dark')}>
            {isDark ? (
              <Sun className="mr-2 h-4 w-4" />
            ) : (
              <Moon className="mr-2 h-4 w-4" />
            )}
            <span>{isDark ? 'Light mode' : 'Dark mode'}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => clearAllConversations()}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            <span>Clear all chats</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
