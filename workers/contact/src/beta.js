// Staging exposes only the résumé notification, with its own quota and secrets.
import { handleResumeClick } from "./index.js"
import { sendBrevoResumeSmtp } from "./beta-smtp.js"

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname !== "/resume-click") return new Response(null, { status: 404 })
    const smtp = env.BREVO_SMTP_LOGIN && env.BREVO_SMTP_KEY
      ? async mail => {
        const { connect } = await import("cloudflare:sockets")
        await sendBrevoResumeSmtp(connect, env, mail)
      }
      : undefined
    return handleResumeClick(request, env, ["https://beta.yashcodes.com"], smtp)
  },
}
