require("dotenv").config();

const express = require("express");
const cors = require("cors");

const OpenAI = require("openai");

const app = express();

app.use(cors());
app.use(express.json());

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY
});

app.post("/analyze", async (req, res) => {

    try {

        const data = req.body;

        const prompt = `
You are an AI that analyzes Upwork job posts.

Your task:
1. Detect possible company names
2. Detect possible client/person names
3. Detect business type
4. Return confidence scores

Job Title:
${data.title}

Description:
${data.description}

Reviews:
${JSON.stringify(data.reviews)}

Return ONLY JSON.
`;

        const completion =
            await openai.chat.completions.create({

                model: "gpt-4o-mini",

                messages: [
                    {
                        role: "user",
                        content: prompt
                    }
                ]
            });

        const response =
            completion.choices[0].message.content;

        res.json({
            success: true,
            result: response
        });

    } catch (error) {

        console.log(error);

        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

app.listen(3000, () => {
    console.log("Server running on port 3000");
});