// Staging exposes only the résumé notification, with its own quota and secrets.
import { handleResumeClick } from "./index.js"

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname !== "/resume-click") return new Response(null, { status: 404 })
    return handleResumeClick(request, env, ["https://beta.yashcodes.com"])
  },
}
