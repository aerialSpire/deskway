const open = new Map();

export const connections = {
  add(connection) { open.set(connection.id, connection); },
  remove(connection) { if (open.get(connection.id) === connection) open.delete(connection.id); },
  onSignal(message) { open.get(message.session)?.onSignal(message); },
  onSocketUp() { for (const connection of [...open.values()]) connection.onSocketUp(); },
  onSocketDown() { for (const connection of [...open.values()]) connection.onSocketDown(); },
  endAll() { for (const connection of [...open.values()]) connection.end('left'); },
};
