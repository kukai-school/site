#!/usr/bin/env bun
// Pre-renders static MP3 voice samples for kukai.school/voices using Gemini TTS.
// Usage: GEMINI_API_KEY=... bun scripts/render-voices.ts [--force]

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
	console.error("Error: set GEMINI_API_KEY in your environment before running this script.");
	process.exit(1);
}

const MODEL = process.env.KUKAI_TTS_MODEL ?? "gemini-3.8-flash-tts";
const FORCE = process.argv.includes("--force");
const OUT_DIR = resolve(import.meta.dir, "..", "public", "voices", "audio");
mkdirSync(OUT_DIR, { recursive: true });

const SAMPLE_TEXT =
	"Hey! I'm Kūkai. What do you want to poke, build, or figure out today?";

const VOICES = [
	"Puck",
	"Aoede",
	"Charon",
	"Kore",
	"Zephyr",
	"Fenrir",
	"Sulafat",
	"Leda",
	"Orus",
	"Gacrux",
	"Enceladus",
	"Vindemiatrix",
] as const;

function pcm16ToWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
	const header = Buffer.alloc(44);
	const byteRate = (sampleRate * channels * bitsPerSample) / 8;
	const blockAlign = (channels * bitsPerSample) / 8;
	header.write("RIFF", 0);
	header.writeUInt32LE(36 + pcm.length, 4);
	header.write("WAVE", 8);
	header.write("fmt ", 12);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(channels, 22);
	header.writeUInt32LE(sampleRate, 24);
	header.writeUInt32LE(byteRate, 28);
	header.writeUInt16LE(blockAlign, 32);
	header.writeUInt16LE(bitsPerSample, 34);
	header.write("data", 36);
	header.writeUInt32LE(pcm.length, 40);
	return Buffer.concat([header, pcm]);
}

async function synthesize(voice: string): Promise<Buffer> {
	const res = await fetch(
		`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
		{
			method: "POST",
			headers: { "x-goog-api-key": API_KEY!, "content-type": "application/json" },
			body: JSON.stringify({
				contents: [{ parts: [{ text: SAMPLE_TEXT }] }],
				generationConfig: {
					responseModalities: ["AUDIO"],
					speechConfig: {
						voiceConfig: {
							prebuiltVoiceConfig: { voiceName: voice },
						},
					},
				},
			}),
		},
	);
	const data = (await res.json().catch(() => null)) as any;
	if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
	const part = (data?.candidates?.[0]?.content?.parts ?? []).find((p: any) => p?.inlineData?.data);
	if (!part?.inlineData?.data) throw new Error("No audio returned");
	const raw = Buffer.from(part.inlineData.data, "base64");
	const mime = String(part.inlineData.mimeType ?? "");
	if (mime.includes("wav")) return raw;
	const rateMatch = mime.match(/rate=(\d+)/i);
	const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
	return pcm16ToWav(raw, sampleRate, 1, 16);
}

for (const voice of VOICES) {
	const slug = voice.toLowerCase();
	const mp3Path = join(OUT_DIR, `${slug}.mp3`);
	if (existsSync(mp3Path) && !FORCE) {
		console.log(`skip ${voice} (${slug}.mp3 exists)`);
		continue;
	}
	process.stdout.write(`rendering ${voice}... `);
	const wav = await synthesize(voice);
	const tmpWav = join(OUT_DIR, `${slug}.tmp.wav`);
	writeFileSync(tmpWav, wav);
	const ff = spawnSync("ffmpeg", [
		"-y",
		"-i",
		tmpWav,
		"-codec:a",
		"libmp3lame",
		"-b:a",
		"64k",
		"-ac",
		"1",
		mp3Path,
	], { stdio: "pipe" });
	unlinkSync(tmpWav);
	if (ff.status !== 0) {
		throw new Error(`ffmpeg failed for ${voice}: ${ff.stderr.toString()}`);
	}
	console.log(`ok (${slug}.mp3)`);
}
console.log("Done!");
