// Wait for the browser's device key before letting it use an approved session. A waiting
// browser prepares the same key as soon as it has a name, so its approver can check the code.
export function browserSignIn({ getSession, ensurePasskey, reportPasskey, keyCode }) {
  async function prepare(name) {
    const key = await ensurePasskey(name).catch(() => null);
    if (!key) return null;
    const report = await reportPasskey(key);
    return report ? { key, waiting: report.waiting } : null;
  }

  return {
    async current() {
      const res = await getSession();
      const reported = res.ok ? await prepare() : null;
      const waiting = reported?.waiting ? { code: await keyCode(reported.key.key), noKey: false } : null;
      return { res, waiting };
    },
    async waiting(name, fallback) {
      try {
        const reported = await prepare(name);
        if (reported) return { code: await keyCode(reported.key.key), noKey: false };
      } catch { /* the approver has not received a key to compare */ }
      return { code: fallback, noKey: true };
    },
  };
}
