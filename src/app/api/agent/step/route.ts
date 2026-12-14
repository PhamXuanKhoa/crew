import { NextResponse } from 'next/server'
import { isSameOriginRequest } from '@/lib/http/same-origin'
import {
  agentStepRequestSchema,
  type AgentAction,
  type AgentStepStreamEvent,
} from '@/features/chat/lib/agent-schema'
import { getToolDefinitions, ModelToolCallError, parseAgentToolCall } from '@/features/chat/server/ai-tools'
import {
  AiProviderError,
  buildAgentMessages,
  requestAgentStep,
} from '@/features/chat/server/ai-provider'
import { ModelEndpointError } from '@/features/chat/server/endpoint-guard'
import { getModelProfileWithSecret } from '@/features/chat/server/model-profile-store'

export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_BODY_CHARS = 5_000_000

function jsonResponse(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

function errorResponse(error: string, status: number): NextResponse {
  const body: { error: string; retryable: boolean } = { error: error.slice(0, 1000), retryable: false }
  return jsonResponse(body, status)
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return errorResponse('This endpoint only accepts same-origin requests.', 403)
  }

  const contentType = request.headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().includes('application/json')) {
    return errorResponse('Expected an application/json request body.', 415)
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_CHARS) {
    return errorResponse('The request body is too large.', 413)
  }

  let rawBody: string
  try {
    rawBody = await request.text()
  } catch {
    return errorResponse('Unable to read the request body.', 400)
  }

  if (rawBody.length > MAX_BODY_CHARS) {
    return errorResponse('The request body is too large.', 413)
  }

  let input: unknown
  try {
    input = JSON.parse(rawBody)
  } catch {
    return errorResponse('The request body is not valid JSON.', 400)
  }

  const parsed = agentStepRequestSchema.safeParse(input)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message ?? 'Invalid request.', 400)
  }

  const profile = await getModelProfileWithSecret(parsed.data.modelId)
  if (!profile) {
    return errorResponse('The selected model is no longer available. Add it again and retry.', 404)
  }

  const desktopConnected = parsed.data.screenshotDataUrl !== null
  const messages = buildAgentMessages({
    task: parsed.data.task,
    history: parsed.data.history,
    screenshotDataUrl: parsed.data.screenshotDataUrl,
    screen: parsed.data.screen,
  })

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: AgentStepStreamEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'))
        } catch {
          // The client disconnected mid-stream; the request signal already
          // cancelled the upstream model call.
        }
      }

      try {
        const completion = await requestAgentStep({
          profile,
          messages,
          tools: getToolDefinitions(desktopConnected),
          thinkingEffort: parsed.data.thinkingEffort,
          requestSignal: request.signal,
          onDelta: (text) => send({ type: 'delta', text }),
        })

        let action: AgentAction | null = null
        if (completion.toolCalls.length > 1) {
          throw new ModelToolCallError('The model requested more than one action in a single step. Please retry.')
        } else if (completion.toolCalls.length === 1) {
          action = parseAgentToolCall(completion.toolCalls[0], desktopConnected)
        }

        send({ type: 'done', message: completion.content.slice(0, 6000), action })
      } catch (error) {
        if (error instanceof ModelToolCallError) {
          // The model made a recoverable mistake: let the browser feed the reason
          // back to it and retry instead of ending the whole run.
          send({ type: 'error', error: error.message.slice(0, 1000), retryable: true })
        } else if (error instanceof ModelEndpointError) {
          send({ type: 'error', error: error.message.slice(0, 1000), retryable: false })
        } else if (error instanceof AiProviderError) {
          send({ type: 'error', error: error.message.slice(0, 1000), retryable: false })
        } else {
          console.error('Agent step failed.', error)
          send({ type: 'error', error: 'The agent could not complete this step.', retryable: false })
        }
      } finally {
        try {
          controller.close()
        } catch {
          // Already closed; nothing to do.
        }
      }
    },
    cancel() {
      // The client went away; nothing to clean up — the upstream fetch is
      // already tied to the request signal.
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
