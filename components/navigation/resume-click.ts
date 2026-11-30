import { loadTurnstileScript } from "@/components/contact-section/turnstile-widget"
import { normalizeContactEndpoint } from "@/lib/contact/send-contact"

const endpoint = normalizeContactEndpoint(
    process.env.NEXT_PUBLIC_RESUME_ENDPOINT || process.env.NEXT_PUBLIC_CONTACT_ENDPOINT
)
const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
export const canNotifyResumeClick = Boolean(endpoint && siteKey)

function screenSize() {
    const width = window.screen.width
    if (!width) return "unknown"
    if (width < 600) return "small"
    if (width < 1024) return "medium"
    return "large"
}

// Each activation owns one widget, one token and at most one POST. Never wait
// for verification or delivery in the anchor's native default action.
export async function notifyResumeClick(host: HTMLElement, shareDetails: boolean) {
    if (!endpoint || !siteKey) return
    const url = new URL("/resume-click", endpoint)
    const headers: Record<string, string> = { "X-Resume-Click-Time": String(Date.now()) }
    if (shareDetails) headers["X-Resume-Share-Details"] = screenSize()

    await loadTurnstileScript()
    const api = window.turnstile
    if (!api || !host.isConnected) return
    const container = host.appendChild(document.createElement("div"))
    let widgetId: string | undefined
    try {
        const token = await new Promise<string>((resolve, reject) => {
            const timer = window.setTimeout(() => resolve(""), 90_000)
            function finish(value: string) {
                clearTimeout(timer)
                resolve(value)
            }
            try {
                widgetId = api.render(container, {
                    sitekey: siteKey,
                    action: "resume_click",
                    appearance: "interaction-only",
                    size: "compact",
                    theme: "dark",
                    callback: finish,
                    "error-callback": () => finish(""),
                    "expired-callback": () => finish(""),
                })
            } catch (error) {
                clearTimeout(timer)
                reject(error)
            }
        })
        if (token) {
            await fetch(url, {
                method: "POST",
                headers: { ...headers, "X-Turnstile-Token": token },
                credentials: "omit",
                referrerPolicy: "no-referrer",
                redirect: "error",
                keepalive: true,
            })
        }
    } finally {
        if (widgetId !== undefined) api.remove(widgetId)
        container.remove()
    }
}
