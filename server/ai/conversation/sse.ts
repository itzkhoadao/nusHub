import type { Response } from "express";
import type { GroundedAnswer } from "../domain/types";

export const AI_STREAM_VERSION = 1;

export type AiStreamEventType =
  | "response.started"
  | "response.text.delta"
  | "response.citation"
  | "response.warning"
  | "response.completed"
  | "response.failed";

export function initializeEventStream(res: Response) {
  res.status(200);
  res.set({
    "Cache-Control": "private, no-store, no-transform",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream; charset=utf-8",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
}

export async function writeEvent(
  res: Response,
  requestId: string,
  type: AiStreamEventType,
  data: Record<string, unknown>,
  signal?: AbortSignal,
) {
  throwIfAborted(signal);
  if (res.destroyed || res.writableEnded) throw new Error("AI_STREAM_CANCELLED");
  const ready = res.write(
    `event: ${type}\ndata: ${JSON.stringify({ data, request_id: requestId, type, version: AI_STREAM_VERSION })}\n\n`,
  );
  if (!ready) await waitForDrain(res, signal);
}

export function waitForDrain(res: Response, signal?: AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    const timeout = setTimeout(()=>finish(new Error("AI_STREAM_BACKPRESSURE_TIMEOUT")),5000);
    const onDrain=()=>finish();
    const onClose=()=>finish(new Error("AI_STREAM_CANCELLED"));
    const onError=(error:Error)=>finish(error);
    const onAbort=()=>finish(signal?.reason??new Error("AI_STREAM_CANCELLED"));
    function finish(error?:unknown){
      clearTimeout(timeout);
      res.off("drain",onDrain);
      res.off("close",onClose);
      res.off("error",onError);
      signal?.removeEventListener("abort",onAbort);
      if(error)reject(error);else resolve();
    }
    res.once("drain",onDrain);
    res.once("close",onClose);
    res.once("error",onError);
    signal?.addEventListener("abort",onAbort,{once:true});
    if(signal?.aborted)onAbort();
    else if(res.destroyed||res.writableEnded)onClose();
    else if(!res.writableNeedDrain)onDrain();
  });
}

export async function streamAnswerEvents(input: {
  academicYear: string | null;
  answer: GroundedAnswer;
  assistantMessageId: string;
  includeCompletion?: boolean;
  moduleCode: string | null;
  requestId: string;
  res: Response;
  signal?: AbortSignal;
}) {
  const { answer, requestId, res } = input;
  for (const delta of splitText(answer.answer)) {
    throwIfAborted(input.signal);
    await writeEvent(res, requestId, "response.text.delta", { delta }, input.signal);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  for (const citation of answer.citations) {
    throwIfAborted(input.signal);
    await writeEvent(res, requestId, "response.citation", { citation }, input.signal);
  }
  for (const warning of answer.warnings) {
    throwIfAborted(input.signal);
    await writeEvent(res, requestId, "response.warning", { warning }, input.signal);
  }
  throwIfAborted(input.signal);
  if (input.includeCompletion !== false) await writeCompletionEvent(input);
}

export function writeCompletionEvent(input: {
  academicYear: string | null;
  answer: GroundedAnswer;
  moduleCode: string | null;
  requestId: string;
  res: Response;
  signal?: AbortSignal;
}) {
  return writeEvent(input.res, input.requestId, "response.completed", {
    academic_year: input.academicYear,
    follow_up_question: input.answer.followUpQuestion ?? null,
    module_code: input.moduleCode,
    status: input.answer.status,
  }, input.signal);
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new Error("AI_STREAM_CANCELLED");
  }
}

export function splitText(value: string, maximumLength = 96) {
  const chunks: string[] = [];
  let remaining = value;
  while (remaining.length > maximumLength) {
    let boundary = remaining.lastIndexOf(" ", maximumLength);
    if (boundary < maximumLength / 2) boundary = maximumLength;
    chunks.push(remaining.slice(0, boundary));
    remaining = remaining.slice(boundary);
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}
