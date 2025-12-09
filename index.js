import OpenAI from "openai";
import { config } from "dotenv";

config();

const client = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL
});

async function main() {
    const completion = await client.chat.completions.create({
        model: process.env.OPENAI_MODEL,
        messages: [
            { role: "system", content: "You are a helpful AI assistant." },
            { role: "user", content: "Hello, please introduce yourself." }
        ]
    });

    console.log(completion.choices[0].message.content);
}

main();