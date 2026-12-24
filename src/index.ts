import * as dotenv from "dotenv";
dotenv.config();

// Minimum time between two accepted contact-form messages, per client.
const RATE_LIMIT_MS = 120_000;

interface EmailData {
  to: string[];
  from: string;
  subject: string;
  content: string;
}

const send_email = async (data: EmailData) => {
  const emailData = {
    personalizations: [
      {
        to: data.to.map((address: string) => ({ email: address })),
      },
    ],
    from: { email: data.from },
    subject: data.subject,
    content: [
      {
        type: "text/html",
        value: data.content,
      },
    ],
  };

  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(emailData),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.log(errorText);
    throw Error(errorText);
  }
};

const handle_submit = async (body: any) => {
  const emailData: EmailData = {
    to: [process.env.DESTINATION_EMAIL],
    from: process.env.NOREPLY_EMAIL,
    subject: `YPCEP Contact Form Submission from ${body["Name"]}`,
    content: `
<h1>YPCEP Contact Form Submission</h1>
<h3>Name: ${body["Name"]}</h3>
<h3>Email: ${body["Email"]}</h3>
<h3>Phone: ${body["Phone"]}</h3>
<h3>Message:</h3>
<p>${body["Message"]}</p>
`,
  };

  await send_email(emailData);
};

/**
 * One Durable Object instance per client (IP). Because a Durable Object is a
 * single-threaded, globally-consistent actor, storing the timestamp of the last
 * accepted message here gives an exact fixed 120s window with no race conditions
 * (unlike KV, whose reads are eventually consistent).
 */
export class RateLimiter {
  state: any;

  constructor(state: any) {
    this.state = state;
  }

  async fetch(_request: Request) {
    const now = Date.now();
    const last = ((await this.state.storage.get("last")) as number | undefined) ?? 0;
    const remainingMs = RATE_LIMIT_MS - (now - last);

    if (remainingMs > 0) {
      return new Response(
        JSON.stringify({
          allowed: false,
          retryAfter: Math.ceil(remainingMs / 1000),
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    }

    await this.state.storage.put("last", now);
    return new Response(JSON.stringify({ allowed: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export default {
  async fetch(request: Request, env: any, ctx: any) {
    const url = new URL(request.url);
    const method = request.method;

    // Headers for JSON responses.
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

    // Handle Preflight Request.
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    // POST /api/contact.
    if (method === "POST" && url.pathname === "/api/contact") {
      let body: any;

      try {
        body = await request.json();
      } catch (err) {
        return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
          status: 400,
          headers: jsonHeaders,
        });
      }

      // Rate limit by client IP: one message per 120 seconds.
      const clientIp = request.headers.get("CF-Connecting-IP") ?? "unknown";
      const limiter = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(clientIp));
      const limitResponse = await limiter.fetch("https://rate-limiter/check");
      const { allowed, retryAfter } = (await limitResponse.json()) as {
        allowed: boolean;
        retryAfter?: number;
      };

      if (!allowed) {
        return new Response(
          JSON.stringify({
            error: "Too many requests. Please try again later.",
            retryAfter,
          }),
          {
            status: 429,
            headers: {
              ...jsonHeaders,
              "Retry-After": String(retryAfter ?? RATE_LIMIT_MS / 1000),
            },
          },
        );
      }

      try {
        console.log(body);
        await handle_submit(body);

        return new Response(JSON.stringify({ received: body, success: true }), {
          status: 201,
          headers: jsonHeaders,
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: "Failed to send message" }), {
          status: 502,
          headers: jsonHeaders,
        });
      }
    }

    // 404 Not Found fallback.
    return new Response(JSON.stringify({ error: "Not Found" }), {
      status: 404,
      headers: jsonHeaders,
    });
  },
};
