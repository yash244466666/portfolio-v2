import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import worker from "../src/index.js"
import beta from "../src/beta.js"

const origin = "https://beta.yashcodes.com"
const url = "https://worker.example/resume-click"
const schema = readFileSync(new URL("../resume-budget.sql", import.meta.url), "utf8")

function setup(t) {
  const sql = new DatabaseSync(":memory:")
  sql.exec(schema)
  t.after(() => sql.close())
  const env = {
    BREVO_API_KEY: "mock", TURNSTILE_SECRET_KEY: "mock",
    RESUME_MAIL_BUDGET: {
      prepare: query => ({ bind: (...params) => () => sql.prepare(query).run(...params) }),
      batch: statements => statements.map(run => ({ meta: run() })),
    },
  }
  const mail = []
  const verification = { success: true, action: "resume_click", hostname: "beta.yashcodes.com" }
  let providerStatus = 201
  t.mock.method(globalThis, "fetch", async (input, init) => {
    if (input === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      assert.equal(init.body.has("remoteip"), false)
      return Response.json(verification)
    }
    assert.equal(input, "https://api.brevo.com/v3/smtp/email")
    mail.push(JSON.parse(init.body))
    return Response.json({}, { status: providerStatus })
  })
  return { env, sql, mail, verification, failMail: () => { providerStatus = 502 } }
}

function request(extra = {}, init = {}) {
  const req = new Request(url, { method: "POST", ...init, headers: {
    Origin: origin, "X-Resume-Click-Time": String(Date.now()), "X-Turnstile-Token": "one-use-proof",
    "User-Agent": "Mozilla/5.0 (Linux; Android 11) Chrome/145.2 Mobile Safari/537.36",
    "CF-Connecting-IP": "203.0.113.42", ...extra,
  } })
  req.cf = { country: "BD", city: "Private city" }
  return req
}

test("time only by default, including concurrent replays of an accepted proof", async t => {
  const { env, sql, mail } = setup(t)
  const now = Date.now()
  const req = () => request({ "X-Resume-Click-Time": String(now) })
  const responses = await Promise.all([worker.fetch(req(), env), worker.fetch(req(), env)])
  assert.deepEqual(responses.map(r => r.status).sort(), [204, 429])
  assert.equal(mail.length, 1)
  assert.deepEqual(Object.keys(mail[0]).sort(), ["sender", "subject", "textContent", "to"])
  assert.deepEqual(mail[0].to, [{ email: "md.mohi.minul.islam.yash@gmail.com", name: "Yash" }])
  assert.match(mail[0].subject, /link clicked/)
  assert.equal(mail[0].textContent, `A visitor activated Download Resume.\nClick time (UTC): ${new Date(now).toISOString()}`)
  assert.match(sql.prepare("SELECT proof FROM resume_mail_budget").get().proof, /^[0-9a-f]{64}$/)
})

test("an empty edge body stream is a valid bodyless POST", async t => {
  const { env, mail } = setup(t)
  const stream = new ReadableStream({ start(controller) { controller.close() } })
  const req = request({ "Content-Length": "0" }, { body: stream, duplex: "half" })
  assert.ok(req.body)
  assert.equal((await beta.fetch(req, env)).status, 204)
  assert.equal(mail.length, 1)
})

test("explicit sharing adds only coarse fields", async t => {
  const { env, mail } = setup(t)
  assert.equal((await beta.fetch(request({ "X-Resume-Share-Details": "small" }), env)).status, 204)
  assert.match(mail[0].textContent, /Approximate country: BD\nBrowser family: Chrome\nDevice type: Phone\nScreen size: small$/)
  assert.doesNotMatch(JSON.stringify(mail), /203\.0\.113|145\.2|Mozilla|Android|Private city|one-use-proof/)
})

test("origin, route, schema, user verification and bindings fail closed", async t => {
  const { env, verification, mail } = setup(t)
  for (const [headers, status] of [
    [{ Origin: "" }, 403], [{ Origin: "https://example.org" }, 403],
    [{ "X-Turnstile-Token": "" }, 403], [{ "X-Resume-Click-Time": "invented" }, 400],
    [{ "X-Resume-Share-Details": "1234x567" }, 400],
  ]) assert.equal((await worker.fetch(request(headers), env)).status, status)
  assert.equal((await worker.fetch(request({}, { body: '{"to":"anyone"}' }), env)).status, 400)
  assert.equal((await beta.fetch(request({ Origin: "https://yashcodes.com" }), env)).status, 403)
  for (const site of ["https://yashcodes.com", "https://www.yashcodes.com", "http://localhost:3000"]) {
    assert.equal((await worker.fetch(request({ Origin: site }), env)).status, 403)
  }
  assert.equal((await beta.fetch(new Request("https://worker.example/"), env)).status, 404)
  assert.equal((await beta.fetch(request({}, { method: "GET" }), env)).status, 405)
  assert.equal((await beta.fetch(request({}, { method: "OPTIONS" }), env)).status, 204)
  assert.equal((await worker.fetch(request(), {})).status, 503)
  verification.action = "contact"
  assert.equal((await worker.fetch(request(), env)).status, 403)
  verification.action = "resume_click"
  verification.hostname = "other.example"
  assert.equal((await worker.fetch(request(), env)).status, 403)
  assert.equal(mail.length, 0)
})

test("beta can verify a click with just the two SMTP bindings", async t => {
  const { env, verification, mail } = setup(t)
  delete env.BREVO_API_KEY
  verification.success = false
  env.BREVO_SMTP_KEY = "smtp-key"
  assert.equal((await beta.fetch(request(), env)).status, 503)
  env.BREVO_SMTP_LOGIN = "smtp-login"
  assert.equal((await beta.fetch(request(), env)).status, 403)
  assert.equal((await worker.fetch(request(), env)).status, 503)
  assert.equal(mail.length, 0)
})

test("global rolling budget and provider failure count each attempted email once", async t => {
  const { env, sql, mail, failMail } = setup(t)
  failMail()
  for (let i = 0; i < 20; i++) {
    assert.equal((await worker.fetch(request({ "X-Turnstile-Token": String(i) }), env)).status, 502)
  }
  assert.equal((await worker.fetch(request({ "X-Turnstile-Token": "0" }), env)).status, 429)
  assert.equal((await worker.fetch(request(), env)).status, 429)
  assert.equal(mail.length, 20)
  sql.exec("UPDATE resume_mail_budget SET reserved_at = 0")
  assert.equal((await worker.fetch(request(), env)).status, 502)
  sql.exec("DROP TABLE resume_mail_budget")
  assert.equal((await worker.fetch(request(), env)).status, 503)
  assert.equal(mail.length, 21)
})

test("existing contact handler keeps its owner and visitor mail paths", async t => {
  const { env, mail } = setup(t)
  const response = await worker.fetch(new Request("https://worker.example/contact", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Example", email: "test@example.org", message: "Hello there", turnstileToken: "contact" }),
  }), env)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).confirmationSent, true)
  assert.equal(mail.length, 2)
  assert.equal(mail[1].to[0].email, "test@example.org")
})
