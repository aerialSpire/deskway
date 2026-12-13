// The calls several computers recorded, as one list by time. Each computer answers its own pages, newest first; what is
// shown reaches back only as far as every computer has answered. Pure, for views and tests.
export const callKey = (call) => `${call.at}|${call.session}|${call.tool}|${call.args}`;

// A computer's loaded calls with one more page: a first page asked again brings the new ones.
export function addPage(loaded, page, offset) {
  const known = new Map((loaded?.calls ?? []).map((call) => [callKey(call), call]));
  for (const call of page.calls) known.set(callKey(call), call);
  const calls = [...known.values()].sort((a, b) => b.at - a.at);
  return { calls, total: page.total, clients: page.clients, tools: page.tools, next: Math.max(loaded?.next ?? 0, offset + page.calls.length) };
}

const complete = ({ calls, total }) => calls.length >= total;

// pages: [{ computer, loaded }]. `older` names the computers to ask for the calls before these.
export function mergeCalls(pages) {
  const answered = pages.filter(({ loaded }) => loaded);
  const open = answered.filter(({ loaded }) => !complete(loaded) && loaded.calls.length);
  const reach = Math.max(-Infinity, ...open.map(({ loaded }) => loaded.calls.at(-1).at));
  const calls = answered.flatMap(({ computer, loaded }) => loaded.calls.map((call) => ({ ...call, computer })))
    .filter(({ at }) => at >= reach).sort((a, b) => b.at - a.at);
  return { calls, older: open.filter(({ loaded }) => loaded.calls.at(-1).at === reach).map(({ computer }) => computer),
    total: answered.reduce((sum, { loaded }) => sum + loaded.total, 0),
    clients: [...new Set(answered.flatMap(({ loaded }) => loaded.clients))].sort(), tools: [...new Set(answered.flatMap(({ loaded }) => loaded.tools))].sort() };
}
