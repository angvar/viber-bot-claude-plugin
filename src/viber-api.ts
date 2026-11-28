/**
 * Minimal client for the Viber REST Bot API.
 * Docs: https://developers.viber.com/docs/api/rest-bot-api/
 */

export const ERROR_NAMES: Record<number, string> = {
  0: 'ok',
  1: 'invalidUrl',
  2: 'invalidAuthToken',
  3: 'badData',
  4: 'missingData',
  5: 'receiverNotRegistered',
  6: 'receiverNotSubscribed',
  7: 'publicAccountBlocked',
  8: 'publicAccountNotFound',
  9: 'publicAccountSuspended',
  10: 'webhookNotSet',
  11: 'receiverNoSuitableDevice',
  12: 'tooManyRequests',
  13: 'apiVersionNotSupported',
  14: 'incompatibleWithVersion',
  15: 'publicAccountNotAuthorized',
  16: 'inchatReplyMessageNotAllowed',
  17: 'publicAccountIsNotInline',
  18: 'noPublicChat',
  19: 'cannotSendBroadcast',
  20: 'broadcastNotAllowed',
  21: 'unsupportedCountry',
  22: 'paymentUnsupported',
  23: 'freeMessagesExceeded',
  24: 'noBalance',
}

const HINTS: Record<number, string> = {
  1: 'Viber could not reach the webhook URL over HTTPS with a trusted certificate.',
  2: 'The bot token is not valid. Copy it again from the bot settings (Viber Partners portal, or in the app: More > Settings > Bots > Edit Info > Your app key) and update the plugin setting.',
  5: 'That user ID is not registered on Viber.',
  6: 'The user is not subscribed to this bot. Viber only lets a bot write to users who have messaged it first or tapped "Receive messages".',
  7: 'Viber has blocked this bot account.',
  8: 'The token does not belong to a bot account.',
  9: 'Viber has suspended this bot account.',
  10: 'No webhook is registered for this bot. Turn on inbound messages so the connector can register one (see viber_get_status).',
  11: "The user's device or Viber version does not support bots.",
  12: 'Viber rate limit reached. Wait a little and try again.',
  13: "The user's Viber app is too old for this message type.",
  21: 'Viber does not deliver bot messages to this destination country.',
  23: 'The bot has used its monthly allowance of free chatbot-initiated messages.',
  24: 'The bot has no balance left for billable messages.',
}

export class ViberApiError extends Error {
  readonly code: number
  readonly codeName: string
  readonly hint?: string
  constructor(code: number, statusMessage: string) {
    const name = ERROR_NAMES[code] ?? 'generalError'
    const hint = HINTS[code]
    super(`Viber API error ${code} (${name})${statusMessage && statusMessage !== name ? `: ${statusMessage}` : ''}${hint ? `. ${hint}` : ''}`)
    this.name = 'ViberApiError'
    this.code = code
    this.codeName = name
    this.hint = hint
  }
}

/**
 * Viber's message_token values are 64-bit integers that do not fit in a JS
 * number. Quote them before JSON.parse so they survive as exact strings.
 */
export function parseViberJson(text: string): any {
  return JSON.parse(text.replace(/("message_token"\s*:\s*)(-?\d+)/g, '$1"$2"'))
}

export interface ViberUser {
  id: string
  name?: string
  avatar?: string
  country?: string
  language?: string
  api_version?: number
}

export interface AccountInfo {
  id: string
  name: string
  uri?: string
  icon?: string
  category?: string
  subcategory?: string
  country?: string
  webhook?: string
  event_types?: string[]
  subscribers_count?: number
}

export interface SendResult {
  message_token: string
  billing_status?: number
}

export interface BroadcastResult {
  message_token: string
  failed_list?: { receiver: string; status: number; status_message: string }[]
}

export interface Sender {
  name: string
  avatar?: string
}

export type MessageBody =
  | { type: 'text'; text: string; keyboard?: Keyboard }
  | { type: 'picture'; text: string; media: string; thumbnail?: string; keyboard?: Keyboard }
  | { type: 'video'; media: string; size: number; duration?: number; thumbnail?: string; keyboard?: Keyboard }
  | { type: 'file'; media: string; size: number; file_name: string; keyboard?: Keyboard }
  | { type: 'url'; media: string; keyboard?: Keyboard }
  | { type: 'location'; location: { lat: number; lon: number }; keyboard?: Keyboard }
  | { type: 'contact'; contact: { name: string; phone_number: string }; keyboard?: Keyboard }

export interface Keyboard {
  Type: 'keyboard'
  DefaultHeight: boolean
  Buttons: { ActionType: 'reply'; ActionBody: string; Text: string; Columns: number; Rows: number }[]
}

/** Build a simple quick-reply keyboard: up to 3 buttons per row. */
export function quickReplyKeyboard(options: string[]): Keyboard {
  const perRow = options.length === 1 ? 1 : options.length === 2 ? 2 : 3
  return {
    Type: 'keyboard',
    DefaultHeight: false,
    Buttons: options.map(o => ({ ActionType: 'reply', ActionBody: o, Text: o, Columns: 6 / perRow, Rows: 1 })),
  }
}

export class ViberClient {
  constructor(
    private readonly token: string,
    private readonly base = 'https://chatapi.viber.com/pa',
    private readonly timeoutMs = 15_000,
  ) {}

  async call<T = Record<string, unknown>>(method: string, body: object): Promise<T> {
    let res: Response
    try {
      res = await fetch(`${this.base}/${method}`, {
        method: 'POST',
        headers: { 'X-Viber-Auth-Token': this.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (err) {
      const reason = err instanceof Error && err.name === 'TimeoutError' ? `timed out after ${this.timeoutMs / 1000}s` : String(err)
      throw new Error(`Could not reach the Viber API (${method}): ${reason}`)
    }
    const text = await res.text()
    if (!res.ok) throw new Error(`Viber API ${method} returned HTTP ${res.status}`)
    let json: any
    try {
      json = parseViberJson(text)
    } catch {
      throw new Error(`Viber API ${method} returned a response that is not JSON`)
    }
    if (typeof json?.status !== 'number') throw new Error(`Viber API ${method} returned an unexpected response`)
    if (json.status !== 0) throw new ViberApiError(json.status, String(json.status_message ?? ''))
    return json as T
  }

  getAccountInfo() {
    return this.call<AccountInfo>('get_account_info', {})
  }

  setWebhook(url: string, eventTypes?: string[]) {
    const body: Record<string, unknown> = { url, send_name: true, send_photo: false }
    if (eventTypes) body.event_types = eventTypes
    return this.call<{ event_types?: string[] }>('set_webhook', body)
  }

  removeWebhook() {
    return this.call('set_webhook', { url: '' })
  }

  sendMessage(receiver: string, sender: Sender, message: MessageBody, minApiVersion?: number) {
    const body: Record<string, unknown> = { receiver, sender, ...message }
    if (minApiVersion) body.min_api_version = minApiVersion
    return this.call<SendResult>('send_message', body)
  }

  broadcastMessage(receivers: string[], sender: Sender, message: MessageBody) {
    return this.call<BroadcastResult>('broadcast_message', { broadcast_list: receivers, sender, ...message })
  }

  getUserDetails(id: string) {
    return this.call<{ user: ViberUser & Record<string, unknown> }>('get_user_details', { id })
  }

  getOnline(ids: string[]) {
    return this.call<{ users: { id: string; online_status: number; online_status_message: string; last_online?: number }[] }>(
      'get_online',
      { ids },
    )
  }
}
