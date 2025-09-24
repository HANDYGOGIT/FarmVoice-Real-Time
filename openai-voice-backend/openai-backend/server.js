import express from "express";
import fetch from "node-fetch"; // Node 18+: global fetch exists; keep this if you're on older Node
import dotenv from "dotenv";
dotenv.config();

const app = express();
app.use(express.json());

/**
 * GET /session
 * Creates an ephemeral client token for the browser to use with WebRTC.
 * IMPORTANT: Never expose your OPENAI_API_KEY to the browser.
 */
app.get("/session", async (req, res) => {
  try {
    const r = await fetch("https://api.openai.com/v1/realtime/sessions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        // Use the most current realtime model available to you:
        // "gpt-realtime" (GA) or a preview like "gpt-4o-realtime-preview-2024-12-17"
        model: "gpt-realtime",
        voice: "alloy",            // any supported voice
        modalities: ["audio", "text"] // keep minimal; defaults handle formats
      })
    });

    if (!r.ok) {
      const text = await r.text();
      return res.status(r.status).send(text);
    }

    // Response contains a short-lived client secret (ephemeral token)
    const data = await r.json();
    // Typical shape: { client_secret: { value: "ek_..." }, ... }
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).send("Failed to create realtime session.");
  }
});

// Static hosting for the demo page
app.use(express.static("./public"));

const PORT = process.env.PORT || 5174;
app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
