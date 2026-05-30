import { Chat, type LLM, type PredictionLoopHandlerController, tool } from "@lmstudio/sdk";
import { z } from "zod";
import { configSchematics } from "./config.js";
import { describeError, fetchImageMarkdown } from "./pixlstash.js";

/**
 * The model decides when to illustrate by calling a single tool; the plugin
 * runs the PixlStash search and renders the picture in its own assistant
 * content block. The model never has to echo any markdown, so this works with
 * roleplay fine-tunes that won't repeat tool results.
 */
export async function predictionLoop(ctl: PredictionLoopHandlerController): Promise<void> {
  // `tokenSource()` returns the user's selected model with the session's
  // prediction config (system prompt, sampler, …) applied — a raw
  // `client.llm.model()` would drop the system prompt.
  const tokenSource = await ctl.tokenSource();
  const model = tokenSource as LLM;
  const cfg = ctl.getPluginConfig(configSchematics);
  const maxImages = cfg.get("maxImagesPerResponse");

  const history = sanitizeHistory(await ctl.pullHistory());
  const usedIds = collectUsedIds(history);

  // One streaming text block per round; a fresh one opens after each image so
  // blocks render in order: prose → image → prose.
  let textBlock = ctl.createContentBlock({ roleOverride: "assistant", includeInContext: true });
  const stream = makeLeadingNoiseStripper(() => textBlock);

  let imagesShown = 0;
  const searchTool = tool({
    name: "show_pixlstash_image",
    description:
      "Search the user's PixlStash image library and display a matching picture " +
      "inline in your reply. Call this whenever a visual would help illustrate a " +
      "scene, character, outfit, or object you're describing. The plugin renders " +
      "the picture automatically — you do NOT need to copy or echo any markdown " +
      "into your prose. Just call this tool with a vivid query and keep narrating.",
    parameters: {
      query: z
        .string()
        .min(1)
        .describe(
          "A short, vivid visual description of what to illustrate — e.g. " +
            "'a nervous young woman in a yellow top at a doorway at night', " +
            "'a dimly lit living room with two people on a couch'.",
        ),
    },
    implementation: async ({ query }, ctx) => {
      if (maxImages > 0 && imagesShown >= maxImages) {
        return (
          `Image already shown for this response (cap: ${maxImages}). ` +
          "Please continue your reply without calling this tool again."
        );
      }
      ctx.status("Searching PixlStash…");
      try {
        const markdown = await fetchImageMarkdown(ctl, query, ctx.signal, usedIds);
        if (!markdown) {
          return "No matching image was found (or all matches have already been shown in this chat).";
        }
        // `includeInContext: false` keeps the image visible to the user but
        // out of the history sent to the model, so it can't be parroted back
        // as text on a later turn.
        const imageBlock = ctl.createContentBlock({
          roleOverride: "assistant",
          includeInContext: false,
        });
        imageBlock.appendText(markdown);
        imagesShown++;

        stream.flush();
        textBlock = ctl.createContentBlock({
          roleOverride: "assistant",
          includeInContext: true,
        });
        stream.reset();
        return "Image displayed.";
      } catch (err) {
        const detail = describeError(err);
        ctx.warn(`PixlStash error: ${detail}`);
        return `Error: ${detail}`;
      }
    },
  });

  try {
    await model.act(history, [searchTool], {
      signal: ctl.abortSignal,
      onPredictionFragment: (fragment) => stream.emit(fragment.content),
    });
  } catch (err) {
    // A user-abort isn't a failure — swallow it. Everything else bubbles.
    if (!ctl.abortSignal.aborted) throw err;
  }
  stream.flush();
}

// ---------------------------------------------------------------- internals --

/**
 * Strip our own `pixlstash-<id>.<ext>` references from prior assistant
 * messages (so the model doesn't parrot them as plain text), and drop prior
 * `tool`-role messages (so a history of refusals doesn't train the model to
 * stop calling the tool).
 */
export function sanitizeHistory(history: Chat): Chat {
  const cleaned = Chat.empty();
  for (const message of history.getMessagesArray()) {
    const role = message.getRole();
    if (role === "tool") continue;
    if (role !== "assistant") {
      cleaned.append(message);
      continue;
    }
    const text = message.getText();
    const stripped = text
      .replace(/!?(?:\[[^\]\n]*\])?\(pixlstash-\d+\.\w+\)/gi, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (stripped === text) {
      cleaned.append(message);
    } else {
      const copy = message.asMutableCopy();
      copy.replaceText(stripped);
      cleaned.append(copy);
    }
  }
  return cleaned;
}

/** Collect every `pixlstash-<id>.<ext>` id referenced anywhere in the chat. */
export function collectUsedIds(history: {
  getMessagesArray(): Array<{ getText(): string }>;
}): Set<number> {
  const ids = new Set<number>();
  for (const message of history.getMessagesArray()) {
    for (const match of message.getText().matchAll(/pixlstash-(\d+)\.\w+/g)) {
      ids.add(Number(match[1]));
    }
  }
  return ids;
}

// Some tool-call fine-tunes (Sapphira / Llama 3.3 …) emit `[TOOL_RESULT]` or
// similar markers at the start of a streaming round. Stripped per text block.
export const LEADING_NOISE =
  /^\s*(?:\[\s*\/?\s*tool[_ ]?result\s*\]|<\|?\s*\/?\s*tool[_ ]?result\s*\|?>)[\s\n]*/i;

/**
 * Per-block leading-noise stripper: buffers the first ~32 chars (or until a
 * sentence boundary) of a text block, drops a leading tool-result marker if
 * present, then streams the rest verbatim. `reset()` re-arms after opening a
 * fresh block; `flush()` emits whatever is buffered.
 */
export function makeLeadingNoiseStripper(getBlock: () => { appendText(text: string): void }): {
  emit: (text: string) => void;
  flush: () => void;
  reset: () => void;
} {
  let buf = "";
  let done = false;

  const flushBuf = () => {
    const cleaned = buf.replace(LEADING_NOISE, "");
    if (cleaned) getBlock().appendText(cleaned);
    buf = "";
    done = true;
  };

  return {
    emit(text: string) {
      if (done) {
        getBlock().appendText(text);
        return;
      }
      buf += text;
      if (buf.length >= 32 || /[\n.!?]/.test(buf)) flushBuf();
    },
    flush() {
      if (!done && buf) flushBuf();
    },
    reset() {
      buf = "";
      done = false;
    },
  };
}
