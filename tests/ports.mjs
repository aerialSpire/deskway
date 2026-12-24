// Ports of this machine for what a test runs itself.
import { once } from 'node:events';
import { createServer } from 'node:net';

// Has `server` listen on a free port of the loopback address; answers the port.
export async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

// A port free now, for a program that is told which to use.
export async function freePort() {
  const reservation = createServer();
  const port = await listen(reservation);
  await new Promise((done) => reservation.close(done));
  return port;
}
