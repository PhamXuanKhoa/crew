import { z } from 'zod'
import { THINKING_EFFORT_LEVELS } from '../types'

/**
 * Control surface the model is allowed to use against the remote desktop.
 * Every argument is validated again on the server before it reaches the
 * browser, and the browser gives coordinates back to noVNC as normalized
 * values so a scaled screenshot can never shift the pointer.
 */
const lowercaseInput = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value

export const AGENT_KEY_NAMES = [
  'enter',
  'tab',
  'escape',
  'space',
  'backspace',
  'delete',
  'insert',
  'home',
  'end',
  'pageup',
  'pagedown',
  'up',
  'down',
  'left',
  'right',
  'f1',
  'f2',
  'f3',
  'f4',
  'f5',
  'f6',
  'f7',
  'f8',
  'f9',
  'f10',
  'f11',
  'f12',
  'a',
  'b',
  'c',
  'd',
  'e',
  'f',
  'g',
  'h',
  'i',
  'j',
  'k',
  'l',
  'm',
  'n',
  'o',
  'p',
  'q',
  'r',
  's',
  't',
  'u',
  'v',
  'w',
  'x',
  'y',
  'z',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
] as const

export const AGENT_MODIFIER_NAMES = ['ctrl', 'alt', 'shift', 'meta'] as const

export const agentKeySchema = z.preprocess(lowercaseInput, z.enum(AGENT_KEY_NAMES))
export const agentModifierSchema = z.preprocess(lowercaseInput, z.enum(AGENT_MODIFIER_NAMES))

const numericStringPattern = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i

/**
 * Models on OpenAI-compatible servers often stringify numbers ("0.42") or pad
 * coordinates. Coerce numeric strings and let the number schema enforce range
 * so the model gets a clear, actionable rejection instead of a dead run.
 */
function numberLike<T extends z.ZodType<number>>(schema: T) {
  return z.preprocess((value) => {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      return numericStringPattern.test(trimmed) ? Number(trimmed) : value
    }
    return value
  }, schema)
}

const coordinateRangeMessage = 'Use normalized coordinates between 0 and 1, not pixel values.'

const normalizedCoordinateSchema = numberLike(
  z.number().finite().min(0, coordinateRangeMessage).max(1, coordinateRangeMessage)
)

const pointSchema = {
  x: normalizedCoordinateSchema.describe('Horizontal position, 0 = left edge, 1 = right edge.'),
  y: normalizedCoordinateSchema.describe('Vertical position, 0 = top edge, 1 = bottom edge.'),
}

/**
 * Unknown keys are stripped (Zod's default) instead of rejected: chatty models
 * habitually append fields like "reason" that carry no meaning here.
 */
export const AGENT_TOOL_ARGS_SCHEMAS = {
  move_pointer: z.object({
    ...pointSchema,
  }),
  click: z.object({
    ...pointSchema,
    button: z.preprocess(lowercaseInput, z.enum(['left', 'right', 'middle'])).default('left'),
    clickCount: numberLike(
      z.number().int().min(1, 'clickCount must be 1 (single) or 2 (double).').max(2, 'clickCount must be 1 (single) or 2 (double).')
    ).default(1),
  }),
  type_text: z.object({
    text: z.string().min(1).max(1000),
  }),
  press_key: z.object({
    key: agentKeySchema,
  }),
  hotkey: z.object({
    modifiers: z.array(agentModifierSchema).min(1).max(3),
    key: agentKeySchema,
  }),
  scroll: z.object({
    ...pointSchema,
    deltaY: numberLike(z.number().int().min(-2000).max(2000)),
  }),
  wait: z.object({
    seconds: numberLike(z.number().min(0.2).max(10)),
  }),
  ask_user: z.object({
    question: z.string().min(1).max(1000),
    options: z.array(z.string().min(1).max(120)).min(1).max(6).optional(),
  }),
  finish: z.object({
    summary: z.string().min(1).max(2000),
  }),
} as const

export const agentToolNameSchema = z.enum([
  'move_pointer',
  'click',
  'type_text',
  'press_key',
  'hotkey',
  'scroll',
  'wait',
  'ask_user',
  'finish',
])

export type AgentToolName = z.infer<typeof agentToolNameSchema>

export type AgentAction =
  | { id: string; name: 'move_pointer'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.move_pointer> }
  | { id: string; name: 'click'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.click> }
  | { id: string; name: 'type_text'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.type_text> }
  | { id: string; name: 'press_key'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.press_key> }
  | { id: string; name: 'hotkey'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.hotkey> }
  | { id: string; name: 'scroll'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.scroll> }
  | { id: string; name: 'wait'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.wait> }
  | { id: string; name: 'ask_user'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.ask_user> }
  | { id: string; name: 'finish'; args: z.infer<typeof AGENT_TOOL_ARGS_SCHEMAS.finish> }

const actionIdSchema = z.string().min(1).max(120)

export const agentActionSchema = z.discriminatedUnion('name', [
  z
    .object({ id: actionIdSchema, name: z.literal('move_pointer'), args: AGENT_TOOL_ARGS_SCHEMAS.move_pointer })
    .strict(),
  z.object({ id: actionIdSchema, name: z.literal('click'), args: AGENT_TOOL_ARGS_SCHEMAS.click }).strict(),
  z.object({ id: actionIdSchema, name: z.literal('type_text'), args: AGENT_TOOL_ARGS_SCHEMAS.type_text }).strict(),
  z.object({ id: actionIdSchema, name: z.literal('press_key'), args: AGENT_TOOL_ARGS_SCHEMAS.press_key }).strict(),
  z.object({ id: actionIdSchema, name: z.literal('hotkey'), args: AGENT_TOOL_ARGS_SCHEMAS.hotkey }).strict(),
  z.object({ id: actionIdSchema, name: z.literal('scroll'), args: AGENT_TOOL_ARGS_SCHEMAS.scroll }).strict(),
  z.object({ id: actionIdSchema, name: z.literal('wait'), args: AGENT_TOOL_ARGS_SCHEMAS.wait }).strict(),
  z.object({ id: actionIdSchema, name: z.literal('ask_user'), args: AGENT_TOOL_ARGS_SCHEMAS.ask_user }).strict(),
  z.object({ id: actionIdSchema, name: z.literal('finish'), args: AGENT_TOOL_ARGS_SCHEMAS.finish }).strict(),
])

export const agentHistoryEntrySchema = z
  .object({
    role: z.enum(['user', 'assistant', 'action', 'observation']),
    content: z.string().min(1).max(4000),
  })
  .strict()

export type AgentHistoryEntry = z.infer<typeof agentHistoryEntrySchema>

export const thinkingEffortSchema = z.enum(THINKING_EFFORT_LEVELS)

export const agentStepRequestSchema = z
  .object({
    modelId: z.string().min(1).max(64),
    thinkingEffort: thinkingEffortSchema.optional(),
    task: z.string().trim().min(1).max(8000),
    history: z.array(agentHistoryEntrySchema).max(32),
    screenshotDataUrl: z
      .string()
      .max(4_000_000)
      .regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Invalid screenshot data.')
      .nullable(),
    screen: z
      .object({
        width: z.number().int().positive().max(10_000),
        height: z.number().int().positive().max(10_000),
      })
      .strict()
      .nullable(),
  })
  .strict()

export type AgentStepRequest = z.infer<typeof agentStepRequestSchema>

/**
 * Server-sent events for the streaming agent step. The response is
 * newline-delimited JSON (NDJSON), one event per line:
 * - `delta`: a slice of the assistant message text as the model produced it
 * - `done`: terminal event; carries the final message and the validated action
 * - `error`: terminal event; carries the failure reason
 */
export const agentStepStreamEventSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('delta'),
      text: z.string().min(1).max(20_000),
    })
    .strict(),
  z
    .object({
      type: z.literal('done'),
      message: z.string().max(6000),
      action: agentActionSchema.nullable(),
    })
    .strict(),
  z
    .object({
      type: z.literal('error'),
      error: z.string().min(1).max(1000),
      retryable: z.boolean(),
    })
    .strict(),
])

export type AgentStepStreamEvent = z.infer<typeof agentStepStreamEventSchema>

/**
 * A rejected step the model can recover from (for example invalid tool
 * arguments). `retryable` tells the browser to feed the message back to the
 * model as an observation instead of ending the run.
 */
export const agentStepErrorResponseSchema = z
  .object({
    error: z.string().min(1).max(1000),
    retryable: z.boolean(),
  })
  .strict()

export type AgentStepErrorResponse = z.infer<typeof agentStepErrorResponseSchema>
