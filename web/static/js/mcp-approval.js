export function mcpRequest({ pathname, search }) {
  return pathname === '/' ? new URLSearchParams(search).get('mcp') : null;
}

export function aiDeviceTag(row) {
  if (row.remote_mcp) return 'devices.tagRemoteMcp';
  return row.device?.role === 'ai' ? 'devices.tagAI' : null;
}

export async function mcpDecision(request, approve, send, endorse) {
  const answer = async (action, proof) => {
    let res;
    try { res = await send({ request, action, proof }); }
    catch { throw new Error('network_error'); }
    if (!res.ok) {
      const result = await res.json().catch(() => ({}));
      throw new Error(result.error || 'server_error');
    }
    return res.json();
  };
  if (!approve) return (await answer('cancel')).redirect;
  const { device, endorsed } = await answer('prepare');
  return (await answer('approve', await endorse(device, endorsed + 1))).redirect;
}

const stageKeys = new Map([
  ['waiting_approval', 'remote.waiting'],
  ['approved', 'remote.approved'],
  ['code_expired', 'remote.codeExpired'],
  ['token_issued', 'remote.tokenIssued'],
  ['connected', 'remote.connected'],
  ['cancelled', 'remote.cancelled'],
  ['failed', 'remote.failed'],
  ['request_expired', 'remote.requestExpired'],
]);

export const remoteStageKey = (stage) => stageKeys.get(stage) ?? 'remote.none';
export const remotePending = (stage) => ['waiting_approval', 'approved', 'token_issued'].includes(stage);

const errorKeys = new Map([
  ['request_expired', 'mcp.expired'],
  ['restart_required', 'mcp.expired'],
  ['other_browser', 'mcp.otherBrowser'],
  ['busy', 'mcp.busy'],
  ['untrusted_browser', 'mcp.untrusted'],
  ['invalid_origin', 'mcp.invalidOrigin'],
  ['server_error', 'mcp.serverError'],
  ['network_error', 'mcp.networkError'],
  ['grant_limit', 'mcp.grantLimit'],
  ['family_limit', 'mcp.familyLimit'],
  ['temporarily_unavailable', 'err.tooMany'],
  ['invalid_grant', 'remote.invalidGrant'],
  ['invalid_request', 'remote.invalidRequest'],
]);

export const mcpErrorKey = (code) => errorKeys.get(code) ?? 'mcp.serverError';

export function remoteDiagnostics(progress, { origin, address, browserAgent, t }) {
  const missing = t('remote.notReported');
  const iso = (seconds) => Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : missing;
  const p = progress ?? {};
  return [
    ['remote.diag.server', origin],
    ['remote.diag.method', 'remote MCP (HTTPS)'],
    ['remote.diag.address', address],
    ['remote.diag.stage', stageKeys.has(p.stage) ? p.stage : progress === null ? t('remote.none') : missing],
    ['mcp.name', p.name],
    ['remote.diag.client', p.client_agent],
    ['remote.diag.error', errorKeys.has(p.error) && `${p.error} (${t(mcpErrorKey(p.error))})`],
    ['mcp.redirect', p.callback],
    ['remote.diag.loopback', typeof p.loopback === 'boolean' && t(p.loopback ? 'remote.yes' : 'remote.no')],
    ['remote.diag.started', iso(p.started)],
    ['remote.diag.updated', iso(p.updated)],
    ['remote.diag.browser', browserAgent],
  ].map(([key, value]) => `${t(key)}: ${value || missing}`).join('\n');
}
