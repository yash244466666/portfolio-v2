import assert from "node:assert/strict"
import { test } from "node:test"
import { sendBrevoResumeSmtp } from "../src/beta-smtp.js"

const env = { BREVO_SMTP_LOGIN: "example-login", BREVO_SMTP_KEY: "example-key" }
const mail = {
  sender: { email: "sender@example.org" }, to: [{ email: "owner@example.org" }],
  subject: "Portfolio résumé link clicked", textContent: "A visitor activated Download Resume.\nClick time (UTC): example",
}

function relay(replies) {
  const writes = []
  let closed = false
  function connect(address, options) {
    assert.deepEqual(address, { hostname: "smtp-relay.brevo.com", port: 465 })
    assert.deepEqual(options, { secureTransport: "on" })
    let controller
    const encoder = new TextEncoder()
    function respond() {
      const reply = replies.shift()
      if (reply === undefined) return
      if (reply === null) { controller.close(); return }
      // Deliberately split the terminating CRLF across chunks.
      controller.enqueue(encoder.encode(reply + "\r"))
      controller.enqueue(encoder.encode("\n"))
    }
    return {
      opened: Promise.resolve(), closed: Promise.resolve(),
      readable: new ReadableStream({ start(c) { controller = c; respond() } }),
      writable: new WritableStream({ write(bytes) {
        writes.push(new TextDecoder().decode(bytes))
        respond()
      } }),
      async close() { closed = true },
    }
  }
  return { connect, writes, wasClosed: () => closed }
}

test("sends one owner message over implicit TLS and waits for queued acknowledgement", async () => {
  const smtp = relay(["220 ready", "250-greeting\r\n250 AUTH PLAIN LOGIN", "235 ok", "250 ok", "250 ok", "354 ready", "250 queued"])
  await sendBrevoResumeSmtp(smtp.connect, env, mail)
  assert.equal(smtp.writes[0], "EHLO beta.yashcodes.com\r\n")
  assert.equal(smtp.writes[1], "AUTH PLAIN " + Buffer.from("\0example-login\0example-key").toString("base64") + "\r\n")
  assert.deepEqual(smtp.writes.slice(2, 5), ["MAIL FROM:<sender@example.org>\r\n", "RCPT TO:<owner@example.org>\r\n", "DATA\r\n"])
  const [headers, body] = smtp.writes[5].split("\r\n\r\n")
  assert.ok(headers.includes("Subject: =?UTF-8?B?" + Buffer.from(mail.subject).toString("base64") + "?="))
  assert.match(body, /\r\n\.\r\n$/)
  assert.equal(Buffer.from(body.slice(0, -5), "base64").toString(), mail.textContent)
  assert.ok(smtp.wasClosed())
})

test("SMTP rejection and disconnection fail without leaking provider replies or resending", async () => {
  for (const replies of [
    ["220 ready", "250 ok", "535 example-key rejected"],
    ["220 ready", "250 ok", "235 ok", "250 ok", "250 ok", "354 ready", null],
  ]) {
    const smtp = relay(replies)
    await assert.rejects(sendBrevoResumeSmtp(smtp.connect, env, mail), err => {
      assert.doesNotMatch(err.message, /example-key|example-login|example\.org/)
      return true
    })
    assert.ok(smtp.writes.filter(line => line === "DATA\r\n").length <= 1)
    assert.ok(smtp.wasClosed())
  }
})
