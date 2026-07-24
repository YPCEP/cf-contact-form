import * as dotenv from "dotenv";
dotenv.config();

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
      try {
        const body = await request.json();
        console.log(body);

        await handle_submit(body);

        return new Response(JSON.stringify({ received: body, success: true }), {
          status: 201,
          headers: jsonHeaders,
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
          status: 400,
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
