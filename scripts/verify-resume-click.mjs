// Run against a static export built with a résumé endpoint and Turnstile site key.
// All notification requests and all challenges are intercepted, including on beta.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { chromium } from "playwright"

const site = new URL(process.argv[2] || "http://localhost:3000")
const browser = await chromium.launch()
try {
  for (const mobile of [false, true]) {
    for (const js of [true, false]) {
      const context = await browser.newContext({
        javaScriptEnabled: js, viewport: { width: mobile ? 390 : 1440, height: 900 },
        serviceWorkers: "block",
      })
      const events = []
      let failure = false
      let blockChallenge = false
      await context.route("**/*", async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.pathname === "/resume-click") {
          events.push(request.headers())
          if (failure) return route.abort()
          return route.fulfill({ status: 204 })
        }
        if (url.hostname === "challenges.cloudflare.com") {
          if (blockChallenge) return route.abort()
          return route.fulfill({ contentType: "text/javascript", body: `
            let next = 0;
            window.turnstile = {
              render(host, options) {
                const id = String(++next);
                queueMicrotask(() => { options.callback(id); options.callback(id) });
                return id;
              }, remove() {}, reset() {}, execute() {}
            }` })
        }
        return url.origin === site.origin ? route.continue() : route.abort()
      })
      const page = await context.newPage()
      await page.goto(site.href)
      if (mobile && js) await page.getByRole("button", { name: "Open navigation menu" }).click()
      const link = page.getByRole("link", { name: "Download Resume", exact: true })
      assert.equal(await link.getAttribute("href"), "/resume.pdf")
      const fileName = await link.getAttribute("download")
      async function activate(keyboard = false) {
        const download = page.waitForEvent("download")
        if (keyboard) await link.press("Enter")
        else await link.click()
        const file = await download
        assert.equal(file.suggestedFilename(), fileName)
        assert.equal((await readFile(await file.path())).subarray(0, 5).toString(), "%PDF-")
      }
      if (js) {
        const notice = page.getByText("Emails Yash the click time", { exact: true }).filter({ visible: true })
        await notice.waitFor()
        assert.equal(events.length, 0)
        const received = () => page.waitForRequest(r => new URL(r.url()).pathname === "/resume-click")
        await Promise.all([received(), activate(true)])
        assert.equal(events[0]["x-resume-share-details"], undefined)
        await notice.click()
        const optIn = page.getByRole("checkbox", { name: /Also share my approximate country/ })
        assert.equal(await optIn.isChecked(), false)
        await optIn.check()
        assert.equal(events.length, 1)
        failure = true
        await Promise.all([received(), activate()])
        assert.equal(events[1]["x-resume-share-details"], mobile ? "small" : "large")
        await optIn.uncheck()
        await Promise.all([received(), activate()])
        assert.equal(events[2]["x-resume-share-details"], undefined)
        // Focus, synthetic clicks and repeated Turnstile callbacks do not send mail.
        await link.evaluate(a => a.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 2 })))
        assert.equal(events.length, 3)
        blockChallenge = true
        await page.reload()
        if (mobile) await page.getByRole("button", { name: "Open navigation menu" }).click()
        await notice.waitFor()
        await activate()
        assert.equal(events.length, 3)
      } else {
        await activate()
        assert.equal(events.length, 0)
      }
      console.log(`${mobile ? "Mobile" : "Desktop"}, JavaScript ${js ? "on" : "off"}: verified PDF and notification behavior`)
      await context.close()
    }
  }
} finally {
  await browser.close()
}
