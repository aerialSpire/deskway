export const area = {
  name: 'admission',
  needs: ['auth'],
  async run(h) {
    const a = h.a;
    const rejected = await a.eval(`fetch('/ws/client?v=5').then((res) => res.status)`);
    h.check('the previous protocol is rejected', rejected === 426, String(rejected));
    await a.eval(`localStorage.removeItem('deskway.login')`);
    await a.until("!!document.querySelector('form.login')", 'storage loss signs out the live page');
    h.check('storage loss ends the login', true);
  },
};
