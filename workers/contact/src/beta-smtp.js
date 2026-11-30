const encoder = new TextEncoder()

function base64(text) {
  return btoa(String.fromCharCode(...encoder.encode(text)))
}

// The caller constructs a fixed owner notification. No request headers or
// visitor-supplied addresses are copied into the envelope or message headers.
function formatMessage(mail) {
  const body = base64(mail.textContent).match(/.{1,76}/g) || []
  return [
    `From: ${mail.sender.email}`,
    `To: ${mail.to[0].email}`,
    `Subject: =?UTF-8?B?${base64(mail.subject)}?=`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@yashcodes.com>`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "", ...body, ".",
  ].join("\r\n")
}

// RFC 5321 multiline replies can span arbitrary TCP chunks. Never include
// provider text in errors since it can contain addresses or credentials.
function replyReader(reader) {
  const decoder = new TextDecoder()
  let buffer = ""
  return async function expect(code) {
    let consumed = 0
    for (;;) {
      let end = buffer.indexOf("\r\n")
      while (end < 0) {
        const { value, done } = await reader.read()
        if (done) throw new Error("SMTP connection ended early")
        buffer += decoder.decode(value, { stream: true })
        if (buffer.length + consumed > 16384) throw new Error("SMTP reply exceeds limit")
        end = buffer.indexOf("\r\n")
      }
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      consumed += end + 2
      if (line === code || line.startsWith(code + " ")) return
      if (!line.startsWith(code + "-")) throw new Error("Unexpected SMTP response")
    }
  }
}

export async function sendBrevoResumeSmtp(connect, env, mail) {
  const socket = connect({ hostname: "smtp-relay.brevo.com", port: 465 }, { secureTransport: "on" })
  socket.closed.catch(() => {})
  const expect = replyReader(socket.readable.getReader())
  const writer = socket.writable.getWriter()
  const write = line => writer.write(encoder.encode(line + "\r\n"))
  const command = async (line, code) => {
    await write(line)
    await expect(code)
  }
  let timer
  async function deliver() {
    await socket.opened
    await expect("220")
    await command("EHLO beta.yashcodes.com", "250")
    await command("AUTH PLAIN " + base64("\0" + env.BREVO_SMTP_LOGIN + "\0" + env.BREVO_SMTP_KEY), "235")
    await command(`MAIL FROM:<${mail.sender.email}>`, "250")
    await command(`RCPT TO:<${mail.to[0].email}>`, "250")
    await command("DATA", "354")
    await command(formatMessage(mail), "250")
  }
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("SMTP timed out")), 12000)
    })
    await Promise.race([deliver(), timeout])
    // The final 250 accepts the message. Shutdown cannot undo acceptance.
    void write("QUIT").catch(() => {})
  } finally {
    clearTimeout(timer)
    void socket.close().catch(() => {})
  }
}
