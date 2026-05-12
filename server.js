const WebSocket = require('ws')
const https     = require('https')
const http      = require('http')

const PORT       = process.env.PORT       || 8080
const SECRET_KEY = process.env.KAI_SECRET || "KaiSecret2025!"
const GROQ_KEY   = process.env.GROQ_API_KEY || ""
const GROQ_MODEL = "llama3-70b-8192"

const devices = {}

// ── Groq AI ────────────────────────────────────────────────
function askGroq(userText) {
    return new Promise((resolve) => {
        const now     = new Date()
        const timeStr = now.toLocaleTimeString('en-US',
            {hour:'2-digit', minute:'2-digit'})
        const dateStr = now.toLocaleDateString('en-US',
            {weekday:'long', day:'numeric',
             month:'long', year:'numeric'})

        const systemPrompt =
            `You are KAI, a FRIDAY-class personal AI like Iron Man. ` +
            `Sharp, witty, confident, loyal. Clean English only. ` +
            `Time: ${timeStr}. Date: ${dateStr}.`

        const body = JSON.stringify({
            model: GROQ_MODEL,
            messages: [
                {role:"system", content: systemPrompt},
                {role:"user",   content: userText}
            ],
            max_tokens:  500,
            temperature: 0.75
        })

        const options = {
            hostname: 'api.groq.com',
            path:     '/openai/v1/chat/completions',
            method:   'POST',
            headers: {
                'Content-Type':   'application/json',
                'Authorization':  `Bearer ${GROQ_KEY}`,
                'Content-Length':  Buffer.byteLength(body)
            }
        }

        const req = https.request(options, (res) => {
            let data = ''
            res.on('data', chunk => data += chunk)
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(data)
                    resolve(parsed.choices?.[0]?.message
                        ?.content?.trim()
                        || "Sorry Boss, no response.")
                } catch(e) {
                    resolve("Sorry Boss, AI error.")
                }
            })
        })

        req.on('error', (e) =>
            resolve(`Connection error: ${e.message}`))
        req.setTimeout(15000, () => {
            req.destroy()
            resolve("Sorry Boss, AI timed out. Try again.")
        })

        req.write(body)
        req.end()
    })
}

// ── Handle commands in cloud ───────────────────────────────
async function handleCommand(text) {
    const t = text.toLowerCase()

    // Time
    if (/time|clock/.test(t)) {
        const now = new Date().toLocaleTimeString('en-US',
            {hour:'2-digit', minute:'2-digit'})
        return `It is ${now} Boss.`
    }

    // Date
    if (/date|today|what day/.test(t)) {
        const d = new Date().toLocaleDateString('en-US',
            {weekday:'long', day:'numeric',
             month:'long', year:'numeric'})
        return `Today is ${d} Boss.`
    }

    // News
    if (/news|headlines|happening/.test(t)) {
        let topic = "top world headlines today"
        if (t.includes('india'))    topic = "India news today"
        if (t.includes('sports'))   topic = "sports news today"
        if (t.includes('tech'))     topic = "technology news today"
        if (t.includes('cricket'))  topic = "cricket news today"
        if (t.includes('science'))  topic = "science news today"
        if (t.includes('business')) topic = "business news today"
        return await askGroq(
            `Summarize current ${topic} in 5 bullet points.`)
    }

    // Research
    if (/research|investigate|everything about/.test(t)) {
        return await askGroq(
            `Do detailed research on: ${text}. ` +
            `Include: Overview, Key Facts, Analysis, Conclusion.`)
    }

    // Language
    if (/french|spanish|japanese|german|korean|learn|translate/.test(t)) {
        return await askGroq(
            `Language lesson request: "${text}". ` +
            `Give a helpful Duolingo-style response.`)
    }

    // Default
    return await askGroq(text)
}

// ── WebSocket server ───────────────────────────────────────
const server = http.createServer((req, res) => {
    res.writeHead(200)
    res.end(JSON.stringify({
        status:  "KAI Server Online",
        version: "3.0",
        laptop:  devices.laptop ? "connected" : "offline",
        phone:   devices.phone  ? "connected" : "offline"
    }))
})

const wss = new WebSocket.Server({ server })

wss.on('connection', (ws) => {
    let role = null

    ws.on('message', async (raw) => {
        try {
            const msg = JSON.parse(raw)

            // ── Register ───────────────────────────────────
            if (msg.type === 'register') {
                if (msg.secret !== SECRET_KEY) {
                    ws.send(JSON.stringify({
                        type: 'error',
                        text: 'Wrong secret key. Blocked.'
                    }))
                    ws.close()
                    return
                }
                role          = msg.role
                devices[role] = ws
                ws.send(JSON.stringify({
                    type: 'registered',
                    text: `${role} connected`
                }))
                console.log(`[KAI] ${role} connected`)

                // Tell phone if laptop is on or off
                if (role === 'phone') {
                    ws.send(JSON.stringify({
                        type:   'status',
                        laptop: devices.laptop ? 'online' : 'offline',
                        text:   devices.laptop
                            ? 'Laptop online. Full power mode!'
                            : 'Laptop offline. Cloud AI mode.'
                    }))
                }
                return
            }

            // ── Voice from phone ───────────────────────────
            if (msg.type === 'voice' &&
                msg.secret === SECRET_KEY) {
                console.log(`[KAI] Phone: ${msg.text}`)

                // Forward to laptop if connected
                if (devices.laptop &&
                    devices.laptop.readyState === WebSocket.OPEN) {
                    devices.laptop.send(JSON.stringify(msg))
                    return
                }

                // Laptop offline — use Groq
                console.log('[KAI] Using Groq AI...')
                const reply = await handleCommand(msg.text || "")
                ws.send(JSON.stringify({
                    type: 'reply',
                    text: reply
                }))
                return
            }

            // ── Reply from laptop → phone ──────────────────
            if (msg.type === 'reply' && role === 'laptop') {
                if (devices.phone &&
                    devices.phone.readyState === WebSocket.OPEN) {
                    devices.phone.send(JSON.stringify(msg))
                }
                return
            }

        } catch(e) {
            console.error('[KAI] Error:', e.message)
        }
    })

    ws.on('close', () => {
        if (role) {
            delete devices[role]
            console.log(`[KAI] ${role} disconnected`)

            // Tell phone if laptop went offline
            if (role === 'laptop' &&
                devices.phone?.readyState === WebSocket.OPEN) {
                devices.phone.send(JSON.stringify({
                    type:   'status',
                    laptop: 'offline',
                    text:   'Laptop offline. Switching to cloud AI.'
                }))
            }
        }
    })

    ws.on('error', (e) =>
        console.error('[KAI] WS error:', e.message))
})

server.listen(PORT, () => {
    console.log(`[KAI] Server running on port ${PORT}`)
    console.log(`[KAI] Groq: ${GROQ_KEY ? 'READY' : 'NOT SET'}`)
})