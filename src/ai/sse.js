function parseChunk(chunk) {
  const lines = chunk.split('\n');
  let event = 'message';
  const data = [];

  for (const line of lines) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).trimStart());
    }
  }

  if (data.length === 0) return null;
  return { event, data: data.join('\n') };
}

/**
 * Minimal SSE reader for OpenAI / Anthropic streaming responses. Yields
 * `{ event, data }` records and never buffers more than one event.
 */
export async function* readSSE(response) {
  if (!response.body) return;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        const parsed = parseChunk(chunk);
        if (parsed) yield parsed;
      }
    }

    buffer += decoder.decode();
    const parsed = parseChunk(buffer);
    if (parsed) yield parsed;
  } finally {
    reader.releaseLock();
  }
}
