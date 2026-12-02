import axios from "axios";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
});

const geminiModels = [
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.8-flash",
];

const wait = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

const parseJsonContent = (text, provider) => {
    if (typeof text !== "string" || !text.trim()) {
        throw new Error(`${provider} returned an empty response`);
    }

    try {
        return JSON.parse(text);
    } catch {
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
            throw new Error(`${provider} returned invalid JSON`);
        }
        return JSON.parse(jsonMatch[0]);
    }
};

const generateWithGemini = async (prompt) => {
    let lastError;

    for (let attempt = 0; attempt < geminiModels.length; attempt++) {
        const model = geminiModels[attempt];

        try {
            console.log(`Generating content using Gemini model: ${model}`);

            const response = await ai.models.generateContent({
                model,
                contents: prompt,
                config: {
                    responseMimeType: "application/json",
                },
            });

            return parseJsonContent(response.text, "Gemini");
        } catch (error) {
            lastError = error;

            const status = Number(
                error.status ??
                error.response?.status ??
                error.error?.code ??
                error.response?.data?.error?.code
            );

            const errorText = [
                error.message || "",
                error.status || "",
                error.error?.status || "",
                error.response?.data?.error?.message || "",
            ].join(" ").toUpperCase();

            const isTemporaryError =
                [429, 500, 502, 503, 504].includes(status) ||
                /UNAVAILABLE|RESOURCE_EXHAUSTED|HIGH DEMAND|OVERLOADED/.test(errorText);

            const isLastAttempt = attempt === geminiModels.length - 1;

            if (!isTemporaryError || isLastAttempt) {
                throw lastError;
            }

            const delay = 1000 * (2 ** attempt);
            console.warn(
                `Gemini model ${model} failed temporarily. Trying ${geminiModels[attempt + 1]} in ${delay / 1000}s.`
            );
            await wait(delay);
        }
    }

    throw lastError || new Error("Gemini content generation failed");
};

const generateWithGroq = async (prompt) => {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
        throw new Error("GROQ_API_KEY is not configured; Gemini also failed.");
    }

    const model = process.env.GROQ_TEXT_MODEL || "openai/gpt-oss-20b";
    console.warn(`Falling back to Groq content generation using model: ${model}`);

    const response = await axios.post(
        "https://api.groq.com/openai/v1/chat/completions",
        {
            model,
            messages: [
                {
                    role: "system",
                    content: "Follow the user's instructions exactly. When JSON is requested, return only valid JSON matching the requested structure.",
                },
                {
                    role: "user",
                    content: prompt,
                },
            ],
            response_format: { type: "json_object" },
            temperature: 0.7,
            max_completion_tokens: 1200,
        },
        {
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
            },
            timeout: 45000,
        }
    );

    const generatedText = response.data?.choices?.[0]?.message?.content;
    return parseJsonContent(generatedText, "Groq");
};

const generateMarketingContent = async (prompt) => {
    try {
        return await generateWithGemini(prompt);
    } catch (geminiError) {
        console.error(
            "Gemini content generation failed; attempting Groq fallback:",
            geminiError.response?.data?.error?.message ||
            geminiError.message ||
            geminiError
        );

        try {
            return await generateWithGroq(prompt);
        } catch (groqError) {
            console.error(
                "Groq fallback content generation failed:",
                groqError.response?.data?.error?.message ||
                groqError.message ||
                groqError
            );

            // Preserve the primary provider error when Groq has not been configured,
            // while surfacing the fallback failure when Groq was actually attempted.
            if (!process.env.GROQ_API_KEY) {
                throw geminiError;
            }
            throw groqError;
        }
    }
};

export {
    generateMarketingContent,
};
