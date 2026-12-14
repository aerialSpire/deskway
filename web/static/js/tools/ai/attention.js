// The terminal navigation badge counts waiting programs on reachable computers.
import { terminalStatus } from '../../ui/terminal/terminal-groups.js';

export const toHandle = rows => rows.filter(row => !row.away && terminalStatus(row) === 'waiting');
