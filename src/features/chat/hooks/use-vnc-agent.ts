'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  agentStepErrorResponseSchema,
  agentStepResponseSchema,
  type AgentHistoryEntry,
} from '../lib/agent-schema'
import {
  AgentCancelledError,
  describeAgentAction,
  executeAgentAction,
  throwIfAborted,
} from '../lib/agent-executor'
import type { VncAgentController } from '../lib/vnc-agent-controller'
import { useChatStore } from '../store/use-chat-store'
import type { AgentStep, ThinkingEffort } from '../types'

/** Stop only after repeated rejections so a non-compliant model cannot loop forever. */
const MAX_CONSECUTIVE_STEP_ERRORS = 3

export interface PendingQuestion {
  id: string
  question: string
  options?: string[]
}

interface RunAgentInput {
  conversationId: string
  assistantMessageId: string
  modelId: string
  thinkingEffort: ThinkingEffort
  task: string
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Something went wrong while talking to the model.'
}

export function useVncAgent(controllerRef: RefObject<VncAgentController | null>) {
  const [pendingQuestion, setPendingQuestion] = useState<PendingQuestion | null>(null)
  const questionResolverRef = useRef<((answer: string | null) => void) | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const runIdRef = useRef(0)

  const askUser = useCallback(
    (question: string, options: string[] | undefined, signal: AbortSignal): Promise<string | null> => {
      return new Promise((resolve) => {
        if (signal.aborted) {
          resolve(null)
          return
        }

        let settled = false
        const finish = (answer: string | null) => {
          if (settled) return
          settled = true
          signal.removeEventListener('abort', onAbort)
          questionResolverRef.current = null
          setPendingQuestion(null)
          resolve(answer)
        }
        const onAbort = () => finish(null)

        signal.addEventListener('abort', onAbort, { once: true })
        questionResolverRef.current = finish
        setPendingQuestion({
          id: createId('question'),
          question,
          ...(options && options.length > 0 ? { options } : {}),
        })
      })
    },
    []
  )

  const answerQuestion = useCallback((answer: string) => {
    const trimmed = answer.trim()
    if (!trimmed) return
    questionResolverRef.current?.(trimmed)
  }, [])

  const cancelQuestion = useCallback(() => {
    questionResolverRef.current?.(null)
  }, [])

  const stopAgent = useCallback(() => {
    abortRef.current?.abort()
    questionResolverRef.current?.(null)
  }, [])

  const runAgent = useCallback(
    async ({ conversationId, assistantMessageId, modelId, thinkingEffort, task }: RunAgentInput) => {
      abortRef.current?.abort()
      questionResolverRef.current?.(null)

      const runId = runIdRef.current + 1
      runIdRef.current = runId

      const controller = new AbortController()
      abortRef.current = controller
      const signal = controller.signal

      const store = useChatStore.getState()
      const updateContent = store.updateMessageContent
      const appendStep = store.appendAgentStep
      const updateStep = store.updateAgentStep

      store.setStreaming(true)

      const conversation = store.conversations.find((c) => c.id === conversationId)
      const priorMessages = (conversation?.messages ?? [])
        .filter(
          (msg) =>
            msg.id !== assistantMessageId &&
            (msg.role === 'user' || msg.role === 'assistant') &&
            msg.content.trim().length > 0
        )
        .map(
          (msg): AgentHistoryEntry => ({
            role: msg.role === 'user' ? 'user' : 'assistant',
            content: msg.content.slice(0, 4000),
          })
        )

      const history: AgentHistoryEntry[] =
        priorMessages.length > 0 && priorMessages[priorMessages.length - 1].role === 'user'
          ? priorMessages
          : [...priorMessages, { role: 'user', content: task.slice(0, 4000) }]
      let content = ''
      let consecutiveStepErrors = 0

      const addStep = (step: AgentStep) => {
        appendStep(conversationId, assistantMessageId, step)
        return step.id
      }

      const appendContent = (text: string) => {
        if (!text.trim()) return
        content = content ? `${content}\n\n${text}` : text
        updateContent(conversationId, assistantMessageId, content)
      }

      try {
        for (;;) {
          throwIfAborted(signal)

          const vnc = controllerRef.current
          const screenshot = vnc?.isConnected() ? vnc.captureScreenshot() : null

          const response = await fetch('/api/agent/step', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            signal,
            body: JSON.stringify({
              modelId,
              thinkingEffort,
              task,
              history: history.slice(-32),
              screenshotDataUrl: screenshot?.dataUrl ?? null,
              screen: screenshot ? { width: screenshot.width, height: screenshot.height } : null,
            }),
          })

          if (!response.ok) {
            const payload: unknown = await response.json().catch(() => null)
            const errorPayload = agentStepErrorResponseSchema.safeParse(payload)
            const serverError = errorPayload.success
              ? errorPayload.data.error
              : `The agent request failed (HTTP ${response.status}).`

            if (response.status === 422 && errorPayload.success && errorPayload.data.retryable) {
              consecutiveStepErrors += 1
              const feedback = errorPayload.data.error.slice(0, 1000)

              addStep({
                id: createId('step'),
                kind: 'error',
                label: 'Action rejected',
                detail: feedback,
                status: 'error',
              })
              history.push({
                role: 'observation',
                content: `Your last tool call was rejected: ${feedback}`.slice(0, 4000),
              })

              if (consecutiveStepErrors >= MAX_CONSECUTIVE_STEP_ERRORS) {
                throw new Error(
                  `The model kept sending invalid actions after ${MAX_CONSECUTIVE_STEP_ERRORS} attempts.`
                )
              }
              continue
            }

            throw new Error(serverError)
          }

          const parsed = agentStepResponseSchema.safeParse(await response.json())
          if (!parsed.success) {
            throw new Error('The agent returned an invalid response.')
          }

          consecutiveStepErrors = 0

          const { message, action } = parsed.data
          if (message) {
            appendContent(message)
            history.push({ role: 'assistant', content: message.slice(0, 4000) })
          }

          if (!action) {
            break
          }

          const description = describeAgentAction(action)

          if (action.name === 'ask_user') {
            const questionStepId = addStep({
              id: createId('step'),
              kind: 'question',
              label: 'Waiting for your answer',
              detail: action.args.question,
              status: 'running',
            })

            history.push({
              role: 'assistant',
              content: `Asked user: ${action.args.question}`.slice(0, 4000),
            })

            const answer = await askUser(action.args.question, action.args.options, signal)
            if (answer === null) {
              updateStep(conversationId, assistantMessageId, questionStepId, {
                status: 'error',
                detail: `${action.args.question} — cancelled`,
              })
              throw new AgentCancelledError()
            }

            updateStep(conversationId, assistantMessageId, questionStepId, { status: 'done' })
            addStep({
              id: createId('step'),
              kind: 'answer',
              label: 'You answered',
              detail: answer.slice(0, 4000),
              status: 'done',
            })
            history.push({ role: 'user', content: `User answer: ${answer}`.slice(0, 4000) })
            continue
          }

          if (action.name === 'finish') {
            addStep({
              id: createId('step'),
              kind: 'action',
              label: description.label,
              ...(description.detail ? { detail: description.detail.slice(0, 4000) } : {}),
              status: 'done',
            })
            const summary = action.args.summary.trim()
            if (summary && !content.includes(summary)) {
              appendContent(summary)
            }
            break
          }

          if (!vnc) {
            throw new Error('The remote desktop is no longer connected.')
          }

          const activeController = controllerRef.current
          if (!activeController) {
            throw new Error('The remote desktop is no longer connected.')
          }

          const actionStepId = addStep({
            id: createId('step'),
            kind: 'action',
            label: description.label,
            ...(description.detail ? { detail: description.detail.slice(0, 4000) } : {}),
            status: 'running',
          })

          try {
            await executeAgentAction(activeController, action, signal)
            updateStep(conversationId, assistantMessageId, actionStepId, { status: 'done' })
            history.push({
              role: 'action',
              content: `${description.label}${description.detail ? ` (${description.detail})` : ''} -> completed`.slice(
                0,
                4000
              ),
            })
          } catch (actionError) {
            if (actionError instanceof AgentCancelledError || signal.aborted) {
              updateStep(conversationId, assistantMessageId, actionStepId, { status: 'error' })
              throw new AgentCancelledError()
            }

            const detail = errorMessage(actionError)
            updateStep(conversationId, assistantMessageId, actionStepId, {
              status: 'error',
              detail: `${description.detail ?? description.label} — ${detail}`.slice(0, 4000),
            })
            history.push({
              role: 'observation',
              content: `${description.label} failed: ${detail}`.slice(0, 4000),
            })
          }
        }
      } catch (error) {
        if (error instanceof AgentCancelledError || signal.aborted) {
          if (runIdRef.current === runId) {
            addStep({
              id: createId('step'),
              kind: 'error',
              label: 'Run stopped',
              status: 'done',
            })
          }
          return
        }

        const detail = errorMessage(error)
        addStep({
          id: createId('step'),
          kind: 'error',
          label: 'Agent error',
          detail: detail.slice(0, 4000),
          status: 'error',
        })
        if (!content.trim()) {
          appendContent(`I couldn't complete that: ${detail}`)
        }
      } finally {
        if (runIdRef.current === runId) {
          abortRef.current = null
          useChatStore.getState().setStreaming(false)
        }
      }
    },
    [askUser, controllerRef]
  )

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      questionResolverRef.current?.(null)
    }
  }, [])

  return {
    runAgent,
    stopAgent,
    pendingQuestion,
    answerQuestion,
    cancelQuestion,
  }
}
