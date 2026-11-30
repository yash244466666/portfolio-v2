"use client"

import { useEffect, useRef, useState } from "react"

interface TurnstileOptions {
  action?: string
  sitekey: string
  theme?: "light" | "dark" | "auto"
  size?: "normal" | "compact" | "flexible"
  /**
   * `interaction-only` keeps the widget out of the layout until a challenge is
   * actually required, so most visitors never see the Cloudflare panel.
   */
  appearance?: "always" | "execute" | "interaction-only"
  callback?: (token: string) => void
  "expired-callback"?: () => void
  "error-callback"?: () => void
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileOptions) => string
  execute: (widgetId?: string) => void
  reset: (widgetId?: string) => void
  remove: (widgetId?: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
let scriptPromise: Promise<void> | null = null

export function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Turnstile requires a browser"))
  }
  if (window.turnstile) return Promise.resolve()
  if (scriptPromise) return scriptPromise

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]'
    )

    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true })
      existing.addEventListener(
        "error",
        () => {
          scriptPromise = null
          reject(new Error("Turnstile failed to load"))
        },
        { once: true }
      )
      return
    }

    const script = document.createElement("script")
    script.src = SCRIPT_SRC
    script.async = true
    script.defer = true
    script.addEventListener("load", () => resolve(), { once: true })
    script.addEventListener(
      "error",
      () => {
        scriptPromise = null
        reject(new Error("Turnstile failed to load"))
      },
      { once: true }
    )
    document.head.appendChild(script)
  })

  return scriptPromise
}

interface TurnstileWidgetProps {
  siteKey: string
  onTokenChange: (token: string) => void
  resetKey?: number
  errorMessage: string
  /**
   * Filled with an `execute()` that forces Cloudflare to run the challenge now.
   * `appearance: "interaction-only"` keeps the widget hidden, and a hidden
   * widget does not always issue a token until it is asked to.
   */
  controller?: { current: { execute: () => void } | null }
}

/**
 * Cloudflare Turnstile widget. Rendered with `appearance: "interaction-only"`,
 * so it only takes up space when Cloudflare actually needs a challenge, and
 * calls `onTokenChange` with a single-use token. The token itself stays in the
 * parent's state and is never passed back down as a prop.
 */
export function TurnstileWidget({
  siteKey,
  onTokenChange,
  resetKey = 0,
  errorMessage,
  controller,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const onTokenChangeRef = useRef(onTokenChange)
  const [error, setError] = useState("")

  useEffect(() => {
    onTokenChangeRef.current = onTokenChange
  }, [onTokenChange])

  useEffect(() => {
    if (!siteKey) return

    let cancelled = false
    let widgetId: string | null = null
    setError("")

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return
        widgetId = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: "dark",
          // Flexible still has a 300 px minimum, so narrow phones get the
          // compact challenge instead of a widget that widens the page.
          size: window.matchMedia("(max-width: 359px)").matches ? "compact" : "flexible",
          // Hidden until Cloudflare decides the visitor needs a challenge. The
          // token is still issued through `callback` when none is required, so
          // the submit flow is unchanged.
          appearance: "interaction-only",
          callback: (token) => onTokenChangeRef.current(token),
          "expired-callback": () => onTokenChangeRef.current(""),
          "error-callback": () => onTokenChangeRef.current(""),
        })
        widgetIdRef.current = widgetId
        if (controller) {
          controller.current = {
            execute: () => {
              const id = widgetIdRef.current
              if (!id) return
              try {
                window.turnstile?.execute(id)
              } catch {
                // Re-executing a running widget throws; the token is coming.
              }
            },
          }
        }
      })
      .catch(() => {
        if (!cancelled) setError(errorMessage)
      })

    return () => {
      cancelled = true
      if (widgetId && window.turnstile) {
        try {
          window.turnstile.remove(widgetId)
        } catch {
          // The widget may already be gone after a script reload.
        }
      }
      widgetIdRef.current = null
      onTokenChangeRef.current("")
    }
  }, [controller, errorMessage, siteKey])

  useEffect(() => {
    if (resetKey === 0) return
    const widgetId = widgetIdRef.current
    if (widgetId && window.turnstile) {
      try {
        window.turnstile.reset(widgetId)
      } catch {
        // Reset is best-effort; the next challenge still issues a token.
      }
    }
    onTokenChangeRef.current("")
  }, [resetKey])

  return (
    <div className="space-y-2">
      {/* No reserved height: the widget stays out of the layout until a
          challenge is rendered into this container. */}
      <div ref={containerRef} />
      {error && (
        <p role="status" className="text-xs text-amber-400">
          {error}
        </p>
      )}
    </div>
  )
}

export default TurnstileWidget
